#!/usr/bin/env python3
"""
MAJORIS 2.0 — Real Headless Chromium Playwright E2E Driver

Communication protocol:
  - Reads a single JSON config object from stdin.
  - Launches ONE headless Chromium browser per batch invocation (with fallback to system Chrome).
  - Runs each requested scenario in a fresh, isolated browser.new_context().
  - Writes a single JSON result object to stdout (debug output only on stderr).

CRITICAL: NEVER pass --autoplay-policy=document-user-gesture-required (crashes Chromium 158/159).
"""

import json
import os
import shutil
import sys
import time
import traceback
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

LAUNCH_ARGS = [
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
]

DESKTOP_CTX = {"viewport": {"width": 1440, "height": 900}, "device_scale_factor": 1}
MOBILE_CTX = {
    "viewport": {"width": 390, "height": 844},
    "is_mobile": True,
    "has_touch": True,
    "device_scale_factor": 2,
}

RICH_MARKDOWN_WITH_XSS = "\n".join(
    [
        "# Majoris Heading One",
        "## Subheading Two",
        "### Subheading Three",
        "",
        "1. First ordered item",
        "2. Second ordered item",
        "",
        "- Unordered alpha",
        "- Unordered beta",
        "",
        "> Glass-Box verified quote",
        "",
        "---",
        "",
        "| Metric | Value |",
        "|---|---|",
        "| FPS | 60 |",
        "",
        "Inline math `a * b * c` stays literal.",
        "",
        "```js",
        "const flux = 2 * 3;",
        "```",
        "",
        "<script>window.__mdXss = 1;</script>",
        '<img src=x onerror="window.__mdXss = 2">',
        "[bad](javascript:window.__mdXss=3)",
    ]
)


def launch_chromium(p):
    try:
        browser = p.chromium.launch(headless=True, args=LAUNCH_ARGS)
        return browser, "playwright-chromium"
    except Exception:
        exe = (
            os.environ.get("CHROME_EXECUTABLE")
            or shutil.which("google-chrome")
            or shutil.which("chromium")
        )
        if not exe:
            raise
        browser = p.chromium.launch(headless=True, executable_path=exe, args=LAUNCH_ARGS)
        return browser, f"system:{exe}"


def setup_context_isolation(context, mode, base_url, stub_external=True, timeout_ms=10000):
    """Configure third-party stubbing, standalone :7777 isolation, and bounded action timeouts."""
    context.set_default_timeout(min(int(timeout_ms or 10000), 10000))
    if stub_external:
        context.route(
            "https://fonts.googleapis.com/**",
            lambda route: route.fulfill(status=200, content_type="text/css", body=""),
        )
        context.route(
            "https://fonts.gstatic.com/**",
            lambda route: route.fulfill(status=200, content_type="font/woff2", body=b""),
        )
        context.route(
            "https://cdn.jsdelivr.net/**",
            lambda route: route.fulfill(status=404, content_type="text/plain", body="stubbed"),
        )
        context.route(
            "https://huggingface.co/**",
            lambda route: route.fulfill(status=404, content_type="text/plain", body="stubbed"),
        )

    if mode == "standalone":
        for port_host in ("http://127.0.0.1:7777/**", "http://localhost:7777/**"):
            context.route(
                port_host,
                lambda route: route.abort("connectionrefused"),
            )


def safe_close_context(ctx):
    """Unroute interceptors and unload pages before closing context to avoid Playwright route/worker teardown hangs."""
    try:
        ctx.unroute_all(behavior="ignoreErrors")
    except Exception:
        pass
    for p in list(ctx.pages):
        try:
            setattr(p, "_majoris_closing", True)
        except Exception:
            pass
        try:
            p.unroute_all(behavior="ignoreErrors")
        except Exception:
            pass
        try:
            p.goto("about:blank", timeout=2000)
        except Exception:
            pass
        try:
            p.close()
        except Exception:
            pass
    try:
        ctx.close()
    except Exception:
        pass


def attach_telemetry_listeners(page, mode, base_url):
    origin = f"{urlparse(base_url).scheme}://{urlparse(base_url).netloc}"
    page_errors = []
    failed_static_assets = []
    app_console_errors = []
    ignored_network_noise = []

    def on_pageerror(err):
        if getattr(page, "_majoris_closing", False):
            return
        page_errors.append(str(err))

    def on_response(resp):
        if getattr(page, "_majoris_closing", False):
            return
        url = resp.url
        status = resp.status
        if status < 400:
            return
        parsed = urlparse(url)
        resp_origin = f"{parsed.scheme}://{parsed.netloc}"
        if resp_origin != origin:
            return
        is_api = parsed.path.startswith("/api/")
        if mode == "standalone" and is_api:
            ignored_network_noise.append({"url": url, "status": status})
            return
        failed_static_assets.append({"url": url, "status": status})

    def on_requestfailed(req):
        if getattr(page, "_majoris_closing", False):
            return
        url = req.url
        parsed = urlparse(url)
        resp_origin = f"{parsed.scheme}://{parsed.netloc}"
        is_api = parsed.path.startswith("/api/")
        is_7777 = parsed.port == 7777
        if mode == "standalone" and (is_api or is_7777):
            ignored_network_noise.append({"url": url, "failure": req.failure})
            return
        if resp_origin == origin:
            failed_static_assets.append({"url": url, "failure": req.failure})

    def on_console(msg):
        if getattr(page, "_majoris_closing", False):
            return
        if msg.type != "error":
            return
        text = msg.text
        if mode == "standalone" and (
            "ERR_CONNECTION_REFUSED" in text
            or "Failed to load resource: the server responded with a status of 404" in text
            or ":7777" in text
        ):
            ignored_network_noise.append({"console": text})
            return
        app_console_errors.append(text)

    page.on("pageerror", on_pageerror)
    page.on("response", on_response)
    page.on("requestfailed", on_requestfailed)
    page.on("console", on_console)
    return page_errors, failed_static_assets, app_console_errors, ignored_network_noise


def connect_to_daemon_if_needed(page, daemon_url, daemon_token=""):
    """Wait for same-origin auto-connect, falling back to #connect-form if needed."""
    page.wait_for_timeout(700)
    pill = page.locator("#daemon-pill")
    if pill.count() > 0:
        txt = (pill.first.text_content() or "").strip()
        if any(k in txt.lower() for k in ("live", "online", "connected")):
            return True

    # Try opening Connect drawer & submitting #connect-form
    btn = page.locator('[data-open-drawer="connect"]')
    if btn.count() > 0 and btn.first.is_visible():
        btn.first.click()
        page.wait_for_timeout(200)
        cfg_daemon = page.locator("#cfg-daemon")
        if cfg_daemon.count() > 0:
            cfg_daemon.fill(daemon_url)
        if daemon_token and page.locator("#cfg-token").count() > 0:
            page.locator("#cfg-token").fill(daemon_token)
        submit = page.locator('#connect-form button[type="submit"]')
        if submit.count() > 0:
            submit.first.click()
            page.wait_for_timeout(800)
        # Close modal/dialog if open
        close_btn = page.locator("dialog[open] .dlg-close, dialog[open] button[data-close]")
        if close_btn.count() > 0 and close_btn.first.is_visible():
            close_btn.first.click()
            page.wait_for_timeout(150)
        else:
            page.keyboard.press("Escape")
            page.wait_for_timeout(150)
    return True


def collect_layout_metrics(page):
    return page.evaluate(
        """() => {
        const docEl = document.documentElement;
        const body = document.body;
        const innerW = window.innerWidth;
        const innerH = window.innerHeight;
        const hasOverflow = docEl.scrollWidth > innerW + 1 || body.scrollWidth > innerW + 1;
        const bodyBg = getComputedStyle(body).backgroundColor;
        const viewportMeta = document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '';

        const stage = document.getElementById('spatial-stage');
        const spatialWindowsOnBoot = stage ? stage.querySelectorAll('.holo-win').length : -1;
        const spatialChildrenOnBoot = stage ? stage.children.length : -1;
        const spatialIframesOnBoot = stage ? stage.querySelectorAll('iframe').length : -1;

        const emojiRe = /[\\u26A1\\u25C9\\u2713\\u25A0]/;
        const chromeSelectors = [
            'header button',
            'header .status-pill',
            'aside#tactical-hud button',
            '.engine-banner button',
            'footer button',
            '.dialogue-head button',
            '.dialogue-actions button',
        ].join(', ');
        const chromeEmojis = [];
        for (const el of document.querySelectorAll(chromeSelectors)) {
            const txt = (el.textContent || '').trim();
            if (emojiRe.test(txt)) {
                chromeEmojis.push({ id: el.id || el.className, text: txt });
            }
        }

        const clippedNavControls = [];
        for (const el of document.querySelectorAll('.hud-top button, .hud-top .status-pill, .hud-top select')) {
            const st = getComputedStyle(el);
            const r = el.getBoundingClientRect();
            if (st.display === 'none' || st.visibility === 'hidden' || r.width === 0 || r.height === 0) continue;
            if (el.scrollWidth > el.clientWidth + 2) {
                clippedNavControls.push({
                    id: el.id || el.className,
                    text: (el.textContent || '').trim(),
                    scrollWidth: el.scrollWidth,
                    clientWidth: el.clientWidth,
                });
            }
        }

        const dock = document.querySelector('.hud-dock');
        const dockClipped = dock ? dock.scrollWidth > dock.clientWidth + 2 : false;

        const daemonPill = document.getElementById('daemon-pill');
        const daemonPillText = daemonPill ? (daemonPill.textContent || '').trim() : '';
        const daemonPillClipped = daemonPill
            ? daemonPill.scrollWidth > daemonPill.clientWidth + 2
            : false;

        const cpuTxtEl = document.getElementById('gauge-cpu-txt');
        const ramTxtEl = document.getElementById('gauge-ram-txt');
        const fpsTxtEl = document.getElementById('gauge-fps-txt');
        const telHostEl = document.getElementById('tel-host');
        const cmdInput = document.getElementById('cmd-input');

        // Inspect all gauges inside #tactical-hud for CPU% labels
        const cpuGaugeReadings = [];
        const tac = document.getElementById('tactical-hud');
        if (tac) {
            for (const g of tac.querySelectorAll('.gauge, [data-gauge], .tel-metric, .tel-row')) {
                const txt = (g.textContent || '').trim();
                if (/\\bCPU\\b/i.test(txt)) cpuGaugeReadings.push(txt);
            }
        }

        const tacText = tac ? (tac.textContent || '') : '';
        const mcpLiveClaim = /\\/api\\/mcp\\s*(live|online|active|ready)/i.test(tacText) ||
            /MCP\\s+BRIDGE[^\\n]{0,30}(ONLINE|LIVE|ACTIVE)/i.test(tacText);

        // Mobile telemetry strip visibility
        const mobTel = document.querySelector('#mobile-telemetry-bar, [data-mobile-telemetry], .mobile-telemetry-bar');
        let mobileTelemetryVisible = false;
        let mobileTelemetryText = '';
        if (mobTel) {
            const st = getComputedStyle(mobTel);
            const r = mobTel.getBoundingClientRect();
            mobileTelemetryVisible = st.display !== 'none' && st.visibility !== 'hidden' && r.width > 120 && r.height >= 16;
            mobileTelemetryText = (mobTel.textContent || '').trim();
        }

        // Mobile camera/vision button visibility
        const camBtn = document.querySelector('#chip-vision, [data-action="camera"], #btn-camera');
        let cameraVisible = false;
        if (camBtn) {
            const st = getComputedStyle(camBtn);
            const r = camBtn.getBoundingClientRect();
            cameraVisible = st.display !== 'none' && st.visibility !== 'hidden' && r.width > 16 && r.height > 16;
        }

        // Touch target dimensions
        const touchTargets = {};
        for (const sel of ['#btn-mic', '#cmd-form button[type="submit"]']) {
            const el = document.querySelector(sel);
            if (el) {
                const r = el.getBoundingClientRect();
                touchTargets[sel] = { width: Math.round(r.width), height: Math.round(r.height) };
            }
        }

        return {
            innerW,
            innerH,
            docScrollW: docEl.scrollWidth,
            bodyScrollW: body.scrollWidth,
            hasOverflow,
            bodyBg,
            viewportMeta,
            spatialWindowsOnBoot,
            spatialChildrenOnBoot,
            spatialIframesOnBoot,
            chromeEmojis,
            clippedNavControls,
            dockClipped,
            daemonPillText,
            daemonPillClipped,
            cpuText: cpuTxtEl ? (cpuTxtEl.textContent || '').trim() : '',
            ramText: ramTxtEl ? (ramTxtEl.textContent || '').trim() : '',
            fpsText: fpsTxtEl ? (fpsTxtEl.textContent || '').trim() : '',
            telHost: telHostEl ? (telHostEl.textContent || '').trim() : '',
            cpuGaugeReadings,
            mcpLiveClaim,
            cmdInputTag: cmdInput ? cmdInput.tagName : null,
            mobileTelemetryVisible,
            mobileTelemetryText,
            cameraVisible,
            touchTargets,
        };
    }"""
    )


def scenario_boot_standalone_desktop(browser, cfg):
    url = cfg["staticUrl"]
    ctx = browser.new_context(**DESKTOP_CTX)
    setup_context_isolation(ctx, "standalone", url, cfg.get("stubExternalFonts", True))
    page = ctx.new_page()
    pe, fsa, ace, noise = attach_telemetry_listeners(page, "standalone", url)
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        page.wait_for_timeout(1000)
        metrics = collect_layout_metrics(page)

        # Also test #wf-topic-form no-reload in desktop standalone
        page.evaluate("window.__noReloadSentinel = 'ALIVE'")
        wf_btn = page.locator('[data-open-drawer="workflows"]')
        wf_no_reload = False
        wf_url_clean = True
        if wf_btn.count() > 0 and wf_btn.first.is_visible():
            wf_btn.first.click()
            page.wait_for_timeout(200)
            wf_inp = page.locator("#wf-topic")
            if wf_inp.count() > 0 and wf_inp.first.is_visible():
                wf_inp.first.fill("fusion telemetry")
                wf_inp.first.press("Enter")
                page.wait_for_timeout(450)
                wf_no_reload = page.evaluate("window.__noReloadSentinel === 'ALIVE'")
                wf_url_clean = not page.url.endswith("?")
        metrics["wfNoReload"] = wf_no_reload
        metrics["wfUrlClean"] = wf_url_clean

        # Test bilingual local prompt & reload persistence in standalone
        page.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        page.wait_for_timeout(600)
        cmd = page.locator("#cmd-input")
        if cmd.count() > 0:
            cmd.fill("calc (12 * 12) + sqrt(16)")
            cmd.press("Enter")
            page.wait_for_timeout(900)
            chat_en = page.locator("#chat-stream").inner_text() if page.locator("#chat-stream").count() else ""
            metrics["standaloneCalcReply"] = chat_en
            cmd.fill("quelle heure est-il a Paris")
            cmd.press("Enter")
            page.wait_for_timeout(900)
            chat_fr = page.locator("#chat-stream").inner_text() if page.locator("#chat-stream").count() else ""
            metrics["standaloneFrReply"] = chat_fr

            page.reload(wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
            page.wait_for_timeout(700)
            chat_after_reload = page.locator("#chat-stream").inner_text() if page.locator("#chat-stream").count() else ""
            metrics["chatAfterReload"] = chat_after_reload

        return {
            "id": "boot_standalone_desktop",
            "mode": "standalone",
            "viewport": "1440x900",
            "ok": True,
            "assertions": metrics,
            "pageErrors": pe,
            "failedStaticAssets": fsa,
            "appConsoleErrors": ace,
            "ignoredNetworkNoise": noise,
            "error": None,
        }
    finally:
        safe_close_context(ctx)


def scenario_boot_standalone_mobile(browser, cfg):
    url = cfg["staticUrl"]
    ctx = browser.new_context(**MOBILE_CTX)
    setup_context_isolation(ctx, "standalone", url, cfg.get("stubExternalFonts", True))
    page = ctx.new_page()
    pe, fsa, ace, noise = attach_telemetry_listeners(page, "standalone", url)
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        page.wait_for_timeout(1000)
        metrics = collect_layout_metrics(page)

        # Open Glass-Box drawer on mobile & check bounds
        gb_btn = page.locator('[data-open-drawer="glassbox"]')
        gb_opens = False
        gb_fits = False
        if gb_btn.count() > 0 and gb_btn.first.is_visible():
            gb_btn.first.click()
            page.wait_for_timeout(250)
            gb_res = page.evaluate(
                """() => {
                const el = document.getElementById('glassbox-stream');
                if (!el) return { opens: false, fits: false };
                const dlg = el.closest('dialog, .drawer, .panel') || el;
                const r = dlg.getBoundingClientRect();
                const st = getComputedStyle(dlg);
                return {
                    opens: st.display !== 'none' && r.width > 100 && r.height > 40,
                    fits: r.left >= -2 && r.right <= window.innerWidth + 2,
                };
            }"""
            )
            gb_opens = gb_res["opens"]
            gb_fits = gb_res["fits"]
        metrics["glassboxDrawerOpens"] = gb_opens
        metrics["glassboxDrawerFits"] = gb_fits

        return {
            "id": "boot_standalone_mobile",
            "mode": "standalone",
            "viewport": "390x844",
            "ok": True,
            "assertions": metrics,
            "pageErrors": pe,
            "failedStaticAssets": fsa,
            "appConsoleErrors": ace,
            "ignoredNetworkNoise": noise,
            "error": None,
        }
    finally:
        safe_close_context(ctx)


def scenario_standalone_dynamic_fabrication(browser, cfg):
    url = cfg["staticUrl"]
    ctx = browser.new_context(**DESKTOP_CTX)
    setup_context_isolation(ctx, "standalone", url, cfg.get("stubExternalFonts", True))
    page = ctx.new_page()
    pe, fsa, ace, noise = attach_telemetry_listeners(page, "standalone", url)
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        page.wait_for_timeout(800)
        before = collect_layout_metrics(page)
        cmd = page.locator("#cmd-input")
        if cmd.count() > 0:
            cmd.fill("status report")
            cmd.press("Enter")
            page.wait_for_timeout(700)
        after = collect_layout_metrics(page)
        return {
            "id": "standalone_dynamic_fabrication",
            "mode": "standalone",
            "viewport": "1440x900",
            "ok": True,
            "assertions": {
                "beforeCpuText": before["cpuText"],
                "afterCpuText": after["cpuText"],
                "beforeCpuReadings": before["cpuGaugeReadings"],
                "afterCpuReadings": after["cpuGaugeReadings"],
                "mcpLiveClaim": after["mcpLiveClaim"],
                "daemonPillText": after["daemonPillText"],
            },
            "pageErrors": pe,
            "failedStaticAssets": fsa,
            "appConsoleErrors": ace,
            "ignoredNetworkNoise": noise,
            "error": None,
        }
    finally:
        safe_close_context(ctx)


def scenario_boot_daemon_desktop(browser, cfg):
    url = cfg["daemonUrl"]
    token = cfg.get("daemonToken", "")
    ctx = browser.new_context(**DESKTOP_CTX)
    setup_context_isolation(ctx, "daemon", url, cfg.get("stubExternalFonts", True))
    page = ctx.new_page()
    pe, fsa, ace, noise = attach_telemetry_listeners(page, "daemon", url)
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        connect_to_daemon_if_needed(page, url, token)
        page.wait_for_timeout(1200)
        metrics = collect_layout_metrics(page)

        # Execute a math prompt so Glass-Box trace populates and test expandable detail
        cmd = page.locator("#cmd-input")
        if cmd.count() > 0:
            cmd.fill("calc 7 * 6")
            cmd.press("Enter")
            page.wait_for_timeout(1200)

        trace_info = page.evaluate(
            """() => {
            const live = document.getElementById('hud-trace-live');
            const liveRows = live ? live.querySelectorAll('.ht-row, .gb-row, details, [data-trace-id]') : [];
            const gbBtn = document.querySelector('[data-open-drawer="glassbox"]');
            if (gbBtn) gbBtn.click();
            const stream = document.getElementById('glassbox-stream');
            const rows = stream ? stream.querySelectorAll('.gb-row, details, [data-trace-id]') : [];
            let expandedHasDetail = false;
            for (const row of rows) {
                const target = row.querySelector('summary') || row;
                target.click();
                const detail = row.querySelector('[data-trace-detail], .gb-detail, pre, code') || (row.tagName === 'DETAILS' && row.open ? row : null);
                if (detail && (detail.textContent || '').trim().length > 10) {
                    expandedHasDetail = true;
                    break;
                }
            }
            return {
                liveRowCount: liveRows.length,
                drawerRowCount: rows.length,
                expandedHasDetail,
            };
        }"""
        )
        metrics["traceInfo"] = trace_info

        return {
            "id": "boot_daemon_desktop",
            "mode": "daemon",
            "viewport": "1440x900",
            "ok": True,
            "assertions": metrics,
            "pageErrors": pe,
            "failedStaticAssets": fsa,
            "appConsoleErrors": ace,
            "ignoredNetworkNoise": noise,
            "error": None,
        }
    finally:
        safe_close_context(ctx)


def scenario_boot_daemon_mobile(browser, cfg):
    url = cfg["daemonUrl"]
    token = cfg.get("daemonToken", "")
    ctx = browser.new_context(**MOBILE_CTX)
    setup_context_isolation(ctx, "daemon", url, cfg.get("stubExternalFonts", True))
    page = ctx.new_page()
    pe, fsa, ace, noise = attach_telemetry_listeners(page, "daemon", url)
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        connect_to_daemon_if_needed(page, url, token)
        page.wait_for_timeout(1200)
        metrics = collect_layout_metrics(page)

        gb_btn = page.locator('[data-open-drawer="glassbox"]')
        gb_opens = False
        if gb_btn.count() > 0 and gb_btn.first.is_visible():
            gb_btn.first.click()
            page.wait_for_timeout(250)
            gb_opens = page.evaluate(
                """() => {
                const el = document.getElementById('glassbox-stream');
                if (!el) return false;
                const r = el.getBoundingClientRect();
                return r.width > 80 && r.height > 20;
            }"""
            )
        metrics["glassboxOpens"] = gb_opens

        return {
            "id": "boot_daemon_mobile",
            "mode": "daemon",
            "viewport": "390x844",
            "ok": True,
            "assertions": metrics,
            "pageErrors": pe,
            "failedStaticAssets": fsa,
            "appConsoleErrors": ace,
            "ignoredNetworkNoise": noise,
            "error": None,
        }
    finally:
        safe_close_context(ctx)


def scenario_arc_core_contract(browser, cfg):
    url = cfg["staticUrl"]
    ctx = browser.new_context(**DESKTOP_CTX)
    setup_context_isolation(ctx, "standalone", url, cfg.get("stubExternalFonts", True))
    page = ctx.new_page()
    pe, fsa, ace, noise = attach_telemetry_listeners(page, "standalone", url)
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        page.wait_for_timeout(300)
        res = page.evaluate(
            """async () => {
            window.MAJORIS?.core?.setPaused?.(true);
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            const mod = await import('/web/js/arcCore.js');
            const Cls = mod.HolographicArcCore;
            if (!Cls) {
                window.MAJORIS?.core?.setPaused?.(false);
                return { missingClass: true };
            }

            const canvas = document.createElement('canvas');
            canvas.width = 1440;
            canvas.height = 900;
            canvas.style.width = '1440px';
            canvas.style.height = '900px';
            document.body.appendChild(canvas);

            const core = new Cls(canvas);
            const expectedModes = ['idle', 'listening', 'thinking', 'tool_exec', 'speaking', 'transposing', 'loading', 'alert'];
            const modeResults = {};
            for (const m of expectedModes) {
                if (typeof core.setMode === 'function') core.setMode(m);
                modeResults[m] = core.mode;
            }

            let unknownModeThrew = false;
            try {
                if (typeof core.setMode === 'function') core.setMode('nonexistent_mode_xyz');
            } catch {
                unknownModeThrew = true;
            }

            const hasSetTether = typeof core.setTether === 'function';
            const hasSetAudioProvider = typeof core.setAudioProvider === 'function';
            const hasSetFrameCallback = typeof core.setFrameCallback === 'function';
            const hasSetPaused = typeof core.setPaused === 'function';
            const hasGetPerfMetrics = typeof core.getPerfMetrics === 'function';

            let audioProviderCalls = 0;
            if (hasSetTether) {
                core.setTether({ x: 300, y: 200 });
                core.setTether(null);
            }
            if (hasSetAudioProvider) {
                core.setAudioProvider(() => {
                    audioProviderCalls++;
                    return new Uint8Array(64).fill(140);
                });
            }

            let frameCbCalls = 0;
            if (hasSetFrameCallback) {
                core.setFrameCallback(() => { frameCbCalls++; });
            }

            await new Promise((r) => setTimeout(r, 350));
            const callsBeforePause = frameCbCalls;
            const perf = hasGetPerfMetrics ? core.getPerfMetrics() : null;

            let pausedFroze = false;
            let resumedAdvanced = false;
            if (hasSetPaused && hasSetFrameCallback) {
                core.setPaused(true);
                await new Promise((r) => setTimeout(r, 120));
                const frozenAt = frameCbCalls;
                await new Promise((r) => setTimeout(r, 280));
                pausedFroze = frameCbCalls === frozenAt;
                core.setPaused(false);
                await new Promise((r) => setTimeout(r, 250));
                resumedAdvanced = frameCbCalls > frozenAt;
            }

            if (hasSetPaused) core.setPaused(true);
            core.destroy?.();
            canvas.remove();
            window.MAJORIS?.core?.setPaused?.(false);

            return {
                missingClass: false,
                modeResults,
                unknownModeThrew,
                hasSetTether,
                hasSetAudioProvider,
                hasSetFrameCallback,
                hasSetPaused,
                hasGetPerfMetrics,
                audioProviderCalls,
                callsBeforePause,
                pausedFroze,
                resumedAdvanced,
                perf,
            };
        }"""
        )
        return {
            "id": "arc_core_contract",
            "mode": "standalone",
            "viewport": "1440x900",
            "ok": True,
            "assertions": res,
            "pageErrors": pe,
            "failedStaticAssets": fsa,
            "appConsoleErrors": ace,
            "ignoredNetworkNoise": noise,
            "error": None,
        }
    finally:
        safe_close_context(ctx)


def scenario_voice_worker_and_engine(browser, cfg):
    url = cfg["staticUrl"]
    mock_tts_url = cfg.get("mockTtsUrl", "")
    ctx = browser.new_context(**DESKTOP_CTX)
    setup_context_isolation(ctx, "standalone", url, cfg.get("stubExternalFonts", True))
    page = ctx.new_page()
    pe, fsa, ace, noise = attach_telemetry_listeners(page, "standalone", url)
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        page.wait_for_timeout(300)

        # Perform a real user gesture click first for audio context policy compliance
        page.mouse.click(24, 24)
        page.wait_for_timeout(100)

        res = page.evaluate(
            """async (mockTtsUrl) => {
            const crossOriginIsolated = Boolean(window.crossOriginIsolated);

            // 1. Test ttsWorker.js boot under !crossOriginIsolated
            const workerProbe = await fetch('/web/js/ttsWorker.js').catch(() => null);
            const workerCheck = !workerProbe || !workerProbe.ok
                ? { spawned: false, replied: false, error: 'ttsWorker.js HTTP ' + (workerProbe ? workerProbe.status : 'fetch_error') }
                : await new Promise((resolve) => {
                let done = false;
                const finish = (v) => { if (!done) { done = true; resolve(v); } };
                try {
                    const w = new Worker('/web/js/ttsWorker.js', { type: 'module' });
                    const timer = setTimeout(() => {
                        w.terminate();
                        finish({ spawned: true, replied: false, error: 'timeout' });
                    }, 3000);
                    w.onerror = (e) => {
                        clearTimeout(timer);
                        w.terminate();
                        finish({ spawned: false, replied: false, error: e.message || 'worker error' });
                    };
                    w.onmessage = (ev) => {
                        clearTimeout(timer);
                        w.terminate();
                        finish({ spawned: true, replied: true, reply: ev.data, error: null });
                    };
                    w.postMessage({ id: 1, type: 'status' });
                } catch (err) {
                    finish({ spawned: false, replied: false, error: String(err) });
                }
            });

            // 2. Test VoiceEngine contract, AudioContext unlock, stopSpeaking & barge-in queue
            const voiceMod = await import('/web/js/voice.js');
            const VoiceEngine = voiceMod.VoiceEngine;
            if (!VoiceEngine) {
                return {
                    crossOriginIsolated,
                    workerCheck,
                    missingVoiceEngine: true,
                    exports: Object.keys(voiceMod),
                };
            }

            const states = [];
            const voice = new VoiceEngine({
                daemonUrl: mockTtsUrl,
                onStateChange: (s) => states.push(s),
            });

            const unlockOk = typeof voice.unlockAudio === 'function';
            if (unlockOk) {
                await voice.unlockAudio();
            }

            // Explicit suspend + resume test using real AudioContext
            const testCtx = new AudioContext();
            await testCtx.suspend();
            const suspendedState = testCtx.state;
            await testCtx.resume();
            const resumedState = testCtx.state;
            await testCtx.close();

            const engineState = typeof voice.getEngineState === 'function' ? voice.getEngineState() : null;

            // Rapid double stopSpeaking safety
            let doubleStopThrew = false;
            try {
                voice.stopSpeaking();
                voice.stopSpeaking();
            } catch {
                doubleStopThrew = true;
            }

            // Back-to-back streaming speech + mid-playback barge-in non-deadlock
            let bargeInCompleted = false;
            if (
                mockTtsUrl &&
                typeof voice.beginStreamSpeech === 'function' &&
                typeof voice.pushStreamDelta === 'function' &&
                typeof voice.endStreamSpeech === 'function'
            ) {
                voice.beginStreamSpeech('en');
                voice.pushStreamDelta('First streaming response sentence one. ');
                voice.pushStreamDelta('Second streaming sentence follows.');
                await new Promise((r) => setTimeout(r, 350));
                voice.stopSpeaking();
                voice.beginStreamSpeech('fr');
                voice.pushStreamDelta('Deuxième réponse après interruption.');
                voice.endStreamSpeech();
                await new Promise((r) => setTimeout(r, 1200));
                bargeInCompleted = true;
                voice.stopSpeaking();
            }

            return {
                crossOriginIsolated,
                workerCheck,
                missingVoiceEngine: false,
                unlockOk,
                suspendedState,
                resumedState,
                engineState,
                doubleStopThrew,
                bargeInCompleted,
                statesObserved: states.slice(0, 10),
            };
        }""",
            mock_tts_url,
        )

        return {
            "id": "voice_worker_and_engine",
            "mode": "standalone",
            "viewport": "1440x900",
            "ok": True,
            "assertions": res,
            "pageErrors": pe,
            "failedStaticAssets": fsa,
            "appConsoleErrors": ace,
            "ignoredNetworkNoise": noise,
            "error": None,
        }
    finally:
        safe_close_context(ctx)


def scenario_local_brain_and_neural_engine(browser, cfg):
    url = cfg["staticUrl"]
    mock_llm_url = cfg.get("mockLlmUrl", "")
    ctx = browser.new_context(**DESKTOP_CTX)
    setup_context_isolation(ctx, "standalone", url, cfg.get("stubExternalFonts", True))
    page = ctx.new_page()
    pe, fsa, ace, noise = attach_telemetry_listeners(page, "standalone", url)
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        page.wait_for_timeout(300)
        res = page.evaluate(
            """async (mockLlmUrl) => {
            const neuralMod = await import('/web/js/neuralEngine.js');
            const brainMod = await import('/web/js/localBrain.js');

            const NeuralEngine = neuralMod.NeuralEngine;
            const LocalBrain = brainMod.LocalBrain;

            let neuralResult = { missing: !NeuralEngine, exports: Object.keys(neuralMod) };
            if (NeuralEngine) {
                const eng = new NeuralEngine();
                const caps = typeof eng.probeCapabilities === 'function' ? await eng.probeCapabilities() : null;
                const cached = typeof eng.hasCachedWeights === 'function' ? await eng.hasCachedWeights() : null;
                const status = typeof eng.getStatus === 'function' ? eng.getStatus() : null;
                const hasAbort = typeof eng.abort === 'function';
                if (hasAbort) eng.abort();
                neuralResult = { missing: false, caps, cached, status, hasAbort };
            }

            let brainResult = { missing: !LocalBrain, exports: Object.keys(brainMod) };
            if (LocalBrain) {
                const brain = new LocalBrain();
                const offlineOut = await brain.run('calc (12 * 12) + sqrt(16)', { lang: 'en' });
                const emptyOut = await brain.run('', { lang: 'en' });

                let byokTokens = [];
                let byokReply = '';
                let abortRejectedOrStopped = false;
                if (mockLlmUrl) {
                    const streamRes = await brain.run('Summarize quantum telemetry', {
                        lang: 'en',
                        byokConfig: {
                            provider: 'openai',
                            baseUrl: mockLlmUrl + '/v1',
                            apiKey: 'sk-mock-test',
                            model: 'mock-gpt-4o',
                        },
                        onToken: (tok) => byokTokens.push(tok),
                    });
                    byokReply = typeof streamRes === 'string' ? streamRes : (streamRes?.reply || '');

                    // AbortSignal cancellation check
                    const ac = new AbortController();
                    setTimeout(() => ac.abort(), 80);
                    try {
                        await brain.run('Slow streaming request', {
                            lang: 'en',
                            signal: ac.signal,
                            byokConfig: {
                                provider: 'openai',
                                baseUrl: mockLlmUrl + '/v1',
                                apiKey: 'sk-mock-test',
                                model: 'mock-gpt-4o',
                            },
                        });
                        abortRejectedOrStopped = ac.signal.aborted;
                    } catch {
                        abortRejectedOrStopped = true;
                    }
                }

                // Mission loop check
                const hasMissionLoop =
                    typeof brain.startMissionLoop === 'function' &&
                    typeof brain.stopMissionLoop === 'function';
                let missionLoopSafe = false;
                if (hasMissionLoop) {
                    brain.startMissionLoop(() => {});
                    brain.stopMissionLoop();
                    missionLoopSafe = true;
                }

                brainResult = {
                    missing: false,
                    offlineReply: typeof offlineOut === 'string' ? offlineOut : (offlineOut?.reply || ''),
                    emptyHandled: emptyOut !== undefined,
                    byokTokenCount: byokTokens.length,
                    byokReply,
                    abortRejectedOrStopped,
                    hasMissionLoop,
                    missionLoopSafe,
                };
            }

            return { neuralResult, brainResult };
        }""",
            mock_llm_url,
        )
        return {
            "id": "local_brain_and_neural_engine",
            "mode": "standalone",
            "viewport": "1440x900",
            "ok": True,
            "assertions": res,
            "pageErrors": pe,
            "failedStaticAssets": fsa,
            "appConsoleErrors": ace,
            "ignoredNetworkNoise": noise,
            "error": None,
        }
    finally:
        safe_close_context(ctx)


def scenario_spatial_hud_contract(browser, cfg):
    url = cfg["staticUrl"]
    ctx = browser.new_context(**DESKTOP_CTX)
    setup_context_isolation(ctx, "standalone", url, cfg.get("stubExternalFonts", True))
    page = ctx.new_page()
    pe, fsa, ace, noise = attach_telemetry_listeners(page, "standalone", url)
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        page.wait_for_timeout(300)
        res = page.evaluate(
            """async () => {
            const mod = await import('/web/js/spatialHud.js');
            const SpatialHud = mod.SpatialHud;
            if (!SpatialHud) {
                return { missingSpatialHud: true, exports: Object.keys(mod) };
            }

            const stage = document.createElement('div');
            stage.style.position = 'fixed';
            stage.style.inset = '0';
            document.body.appendChild(stage);

            const hud = new SpatialHud({ stageEl: stage });
            const methods = {
                spawn: typeof hud.spawn === 'function',
                getActiveItem: typeof hud.getActiveItem === 'function',
                getActiveTether: typeof hud.getActiveTether === 'function',
                closeWindow: typeof hud.closeWindow === 'function',
                closeAll: typeof hud.closeAll === 'function',
                dockWindow: typeof hud.dockWindow === 'function',
            };

            // Idempotent close on empty stage
            let emptyCloseThrew = false;
            try {
                hud.closeWindow('nonexistent-id');
                hud.closeAll();
            } catch {
                emptyCloseThrew = true;
            }

            // Spy URL.revokeObjectURL
            const revokedUrls = [];
            const origRevoke = URL.revokeObjectURL;
            URL.revokeObjectURL = (u) => {
                revokedUrls.push(u);
                return origRevoke.call(URL, u);
            };

            const blob = new Blob(['fake-png'], { type: 'image/png' });
            const blobUrl = URL.createObjectURL(blob);

            // Spawn artifact with dual-layer media + hostile XSS title/mediaUrl test
            const win1 = hud.spawn({
                id: 'art-1',
                kind: 'image',
                title: 'Cyan Marker <img src=x onerror="window.__spatialXss=1">',
                subtitle: '16x16 PNG',
                mediaUrl: blobUrl,
                kpis: [{ label: 'Pixels', value: '256' }],
                summary: 'Test visual payload',
                extractedText: 'Structured telemetry X-Ray data',
                tags: ['image'],
                createdAt: Date.now(),
            });

            const winEl = stage.querySelector('.holo-win');
            const xrayEl = winEl ? winEl.querySelector('.holo-xray-layer') : null;
            const mediaEl = winEl ? winEl.querySelector('.holo-media-layer') : null;
            const slider = winEl ? winEl.querySelector('input[type="range"]') : null;

            let peel = null;
            if (winEl && xrayEl && mediaEl && slider) {
                const setVal = (v) => {
                    slider.value = String(v);
                    slider.dispatchEvent(new Event('input', { bubbles: true }));
                    slider.dispatchEvent(new Event('change', { bubbles: true }));
                    return {
                        winOp: parseFloat(getComputedStyle(winEl).opacity),
                        xrayOp: parseFloat(getComputedStyle(xrayEl).opacity),
                        mediaOp: parseFloat(getComputedStyle(mediaEl).opacity),
                    };
                };
                const minState = setVal(slider.min || '0');
                const maxState = setVal(slider.max || '100');
                peel = { minState, maxState };
            }

            const rect = winEl ? winEl.getBoundingClientRect() : null;
            const cx = window.innerWidth / 2;
            const cy = window.innerHeight / 2;
            const insideViewport = rect
                ? rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth + 1 && rect.bottom <= window.innerHeight + 1
                : false;
            const overlapsCenter = rect
                ? cx >= rect.left && cx <= rect.right && cy >= rect.top && cy <= rect.bottom
                : true;

            // Hostile mediaUrl attribute breakout check
            hud.spawn({
                id: 'art-xss',
                kind: 'image',
                title: 'XSS Probe',
                mediaUrl: '" onerror="window.__spatialXss=2" data-x="',
                kpis: [],
                summary: '<script>window.__spatialXss=3</script>',
                extractedText: 'safe',
                tags: [],
                createdAt: Date.now(),
            });

            await new Promise((r) => setTimeout(r, 100));
            const xssTriggered = window.__spatialXss !== undefined;
            const rawScriptCount = stage.querySelectorAll('script').length;

            hud.closeWindow('art-1');
            hud.closeAll();
            URL.revokeObjectURL = origRevoke;
            stage.remove();

            return {
                missingSpatialHud: false,
                methods,
                emptyCloseThrew,
                hasWinEl: Boolean(winEl),
                hasXrayLayer: Boolean(xrayEl),
                hasMediaLayer: Boolean(mediaEl),
                hasSlider: Boolean(slider),
                peel,
                insideViewport,
                overlapsCenter,
                xssTriggered,
                rawScriptCount,
                revokedBlob: revokedUrls.includes(blobUrl),
                returnedWin: Boolean(win1),
            };
        }"""
        )

        # Also check mobile 390x844 clamping
        mctx = browser.new_context(**MOBILE_CTX)
        setup_context_isolation(mctx, "standalone", url, cfg.get("stubExternalFonts", True))
        mpage = mctx.new_page()
        try:
            mpage.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
            mpage.wait_for_timeout(200)
            mobile_clamp = mpage.evaluate(
                """async () => {
                const mod = await import('/web/js/spatialHud.js');
                if (!mod.SpatialHud) return { missing: true };
                const stage = document.createElement('div');
                stage.style.position = 'fixed';
                stage.style.inset = '0';
                document.body.appendChild(stage);
                const hud = new mod.SpatialHud({ stageEl: stage });
                hud.spawn({
                    id: 'mob-1',
                    kind: 'text',
                    title: 'Mobile Window',
                    kpis: [],
                    summary: 'Mobile test',
                    extractedText: 'Clamped',
                    tags: [],
                    createdAt: Date.now(),
                });
                const w = stage.querySelector('.holo-win');
                const r = w ? w.getBoundingClientRect() : null;
                hud.closeAll();
                stage.remove();
                return {
                    missing: false,
                    clamped: Boolean(r && r.left >= -1 && r.right <= window.innerWidth + 2),
                    rect: r ? { left: r.left, right: r.right, width: r.width } : null,
                };
            }"""
            )
            res["mobileClamp"] = mobile_clamp
        finally:
            safe_close_context(mctx)

        return {
            "id": "spatial_hud_contract",
            "mode": "standalone",
            "viewport": "1440x900",
            "ok": True,
            "assertions": res,
            "pageErrors": pe,
            "failedStaticAssets": fsa,
            "appConsoleErrors": ace,
            "ignoredNetworkNoise": noise,
            "error": None,
        }
    finally:
        safe_close_context(ctx)


def scenario_spatial_transposition_journey(browser, cfg):
    url = cfg["staticUrl"]
    fixtures = cfg.get("fixtures", {})
    ctx = browser.new_context(**DESKTOP_CTX)
    setup_context_isolation(ctx, "standalone", url, cfg.get("stubExternalFonts", True))
    page = ctx.new_page()
    pe, fsa, ace, noise = attach_telemetry_listeners(page, "standalone", url)
    try:
        page.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        page.wait_for_timeout(700)

        results = {}

        # Upload PNG and check Dual-Layer X-Ray Peel & non-overlapping Arc Core spawn
        if fixtures.get("png"):
            page.locator("#file-input").set_input_files(fixtures["png"])
            page.wait_for_timeout(700)
            results["png"] = page.evaluate(
                """() => {
                const win = document.querySelector('#spatial-stage .holo-win:last-of-type');
                if (!win) return { spawned: false };
                const r = win.getBoundingClientRect();
                const cx = window.MAJORIS?.core?.cx ?? 646;
                const cy = window.MAJORIS?.core?.cy ?? 418;
                const xray = win.querySelector('.holo-xray-layer');
                const media = win.querySelector('.holo-media-layer');
                const slider = win.querySelector('input[type="range"]');
                let peel = null;
                if (xray && media && slider) {
                    const measure = (val) => {
                        slider.value = String(val);
                        slider.dispatchEvent(new Event('input', { bubbles: true }));
                        slider.dispatchEvent(new Event('change', { bubbles: true }));
                        return {
                            winOp: parseFloat(getComputedStyle(win).opacity),
                            xrayOp: parseFloat(getComputedStyle(xray).opacity),
                            mediaOp: parseFloat(getComputedStyle(media).opacity),
                        };
                    };
                    peel = { minState: measure(slider.min || '0'), maxState: measure(slider.max || '100') };
                }
                return {
                    spawned: true,
                    insideViewport: r.left >= 0 && r.top >= 36 && r.right <= 1440 && r.bottom <= 900,
                    overlapsCoreCenter: cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom,
                    hasXrayLayer: Boolean(xray),
                    hasMediaLayer: Boolean(media),
                    peel,
                };
            }"""
            )

        # Upload CSV -> 1-Tap Query -> Omnibar Chip -> Grounded Follow-up -> Close clears chip
        if fixtures.get("csv"):
            page.locator("#file-input").set_input_files(fixtures["csv"])
            page.wait_for_timeout(700)
            csv_state = page.evaluate(
                """() => {
                const win = document.querySelector('#spatial-stage .holo-win:last-of-type');
                if (!win) return { spawned: false };
                const askBtn = win.querySelector('.holo-ask-btn, [data-holo-action="query"], button[title*="Query" i], button[title*="Ask" i]');
                if (askBtn) askBtn.click();
                return {
                    spawned: true,
                    text: (win.textContent || '').slice(0, 600),
                    clickedAsk: Boolean(askBtn),
                };
            }"""
            )
            page.wait_for_timeout(300)
            chip_info = page.evaluate(
                """() => {
                const chip = document.querySelector('[data-artifact-chip], .artifact-chip, #active-artifact-chip, .omnibar-artifact');
                const visible = Boolean(chip && getComputedStyle(chip).display !== 'none' && (chip.textContent || '').trim().length > 0);
                return { visible, text: chip ? (chip.textContent || '').trim() : '' };
            }"""
            )

            cmd = page.locator("#cmd-input")
            if cmd.count() > 0:
                cmd.fill("What is the revenue for Alpha, Core?")
                cmd.press("Enter")
                page.wait_for_timeout(1000)
            reply_text = page.locator("#chat-stream").inner_text() if page.locator("#chat-stream").count() else ""

            # Close CSV window and check chip cleared
            page.evaluate(
                """() => {
                const wins = document.querySelectorAll('#spatial-stage .holo-win');
                const last = wins[wins.length - 1];
                const closeBtn = last?.querySelector('.holo-close, [data-holo-action="close"]');
                if (closeBtn) closeBtn.click();
            }"""
            )
            page.wait_for_timeout(300)
            chip_after_close = page.evaluate(
                """() => {
                const chip = document.querySelector('[data-artifact-chip], .artifact-chip, #active-artifact-chip, .omnibar-artifact');
                const visible = Boolean(chip && getComputedStyle(chip).display !== 'none' && (chip.textContent || '').trim().length > 0);
                return { visible };
            }"""
            )
            results["csv"] = {
                **csv_state,
                "chipBeforeClose": chip_info,
                "groundedReply": reply_text,
                "chipAfterClose": chip_after_close,
            }

        # Upload Valid PDF and verify no raw PDF binary corruption
        if fixtures.get("pdf"):
            page.locator("#file-input").set_input_files(fixtures["pdf"])
            page.wait_for_timeout(800)
            results["pdf"] = page.evaluate(
                """() => {
                const win = document.querySelector('#spatial-stage .holo-win:last-of-type');
                if (!win) return { spawned: false };
                const txt = (win.textContent || '');
                return {
                    spawned: true,
                    hasRawPdfSyntax: /%PDF-1\\.|\\bendobj\\b|\\bxref\\b/.test(txt),
                    excerpt: txt.slice(0, 500),
                };
            }"""
            )

        # Upload JSON & JS
        for key in ("json", "js"):
            if fixtures.get(key):
                page.locator("#file-input").set_input_files(fixtures[key])
                page.wait_for_timeout(450)
                results[key] = page.evaluate(
                    """() => {
                    const win = document.querySelector('#spatial-stage .holo-win:last-of-type');
                    return { spawned: Boolean(win), excerpt: win ? (win.textContent || '').slice(0, 300) : '' };
                }"""
                )

        # Upload Corrupt PDF, Broken CSV, Broken JSON (boundary resilience)
        for key in ("corruptPdf", "brokenCsv", "brokenJson"):
            if fixtures.get(key):
                page.locator("#file-input").set_input_files(fixtures[key])
                page.wait_for_timeout(400)
                results[key] = {"uploaded": True}

        return {
            "id": "spatial_transposition_journey",
            "mode": "standalone",
            "viewport": "1440x900",
            "ok": True,
            "assertions": results,
            "pageErrors": pe,
            "failedStaticAssets": fsa,
            "appConsoleErrors": ace,
            "ignoredNetworkNoise": noise,
            "error": None,
        }
    finally:
        safe_close_context(ctx)


def scenario_dialogue_markdown_reload_xss(browser, cfg):
    url = cfg.get("daemonUrl") or cfg["staticUrl"]
    mode = "daemon" if cfg.get("daemonUrl") else "standalone"
    ctx = browser.new_context(**DESKTOP_CTX)
    setup_context_isolation(ctx, mode, url, cfg.get("stubExternalFonts", True))
    page = ctx.new_page()
    pe, fsa, ace, noise = attach_telemetry_listeners(page, mode, url)

    # Intercept /api/agent/stream to emit deterministic incremental NDJSON chunks with RICH_MARKDOWN_WITH_XSS
    if cfg.get("interceptRichMarkdown", True):
        md_chunks = [
            RICH_MARKDOWN_WITH_XSS[:120],
            RICH_MARKDOWN_WITH_XSS[120:260],
            RICH_MARKDOWN_WITH_XSS[260:],
        ]
        ndjson_lines = []
        acc = ""
        for ch in md_chunks:
            acc += ch
            ndjson_lines.append(json.dumps({"type": "token", "delta": ch, "full": acc, "tokPerSec": 42}))
        ndjson_lines.append(
            json.dumps(
                {
                    "type": "metrics",
                    "provider": "mock-openai",
                    "model": "mock-gpt-4o",
                    "tokPerSec": 42,
                    "ttftMs": 12,
                    "totalMs": 80,
                    "steps": 1,
                    "toolCalls": 0,
                }
            )
        )
        ndjson_lines.append(
            json.dumps(
                {
                    "type": "done",
                    "sessionId": "sess-md-1",
                    "reply": RICH_MARKDOWN_WITH_XSS,
                    "lang": "en",
                    "provider": "mock-openai",
                    "model": "mock-gpt-4o",
                    "metrics": {"tokPerSec": 42, "steps": 1, "toolCalls": 0},
                    "trace": [],
                    "artifacts": [],
                }
            )
        )
        ndjson_body = "\n".join(ndjson_lines) + "\n"
        page.route(
            "**/api/agent/stream",
            lambda route: route.fulfill(
                status=200,
                content_type="application/x-ndjson; charset=utf-8",
                body=ndjson_body,
            ),
        )

    try:
        page.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        if mode == "daemon":
            connect_to_daemon_if_needed(page, url, cfg.get("daemonToken", ""))
        page.wait_for_timeout(500)

        # Check textarea & Shift+Enter multiline
        cmd_info = page.evaluate(
            """() => {
            const el = document.getElementById('cmd-input');
            return { tagName: el ? el.tagName : null };
        }"""
        )

        cmd = page.locator("#cmd-input")
        if cmd_info["tagName"] == "TEXTAREA":
            cmd.click()
            cmd.type("line1")
            page.keyboard.press("Shift+Enter")
            cmd.type("line2")
            multiline_val = cmd.input_value()
            cmd.fill("")
        else:
            multiline_val = ""

        cmd.fill("Render rich markdown test")
        cmd.press("Enter")
        page.wait_for_timeout(1200)

        md_check = page.evaluate(
            """() => {
            const bodies = document.querySelectorAll('#chat-stream .msg--ai .msg__body, #chat-stream .msg--ai');
            const body = bodies[bodies.length - 1];
            if (!body) return { hasBody: false };
            const inlineCodes = [...body.querySelectorAll('code')].filter((c) => !c.closest('pre'));
            const literalCode = inlineCodes.find((c) => (c.textContent || '').includes('a * b * c'));
            const inlineHasEm = literalCode ? literalCode.querySelectorAll('em').length > 0 : null;
            const copyBtns = body.querySelectorAll('pre button, .code-block button, [data-copy-code]');
            const badLinks = [...body.querySelectorAll('a[href]')].filter((a) =>
                /^\\s*javascript:/i.test(a.getAttribute('href') || '')
            );
            return {
                hasBody: true,
                h1: body.querySelectorAll('h1').length,
                h2: body.querySelectorAll('h2').length,
                h3: body.querySelectorAll('h3').length,
                olLi: body.querySelectorAll('ol li').length,
                ulLi: body.querySelectorAll('ul li').length,
                blockquote: body.querySelectorAll('blockquote').length,
                hr: body.querySelectorAll('hr').length,
                tableTh: body.querySelectorAll('table th').length,
                tableTd: body.querySelectorAll('table td').length,
                literalInlineCode: Boolean(literalCode),
                inlineHasEm,
                preCodeText: body.querySelector('pre code')?.textContent || '',
                copyButtonCount: copyBtns.length,
                xssExecuted: window.__mdXss !== undefined,
                scriptCount: body.querySelectorAll('script').length,
                onerrorCount: body.querySelectorAll('[onerror]').length,
                jsLinkCount: badLinks.length,
            };
        }"""
        )

        # Reload persistence check
        page.reload(wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        page.wait_for_timeout(700)
        persisted_text = page.locator("#chat-stream").inner_text() if page.locator("#chat-stream").count() else ""

        # Purge Local Data check
        page.evaluate(
            """() => {
            localStorage.setItem('majoris_test_key', 'secret-val');
            sessionStorage.setItem('majoris_openai_key', 'sk-temp');
        }"""
        )
        purge_result = page.evaluate(
            """() => {
            const btn = document.querySelector('#btn-purge-data, [data-action="purge-local"], button[id*="purge" i]');
            if (!btn) return { found: false };
            btn.click();
            return {
                found: true,
                remainingLocal: localStorage.getItem('majoris_test_key'),
                remainingSession: sessionStorage.getItem('majoris_openai_key'),
            };
        }"""
        )

        return {
            "id": "dialogue_markdown_reload_xss",
            "mode": mode,
            "viewport": "1440x900",
            "ok": True,
            "assertions": {
                "cmdTagName": cmd_info["tagName"],
                "shiftEnterMultiline": "\n" in multiline_val,
                "markdown": md_check,
                "persistedAfterReload": "Majoris Heading One" in persisted_text or "Render rich markdown test" in persisted_text,
                "purgeResult": purge_result,
            },
            "pageErrors": pe,
            "failedStaticAssets": fsa,
            "appConsoleErrors": ace,
            "ignoredNetworkNoise": noise,
            "error": None,
        }
    finally:
        safe_close_context(ctx)


def scenario_glassbox_approval_ui(browser, cfg):
    url = cfg["daemonUrl"]
    token = cfg.get("daemonToken", "")
    synthetic = cfg.get("syntheticApproval", False)
    ctx = browser.new_context(**DESKTOP_CTX)
    setup_context_isolation(ctx, "daemon", url, cfg.get("stubExternalFonts", True))
    page = ctx.new_page()
    pe, fsa, ace, noise = attach_telemetry_listeners(page, "daemon", url)

    decided_requests = []

    if synthetic:
        approval_ndjson = "\n".join(
            [
                json.dumps(
                    {
                        "type": "approval",
                        "approval": {
                            "id": "apr_synth_1",
                            "toolName": "shell.exec",
                            "args": {"command": "echo MAJORIS_APPROVED_77"},
                            "reason": "Shell execution requires confirmation",
                            "preview": "echo MAJORIS_APPROVED_77",
                            "risk": "confirm",
                        },
                    }
                ),
                json.dumps(
                    {
                        "type": "token",
                        "delta": "Approved output: MAJORIS_APPROVED_77",
                        "full": "Approved output: MAJORIS_APPROVED_77",
                        "tokPerSec": 30,
                    }
                ),
                json.dumps(
                    {
                        "type": "done",
                        "sessionId": "s-apr-1",
                        "reply": "Approved output: MAJORIS_APPROVED_77",
                        "lang": "en",
                        "provider": "mock",
                        "model": "mock",
                        "metrics": {"steps": 1, "toolCalls": 1},
                        "trace": [],
                        "artifacts": [],
                    }
                ),
            ]
        ) + "\n"
        page.route(
            "**/api/agent/stream",
            lambda route: route.fulfill(
                status=200,
                content_type="application/x-ndjson; charset=utf-8",
                body=approval_ndjson,
            ),
        )

    def track_decide(route):
        req = route.request
        decided_requests.append({"url": req.url, "body": req.post_data})
        if synthetic:
            route.fulfill(
                status=200,
                content_type="application/json",
                body=json.dumps({"ok": True, "approvalId": "apr_synth_1", "decision": "allow_once"}),
            )
        else:
            route.continue_()

    page.route("**/api/approvals/*/decide", track_decide)

    try:
        page.goto(url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        connect_to_daemon_if_needed(page, url, token)
        page.wait_for_timeout(500)

        cmd = page.locator("#cmd-input")
        cmd.fill("shell: echo MAJORIS_APPROVED_77")
        cmd.press("Enter")
        page.wait_for_timeout(1200)

        card_state = page.evaluate(
            """() => {
            const card = document.querySelector('[data-approval-id], .approval-card, .gb-approval');
            if (!card) return { found: false };
            const txt = (card.textContent || '');
            const allowBtn = card.querySelector('[data-decision="allow_once"], button[data-approve]') ||
                [...card.querySelectorAll('button')].find((b) => /allow|approve/i.test(b.textContent || ''));
            const denyBtn = card.querySelector('[data-decision="deny"], button[data-deny]') ||
                [...card.querySelectorAll('button')].find((b) => /deny|reject|block/i.test(b.textContent || ''));
            if (allowBtn) allowBtn.click();
            return {
                found: true,
                hasToolName: /shell\\.exec|echo/i.test(txt),
                hasAllowBtn: Boolean(allowBtn),
                hasDenyBtn: Boolean(denyBtn),
            };
        }"""
        )
        page.wait_for_timeout(1200)
        chat_text = page.locator("#chat-stream").inner_text() if page.locator("#chat-stream").count() else ""

        return {
            "id": "glassbox_approval_ui",
            "mode": "daemon",
            "viewport": "1440x900",
            "ok": True,
            "assertions": {
                "cardState": card_state,
                "decidedRequests": decided_requests,
                "chatText": chat_text,
            },
            "pageErrors": pe,
            "failedStaticAssets": fsa,
            "appConsoleErrors": ace,
            "ignoredNetworkNoise": noise,
            "error": None,
        }
    finally:
        safe_close_context(ctx)


def scenario_qr_pair_and_playbooks(browser, cfg):
    url = cfg["daemonUrl"]
    token = cfg.get("daemonToken", "")
    ctx = browser.new_context(**DESKTOP_CTX)
    setup_context_isolation(ctx, "daemon", url, cfg.get("stubExternalFonts", True))
    page = ctx.new_page()
    pe, fsa, ace, noise = attach_telemetry_listeners(page, "daemon", url)
    try:
        pair_url = f"{url}/#pair=123456" + (f"&token={token}" if token else "")
        page.goto(pair_url, wait_until="domcontentloaded", timeout=cfg.get("timeoutMs", 15000))
        page.wait_for_timeout(900)

        qr_check = page.evaluate(
            """async () => {
            try {
                const mod = await import('/web/js/qr.js');
                if (typeof mod.renderQrSvg !== 'function') return { hasQrModule: false };
                const svg = mod.renderQrSvg('http://127.0.0.1:7777/#pair=123456', { size: 180, fg: '#00e5ff', bg: '#01070f' });
                return {
                    hasQrModule: true,
                    validSvg: typeof svg === 'string' && svg.includes('<svg') && svg.includes('</svg>'),
                };
            } catch (err) {
                return { hasQrModule: false, error: String(err) };
            }
        }"""
        )

        # Verify #wf-topic-form empty & non-empty Enter never reloads page
        page.evaluate("window.__noReloadSentinel = 'ALIVE'")
        wf_btn = page.locator('[data-open-drawer="workflows"]')
        wf_empty_ok = False
        wf_nonempty_ok = False
        if wf_btn.count() > 0 and wf_btn.first.is_visible():
            wf_btn.first.click()
            page.wait_for_timeout(200)
            inp = page.locator("#wf-topic")
            if inp.count() > 0 and inp.first.is_visible():
                inp.first.fill("")
                inp.first.press("Enter")
                page.wait_for_timeout(300)
                wf_empty_ok = page.evaluate("window.__noReloadSentinel === 'ALIVE'") and not page.url.endswith("?")
                if not wf_empty_ok:
                    page.evaluate("window.__noReloadSentinel = 'ALIVE'")
                    if wf_btn.count() > 0 and wf_btn.first.is_visible():
                        wf_btn.first.click()
                        page.wait_for_timeout(200)
                if inp.count() > 0 and inp.first.is_visible():
                    inp.first.fill("telemetry check")
                    inp.first.press("Enter")
                    page.wait_for_timeout(300)
                    wf_nonempty_ok = page.evaluate("window.__noReloadSentinel === 'ALIVE'") and not page.url.endswith("?")

        pill_text = (page.locator("#daemon-pill").first.text_content() or "").strip() if page.locator("#daemon-pill").count() else ""

        return {
            "id": "qr_pair_and_playbooks",
            "mode": "daemon",
            "viewport": "1440x900",
            "ok": True,
            "assertions": {
                "qrCheck": qr_check,
                "wfEmptyNoReload": wf_empty_ok,
                "wfNonEmptyNoReload": wf_nonempty_ok,
                "daemonPillText": pill_text,
            },
            "pageErrors": pe,
            "failedStaticAssets": fsa,
            "appConsoleErrors": ace,
            "ignoredNetworkNoise": noise,
            "error": None,
        }
    finally:
        safe_close_context(ctx)


SCENARIOS = {
    "boot_standalone_desktop": scenario_boot_standalone_desktop,
    "boot_standalone_mobile": scenario_boot_standalone_mobile,
    "standalone_dynamic_fabrication": scenario_standalone_dynamic_fabrication,
    "boot_daemon_desktop": scenario_boot_daemon_desktop,
    "boot_daemon_mobile": scenario_boot_daemon_mobile,
    "arc_core_contract": scenario_arc_core_contract,
    "voice_worker_and_engine": scenario_voice_worker_and_engine,
    "local_brain_and_neural_engine": scenario_local_brain_and_neural_engine,
    "spatial_hud_contract": scenario_spatial_hud_contract,
    "spatial_transposition_journey": scenario_spatial_transposition_journey,
    "dialogue_markdown_reload_xss": scenario_dialogue_markdown_reload_xss,
    "glassbox_approval_ui": scenario_glassbox_approval_ui,
    "qr_pair_and_playbooks": scenario_qr_pair_and_playbooks,
}


def main():
    t0 = time.monotonic()
    raw = sys.stdin.read()
    try:
        cfg = json.loads(raw)
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"Invalid stdin JSON: {exc}", "results": []}))
        sys.exit(1)

    requested = cfg.get("scenarios", [])
    results = []
    browser_label = "unknown"

    with sync_playwright() as p:
        browser, browser_label = launch_chromium(p)
        try:
            for name in requested:
                fn = SCENARIOS.get(name)
                st = time.monotonic()
                if not fn:
                    results.append(
                        {
                            "id": name,
                            "ok": False,
                            "durationMs": 0,
                            "error": f"Unknown browser scenario: {name}",
                            "assertions": {},
                            "pageErrors": [],
                            "failedStaticAssets": [],
                            "appConsoleErrors": [],
                            "ignoredNetworkNoise": [],
                        }
                    )
                    continue
                try:
                    out = fn(browser, cfg)
                    out["durationMs"] = int((time.monotonic() - st) * 1000)
                    results.append(out)
                except Exception as exc:
                    results.append(
                        {
                            "id": name,
                            "ok": False,
                            "durationMs": int((time.monotonic() - st) * 1000),
                            "error": f"{type(exc).__name__}: {exc}\n{traceback.format_exc()}",
                            "assertions": {},
                            "pageErrors": [],
                            "failedStaticAssets": [],
                            "appConsoleErrors": [],
                            "ignoredNetworkNoise": [],
                        }
                    )
        finally:
            browser.close()

    total_ms = int((time.monotonic() - t0) * 1000)
    print(
        json.dumps(
            {
                "ok": all(r.get("ok") for r in results),
                "browser": browser_label,
                "durationMs": total_ms,
                "results": results,
            }
        )
    )


if __name__ == "__main__":
    main()
