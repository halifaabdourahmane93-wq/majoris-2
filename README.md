<div align="center">

# MAJORIS 2.0

### Ultra-Performant Autonomous Cyan Holographic AI OS

**Electric-Cyan Arc-Reactor 3-Zone HUD (< 1 ms/frame) · Live CPU/RAM/FPS Gauges & Always-Visible Glass-Box Trace · NDJSON Token Streaming · On-Device Qwen 2.5 WebGPU/WASM LLM · Automatic OPFS-Cached Human Neural Voice (Piper EN/FR & Kokoro-82M) · User-Driven X-Ray Transposition · Live Vision · 23 Local OS Tools · MCP JSON-RPC 2.0 Server · 24/7 Daemon**

[![Launch MAJORIS 2.0](https://img.shields.io/badge/LIVE_SPATIAL_PWA-Launch_Majoris_2.0-00e5ff?style=for-the-badge&logo=googlechrome&logoColor=01070f)](https://halifaabdourahmane93-wq.github.io/majoris-2/)
[![CI & Pages](https://github.com/halifaabdourahmane93-wq/majoris-2/actions/workflows/ci-pages.yml/badge.svg)](https://github.com/halifaabdourahmane93-wq/majoris-2/actions/workflows/ci-pages.yml)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0_npm_packages-2ef2a5?style=for-the-badge)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-7df9ff?style=for-the-badge)](LICENSE)

</div>

---

## Live Interactive OS (Desktop, Android & iPhone)

- **Launch directly in any browser (installable PWA):** **[https://halifaabdourahmane93-wq.github.io/majoris-2/](https://halifaabdourahmane93-wq.github.io/majoris-2/)**
- **Automatic Local Human Voice & On-Device AI:** MAJORIS automatically caches and restores **Piper VITS Human Neural Voices** (`en_GB-alan-medium` British male, `fr_FR-tom-medium` French male, `fr_FR-siwis-medium` French female) inside browser **OPFS** with zero API keys, and streams **Qwen 2.5 1.5B / Llama 3.2** directly on your GPU/CPU via WebGPU or WASM `TextStreamer`.
- **Full OS Control via Zero-Dependency Daemon:** Start the Node.js 22+ daemon on macOS, Linux, Windows, Docker, or Android Termux to unlock **23 local OS tools**, non-blocking **real-time CPU%/RAM telemetry (`GET /api/telemetry`)**, **NDJSON live streaming (`POST /api/agent/stream`)**, local **Ollama (text + vision)**, **24/7 autonomous playbooks & webhooks**, and the **MCP JSON-RPC 2.0 server**.

<p align="center">
  <img src="assets/preview-core.png" alt="MAJORIS 2.0 electric-cyan holographic Arc-Reactor 3-zone HUD with live circular telemetry gauges, acoustic oscilloscope, Glass-Box trace, and streaming dialogue" width="100%">
</p>

### Live NDJSON Streaming · Spatial X-Ray Windows · Instant Zero-Key Utilities

Every exchange streams live in structured **Markdown** (headings, tables, lists, code blocks) with per-message **Speak**, **Copy**, **Stop**, latency/`tok/s` readouts, and **Export `.md`**. Drag **your own** YouTube URL, local video (`.mp4`/`.webm`), audio, image, CSV, JSON, or source code onto the cyan arc core to open an interactive **X-Ray window** with **adjustable glass opacity**, **2-finger pinch zoom**, and a **live optical tether beam** back to the core.

<p align="center">
  <img src="assets/preview-workspace.png" alt="MAJORIS 2.0 active workspace showing floating cyan Python sandbox X-Ray window, deduplicated Glass-Box trace rail, live CPU/RAM gauges, SHA-256 crypto, and bilingual Markdown responses" width="100%">
</p>

<details>
<summary><strong>Preview Smartphone PWA Mode (iPhone &amp; Android 390×844)</strong></summary>
<p align="center">
  <img src="assets/preview-mobile.png" alt="MAJORIS 2.0 mobile spatial interface with cyan Arc-Reactor core and live Markdown dialogue" width="320">
</p>
</details>

---

## Core Engineering Pillars

### 1. Ultra-Performant Cyan Holographic Arc-Reactor HUD (< 1 ms/frame)
- **Zero `shadowBlur` Hot Loop**: Precomputed offscreen volumetric glow sprite, 140-vertex Fibonacci geodesic sphere with precomputed static edge pairs, and 120-tick trigonometric lookup tables render smoothly at 60–120 FPS (~0.7–1.5 ms draw time).
- **Symmetric 3-Zone Command Layout**:
  - **Left Tactical Rail**: Circular SVG gauges for live **CPU%**, **RAM%**, and **FPS**, neural/audio telemetry, live acoustic mini-oscilloscope, and **always-visible deduplicated Glass-Box Trace** showing every `intent`, `memory`, `plan`, `tool.call`, `tool.result`, and `response`.
  - **Center Arc-Reactor Core**: 5 counter-rotating mechanical segmented rings, 72-bar radial FFT equalizer, 8-blade turbine plasma heart, 4 orbital 45° tactical callout vectors, magnetic drag tether beam, and download progress ring.
  - **Right Dialogue Stream**: Permanent translucent Markdown panel with live streaming cursor, latency / `tok/s` badge, **Stop** control, and **Export `.md`**.
- **Accessible & Modern**: Native `<dialog>` modals with `closedby="any"` light-dismiss and `autofocus`, visible **Pause/Play** HUD motion toggle, `prefers-reduced-motion` support, and CSS containment (`contain: layout style paint`).

### 2. Automatic Persistent Human Neural Voice (EN & FR, Zero API Key)
- **OPFS-Cached Piper VITS Neural WASM (`@diffusionstudio/vits-web`)**: Genuine human **British English (`en_GB-alan-medium`)**, **French Male (`fr_FR-tom-medium`)**, and **French Female (`fr_FR-siwis-medium`)** neural speech auto-restored from Origin Private File System on reload and silently warmed on startup.
- **Sentence-Level Streaming Speech Queue**: Begins synthesizing and playing completed sentences immediately while tokens are still streaming.
- **On-Device Kokoro-82M Neural ONNX (`kokoro-js`)**, local daemon Kokoro/Piper HTTP TTS (`:8880`), **ElevenLabs Multilingual v2**, and **OpenAI HD (`tts-1-hd`)**.

### 3. Streaming Local AI Brain & Instant Zero-Key Utilities
- **On-Device WebGPU (`@mlc-ai/web-llm`) & Universal WASM `TextStreamer` (`@huggingface/transformers` v3)**: Runs **`Qwen2.5-1.5B-Instruct`**, **`Llama-3.2-1B-Instruct`**, or **`Qwen2.5-0.5B-Instruct`** locally with live `tok/s` tracking and instant abort.
- **Local Daemon NDJSON Streaming (`POST /api/agent/stream`)**: Streams trace events and tokens live from **Ollama** (including vision models `llama3.2-vision`, `qwen2.5vl`, `llava`) or any OpenAI-compatible server, with 25-second cached probes and parallel read-only tool execution.
- **Active Artifact Follow-Up Q&A**: Ask natural questions about any open transposed YouTube video, file, image, CSV, or code window (*"Summarize this video"*, *"Résume ce fichier"*).
- **Zero-Key Instant Live Utilities**: **Open-Meteo Weather & 3-day outlook**, **World Clock** (40+ cities), **Frankfurter Live FX & scientific unit conversions**, **Web Crypto** (`uuid`, `password`, `sha256`, `base64`), plus live bilingual Wikipedia & arXiv grounding.

### 4. 23 Native Local OS Tools, Playbooks, 24/7 Missions & MCP Server
- **Host & Dev**: `sys.telemetry` (non-blocking CPU% deltas + cached disk), `sys.processes`, `fs.list`, `fs.read`, `fs.write`, `fs.search`, `git.status`, `git.log`, `code.run` (Python 3 & Node.js sandbox), `shell.exec`, `math.eval`, `live.weather`.
- **Multimodal & Knowledge**: `media.transpose` (YouTube/arXiv/GitHub/web/local files), `web.search`, `notes.create`, `notes.list`, `memory.save`, `memory.search`, `memory.graph`, `workflow.list`, `workflow.run`, `mission.create`, `mission.list`.
- **MCP JSON-RPC 2.0 Bridge (`POST /api/mcp`)** for Claude Desktop, Cursor, and VS Code.

---

## Install Everywhere (macOS, Linux, Windows, Docker, Android & iPhone)

### macOS, Linux, or Android Termux (One-Line 24/7 Service)

```bash
curl -fsSL https://raw.githubusercontent.com/halifaabdourahmane93-wq/majoris-2/main/installers/install.sh | bash
```

### Windows 10 / 11 (PowerShell 24/7 Scheduled Task)

```powershell
irm https://raw.githubusercontent.com/halifaabdourahmane93-wq/majoris-2/main/installers/install.ps1 | iex
```

### Zero-Install Direct Run (Node.js 22+, Zero `npm install`)

```bash
git clone https://github.com/halifaabdourahmane93-wq/majoris-2.git
cd majoris-2
node cli.mjs start
# Open http://127.0.0.1:7777
```

Pair your **iPhone or Android smartphone** securely over local Wi-Fi:

```bash
MAJORIS_TOKEN="choose-a-strong-secret" node cli.mjs start --lan --port 7777
```

### Docker + Local Ollama Sidecar

```bash
cd installers
docker compose up -d
```

---

## Running Tests

```bash
node --test tests/majoris.test.mjs
```

---

## License

MIT — see [LICENSE](LICENSE).
