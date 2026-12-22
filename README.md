<div align="center">

# MAJORIS 2.0

### Autonomous J.A.R.V.I.S. Local-First AI OS

**Full-Screen Multicolor 3D Holographic Arc-Core · Near-Total Glass-Box Transparency · Bilingual Voice (EN/FR) · Spatial Gesture YouTube & File X-Ray Transposition · 24/7 Local OS Daemon · Installable on macOS, Linux, Windows, Docker, Android & iPhone**

[![Live PWA](https://img.shields.io/badge/LIVE_HOLOGRAPHIC_HUD-Launch_Majoris_2.0-00f0ff?style=for-the-badge&logo=googlechrome&logoColor=020409)](https://halifaabdourahmane93-wq.github.io/majoris-2/)
[![CI & Pages](https://github.com/halifaabdourahmane93-wq/majoris-2/actions/workflows/ci-pages.yml/badge.svg)](https://github.com/halifaabdourahmane93-wq/majoris-2/actions/workflows/ci-pages.yml)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0_npm_packages-00ffaa?style=for-the-badge)](#architecture)
[![License: MIT](https://img.shields.io/badge/License-MIT-ffb800?style=for-the-badge)](LICENSE)

</div>

---

## Live Interactive Experience

- **Launch Majoris 2.0 right now (Desktop, Android, iPhone PWA):** **[https://halifaabdourahmane93-wq.github.io/majoris-2/](https://halifaabdourahmane93-wq.github.io/majoris-2/)**
- **Works immediately offline in any browser**, and upgrades seamlessly into a **full local OS autonomous daemon** (filesystem, shell, live host telemetry, persistent TF-IDF memory, 24/7 background missions, and local Ollama / LM Studio / OpenAI-compatible models) the moment you start the zero-dependency daemon on your machine or pair your smartphone over LAN.

<p align="center">
  <img src="assets/preview-jarvis.png" alt="MAJORIS 2.0 pitch-black and multicolor 3D holographic J.A.R.V.I.S. Arc-Core HUD" width="100%">
</p>

### Spatial Gesture Transposition + Transparent X-Ray Data + Live Glass-Box Trace

Drag any **YouTube URL**, **GitHub repository**, **webpage**, or **local file** (images, CSVs, JSON schemas, source code, documents) directly onto the glowing **3D Arc-Core** — or grab any floating holographic window with your finger or mouse and drop it into the reactor — to lock its **transparent X-Ray data layer** (chapters, transcripts, keywords, color palettes, KPIs, code symbols) into semantic memory and interrogate it by voice or text while watching every millisecond of the agent's live Glass-Box reasoning trace.

<p align="center">
  <img src="assets/preview-transpose.png" alt="MAJORIS 2.0 live YouTube and GitHub holographic X-Ray transposition alongside real-time Glass-Box Neural Trace" width="100%">
</p>

<details>
<summary><strong>Preview Smartphone PWA Mode (iPhone &amp; Android 390×844)</strong></summary>
<p align="center">
  <img src="assets/preview-mobile.png" alt="MAJORIS 2.0 mobile iPhone and Android PWA holographic HUD" width="320">
</p>
</details>

---

## Why MAJORIS 2.0 Surpasses Standard Local AI Wrappers

| Capability | Typical Local Chat UIs | MAJORIS 2.0 |
| :--- | :--- | :--- |
| **Interface Paradigm** | Static 2-column chat sidebar | **Full-screen 60fps 3D multicolor J.A.R.V.I.S. Arc-Core** + floating draggable spatial holographic windows |
| **Transparency** | Black-box spinner until final text | **Near-total Glass-Box SSE stream**: live bilingual intent detection, TF-IDF memory hits, planned tool graph, per-tool execution latency, and 24/7 mission ticks |
| **Voice & Wake-Word** | Text-only or external cloud plugin | **Native EN/FR Speech Recognition**, hands-free `"Majoris"` wake-word loop, live mic FFT spectrum halo around the Arc-Core, bilingual Speech Synthesis, and procedural Web Audio SFX |
| **Multimodal Transposition** | Upload a file into a flat prompt box | **Drag-to-Core spatial gesture** for YouTube videos, GitHub repos, web pages, images (canvas luminance + color palette), CSV tables, JSON schemas, and source code with toggleable **X-Ray data overlay** |
| **24/7 Autonomous Agency** | Stops when you close the tab | **Persistent local OS daemon + recurring Mission Scheduler** (`launchd` / `systemd` / Windows Task Scheduler / Termux / Docker) that executes autonomous tasks round-the-clock |
| **Universal Model Routing** | Locked to one API or heavy Python stack | **Zero-dependency Node.js 22+ runtime** with automatic local **Ollama** detection, **LM Studio / vLLM / OpenAI-compatible** endpoint support, optional BYOK, and an embedded offline bilingual engine |
| **Cross-Device Install** | Desktop-only | **macOS, Linux, Windows 10/11, Docker + Ollama, Android (Termux + PWA), and iPhone/iOS (PWA + LAN pairing)** |

---

## Architecture

MAJORIS 2.0 splits cleanly into two zero-dependency layers that run standalone OR bridged over HTTP + Server-Sent Events (SSE):

```mermaid
flowchart LR
  subgraph HUD["Spatial J.A.R.V.I.S. Holographic HUD & PWA (Desktop · Android · iPhone)"]
    Core["3D Multicolor Arc-Core\n(60fps Geodesic Sphere + 6 Gyro Rings + 96-bin FFT)"]
    Voice["Bilingual EN/FR Voice Engine\n(Web Speech API + Wake-Word + Web Audio SFX)"]
    Spatial["Spatial Gesture Stage\n(Draggable X-Ray YouTube / GitHub / File Windows)"]
    Drawers["Translucent Glass-Box, 24/7 Missions,\nMemory Graph & Install Drawers"]
    Offline["Browser-Native ReAct Fallback\n(Full Offline Parity on GitHub Pages)"]
  end

  subgraph Daemon["Zero-Dependency Local OS Daemon (Node.js 22+ · Port 7777)"]
    API["HTTP + Live SSE Event Bus\n(/api/agent · /api/transpose · /api/missions · /api/events)"]
    Agent["Glass-Box ReAct Planner\n(Intent -> Memory -> Plan -> Tool -> Synthesize)"]
    Mem["Persistent TF-IDF Bilingual Memory\n(~/.majoris/memory.json)"]
    Sched["24/7 Recurring Mission Scheduler\n(~/.majoris/missions.json)"]
    Tools["Local OS Tool Suite\n(sys.telemetry · fs.* · shell.exec · media.transpose · math.eval)"]
    LLM["Universal Intelligence Router\n(Local Ollama · LM Studio / OpenAI-Compatible · Built-in Core)"]
  end

  HUD <-->|"REST + Live SSE Stream\n(Localhost or Bearer-Auth LAN)"| API
  API --> Agent
  Agent --> Mem
  Agent --> Tools
  Agent --> LLM
  Sched --> Agent
```

---

## Install Everywhere (Desktop, Server, Android & iPhone)

### 1. macOS, Linux, or Android Termux (One-Line 24/7 Installer)

Installs MAJORIS 2.0 cleanly and configures automatic background execution (`launchd` on macOS, `systemd --user` on Linux, or wake-locked Termux service on Android):

```bash
curl -fsSL https://raw.githubusercontent.com/halifaabdourahmane93-wq/majoris-2/main/installers/install.sh | bash
```

### 2. Windows 10 / 11 (PowerShell 24/7 Service)

Installs MAJORIS 2.0 and registers a persistent Scheduled Task so your local daemon stays alive across reboots:

```powershell
irm https://raw.githubusercontent.com/halifaabdourahmane93-wq/majoris-2/main/installers/install.ps1 | iex
```

### 3. Zero-Install Direct Run (Node.js 22+, Zero `npm install` Needed)

```bash
git clone https://github.com/halifaabdourahmane93-wq/majoris-2.git
cd majoris-2
node cli.mjs start
# Open http://127.0.0.1:7777
```

To expose the local daemon securely to your **iPhone or Android phone on your Wi-Fi/LAN**:

```bash
MAJORIS_TOKEN="choose-a-strong-secret" node cli.mjs start --lan --port 7777
```

### 4. Docker + Local Ollama Sidecar (24/7 Stack)

```bash
cd installers
docker compose up -d
# Launches MAJORIS 2.0 on :7777 pre-wired to a local Ollama container on :11434
```

### 5. iPhone (iOS) & Android Smartphone Installation

1. Open **[https://halifaabdourahmane93-wq.github.io/majoris-2/](https://halifaabdourahmane93-wq.github.io/majoris-2/)** on your phone.
2. **iPhone (Safari):** tap **Share → Add to Home Screen** to install MAJORIS 2.0 as a full-screen standalone holographic app.
3. **Android (Chrome):** tap **Install App** directly inside the top HUD bar (or Chrome menu → **Install app**).
4. *(Optional Desktop Bridge)* Open **Install & Link** in the HUD, enter your computer's LAN address (`http://192.168.x.x:7777`) and `MAJORIS_TOKEN` — your phone now controls your desktop OS, local files, local Ollama models, and 24/7 missions by voice in English or French.

---

## Voice, Gesture & CLI Usage

### Bilingual Voice & Text Commands (English & Français)

Switch between **AUTO**, **EN**, and **FR** in the top HUD bar, tap the prismatic microphone orb, or enable **Wake** for continuous `"Hey Majoris..."` listening:

- **YouTube & Web X-Ray Transposition:** Paste or drag any YouTube URL, GitHub URL, or webpage onto the Arc-Core — or say *"Transpose https://www.youtube.com/watch?v=zjkBMFhNj_g"* — then ask *"Explain the key ideas from this video"* / *"Résume cette vidéo"*.
- **Local Files & Vision X-Ray:** Drop any PNG/JPEG (extracts dimensions, luminance & hex palette), CSV (row/column profiling), JSON (schema tree), source code (AST-style symbol extraction), or Markdown/text file directly onto the Arc-Core.
- **Persistent Semantic Memory:** *"Remember that the product demo is Friday at 10 AM"* / *"Rappelle-toi : lancement Majoris 2.0 demain"*.
- **Host OS Telemetry & Shell:** *"Inspect live system telemetry"*, *"List files in ./daemon"*, *"Run `uname -a`"*, *"calc (12 * 12) + sqrt(16)"*.
- **24/7 Autonomous Missions:** *"Schedule a 24/7 mission every 60 seconds to monitor system telemetry"* / *"Crée une mission 24/7 toutes les 60 secondes pour surveiller le système"*.

### Command-Line Interface (`cli.mjs`)

```bash
node cli.mjs doctor                                            # Inspect Node runtime, Ollama availability, and memory path
node cli.mjs start --port 7777 --lan                           # Launch 24/7 HTTP + SSE daemon & HUD
node cli.mjs ask "Inspect live system telemetry"               # One-shot Glass-Box ReAct execution in terminal
node cli.mjs transpose https://www.youtube.com/watch?v=zjkBMFhNj_g  # Extract transparent X-Ray metadata JSON
```

---

## Local OS Daemon REST & SSE API

All endpoints accept optional `Authorization: Bearer <MAJORIS_TOKEN>` when `MAJORIS_TOKEN` is set:

| Method & Path | Description |
| :--- | :--- |
| `GET /api/status` | Live host telemetry (CPU, load, RAM, uptime, LAN IPs), active LLM backend, memory count, and scheduler state |
| `GET /api/events` | Real-time **Server-Sent Events** stream emitting every Glass-Box phase (`intent`, `memory`, `plan`, `tool.call`, `tool.result`, `response`) and 24/7 mission lifecycle event |
| `POST /api/agent` | Execute a bilingual command (`{ prompt, lang, llmConfig }`) through the full Glass-Box ReAct loop |
| `POST /api/transpose` | Transpose a YouTube URL, GitHub repo, web page, or raw text payload into structured X-Ray data and index it in memory |
| `GET / POST / DELETE /api/memory` | Inspect, search (`?q=...`), add, or remove nodes in the local TF-IDF semantic memory graph |
| `GET / POST / PATCH / DELETE /api/missions` | Create, trigger, pause/resume, or delete 24/7 recurring autonomous missions |

---

## Project Layout

```text
majoris-2/
├── cli.mjs                         # Zero-dep CLI (start, ask, transpose, doctor)
├── index.html                      # Spatial J.A.R.V.I.S. holographic HUD & installable PWA shell
├── manifest.webmanifest            # Cross-platform PWA manifest (Desktop, Android, iOS)
├── sw.js                           # Offline-first service worker
├── daemon/
│   ├── agent.mjs                   # Glass-Box ReAct autonomous planner & bilingual orchestrator
│   ├── llm.mjs                     # Universal router: Ollama, LM Studio/OpenAI-compatible & built-in core
│   ├── memory.mjs                  # Persistent local TF-IDF bilingual EN/FR semantic memory graph
│   ├── scheduler.mjs               # 24/7 persistent recurring autonomous mission daemon
│   ├── server.mjs                  # Zero-dep HTTP + live SSE server + static PWA host
│   └── tools.mjs                   # Local OS tools (telemetry, FS, shell, YouTube/GitHub/web X-Ray, math)
├── web/
│   ├── css/jarvis.css              # Pitch-black + multicolor prismatic spatial HUD stylesheet
│   ├── icons/icon.svg              # Vector Arc-Core app icon
│   └── js/
│       ├── arcCore.js              # 60fps 3D geodesic sphere, 6 gyroscopic plasma rings & 96-bin FFT halo
│       ├── localBrain.js           # Offline browser-native ReAct engine for GitHub Pages / mobile parity
│       ├── main.js                 # Master HUD controller, SSE bridge, drawers & PWA install lifecycle
│       ├── spatialHud.js           # Draggable/zoomable Iron Man windows + drag-onto-Arc-Core gesture
│       ├── transposer.js           # Universal YouTube, GitHub, image, CSV, JSON, code & document X-Ray
│       └── voice.js                # Bilingual EN/FR Speech Recognition, wake-word, TTS & Web Audio SFX
├── installers/
│   ├── install.sh                  # macOS launchd / Linux systemd / Android Termux 24/7 installer
│   ├── install.ps1                 # Windows 10/11 PowerShell Scheduled Task 24/7 installer
│   ├── Dockerfile                  # Production container image for MAJORIS 2.0
│   └── docker-compose.yml          # One-command MAJORIS 2.0 + local Ollama sidecar stack
├── tests/
│   └── majoris.test.mjs            # End-to-end Node test suite (memory, language/YT, scheduler, HTTP+SSE)
└── .github/workflows/ci-pages.yml  # Automated CI test run + live GitHub Pages deployment
```

---

## Running Tests

```bash
node --test tests/majoris.test.mjs
```

All 4 test suites (persistent bilingual TF-IDF memory, language & YouTube extraction, 24/7 `MissionScheduler`, and live HTTP + SSE daemon end-to-end execution) run with **zero external dependencies** on Node.js 22+.

---

## License

MIT — see [LICENSE](LICENSE).
