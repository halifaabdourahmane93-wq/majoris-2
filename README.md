# MAJORIS 2.0

**MAJORIS 2.0** (`v2.2.0`) is a zero-dependency, local-first autonomous AI operating system and electric-cyan holographic Arc-Reactor HUD designed to run 24/7 across macOS, Linux, Windows, Docker, Android, and iOS.

- **Live PWA:** https://halifaabdourahmane93-wq.github.io/majoris-2/
- **Repository:** https://github.com/halifaabdourahmane93-wq/majoris-2

---

## Visual Preview

| Core Standby (Desktop `1440×900`) | Active Workspace & X-Ray Transposition | Mobile PWA (`390×844`) |
|---|---|---|
| ![MAJORIS 2.0 Core Standby](assets/preview-core.png) | ![MAJORIS 2.0 Active Workspace](assets/preview-workspace.png) | ![MAJORIS 2.0 Mobile PWA](assets/preview-mobile.png) |

---

## Key Capabilities

- **Dual-Mode Architecture:** Run purely standalone in your browser (PWA with offline Cache API, Web Worker LLM, and Web Worker neural voice) or link to the local Node.js 22+ daemon for 30+ OS tools, hybrid RAG memory, 24/7 scheduled missions, and bidirectional MCP.
- **Natural Bilingual Neural Voice (EN / FR):** Off-main-thread Web Worker Piper VITS ONNX + optional Kokoro-82M (EN) + multi-tier daemon TTS failover (local Kokoro/Piper HTTP `:8880`, native `piper` CLI, macOS enhanced `say`, OpenAI `gpt-4o-mini-tts`, ElevenLabs). Zero silent robotic fallback, iOS-safe Web Audio unlock, double-buffered prefetch, barge-in, and continuous conversation mode.
- **Glass-Box Safety & Transparency:** 3-tier `PolicyEngine` (`safe` / `confirm` / `deny`), canonical `realpathSync` workspace jail, SSRF blocking, secret scrubbing, live collapsible execution traces, and interactive approval cards (`Allow Once` / `Allow Session` / `Deny`).
- **Universal Multimodal X-Ray Transposer:** User-driven transposition for YouTube URLs, GitHub repositories, arXiv papers, web articles, PDFs, DOCX, CSV/TSV, JSON, Markdown, source code, images (EXIF & palette), audio, and local video with true dual-layer X-Ray Peel slider (`0%–100%`), pinch/rotate physics, and flick inertia. Zero hardcoded demo media.
- **Universal LLM Router:** Parallel local probing across Ollama (`:11434`), LM Studio (`:1234`), llama.cpp (`:8080`), and vLLM (`:8000`), plus OpenAI-compatible BYOK, Anthropic Claude, Google Gemini, and an offline deterministic synthesizer.
- **Bidirectional MCP (`2025-03-26` & `2024-11-05`):** Streamable HTTP `/api/mcp`, clean `node cli.mjs mcp-stdio`, and external MCP client registry (`mcp.<server>.<tool>`).
- **Hybrid RAG Memory & 24/7 Scheduler:** Accent-folded BM25 + optional vector embeddings (RRF `k=60`), atomic persistence, knowledge graph, interval/cron/`fs.watch`/CPU-RAM-disk threshold triggers, and outbound webhooks.
- **Honest Telemetry & Privacy:** Standalone mode never fabricates CPU/RAM or claims MCP is online. API keys stay strictly in `sessionStorage` by default, with one-click local data purge.

---

## Quick Start

### 1. Run Locally (Zero npm Dependencies, Node.js 22+)

```bash
git clone https://github.com/halifaabdourahmane93-wq/majoris-2.git
cd majoris-2
node cli.mjs start --port 7777
```

Open `http://127.0.0.1:7777` in your browser.

### 2. Mobile LAN Bridge (QR Code + 6-Digit PIN)

```bash
node cli.mjs start --lan --port 7777
```

Scan the printed ASCII QR code or open the **Link** drawer inside the HUD to pair your phone over LAN with an auto-generated Bearer token (`~/.majoris/auth.json`).

### 3. CLI Subcommands

```bash
node cli.mjs start [--port 7777] [--host 127.0.0.1] [--lan] [--data-dir ~/.majoris] [--workspace .]
node cli.mjs mcp-stdio [--data-dir ~/.majoris] [--workspace .]
node cli.mjs ask "Inspect system telemetry"
node cli.mjs research "Sparse Autoencoders"
node cli.mjs workflow system-health-audit
node cli.mjs transpose "<YOUTUBE_URL>"
node cli.mjs doctor
```

---

## Cross-Platform 24/7 Installers

### macOS (`launchd`), Linux (`systemd --user` + linger), Android Termux

```bash
curl -fsSL https://raw.githubusercontent.com/halifaabdourahmane93-wq/majoris-2/main/installers/install.sh | bash
```

Uninstall: `bash installers/install.sh --uninstall`

### Windows 10 / 11 (PowerShell Hidden Task)

```powershell
irm https://raw.githubusercontent.com/halifaabdourahmane93-wq/majoris-2/main/installers/install.ps1 | iex
```

Uninstall: `.\installers\install.ps1 -Uninstall`

### Docker & Optional Local Neural Voice (`--profile voice`)

```bash
docker compose -f installers/docker-compose.yml up -d
# With optional Kokoro-FastAPI neural voice server on port 8880:
docker compose -f installers/docker-compose.yml --profile voice up -d
```

---

## Verification

```bash
npm test
```

Runs all 6 zero-dependency Node.js test suites covering core tools/policy/RAG/scheduler, daemon/MCP/sessions/TTS, voice/neural workers, spatial transposer/QR, streaming Markdown/PWA hygiene, and end-to-end integration.

---

## License

MIT
