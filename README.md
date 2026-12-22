<div align="center">

# MAJORIS 2.0

### Autonomous Local-First Spatial Intelligence OS

**Obsidian & Platinum 3D Volumetric Spatial Canvas · Natural Neural Voice Studio (EN/FR) · 22 Local OS Tools · Gesture-Driven YouTube, arXiv, GitHub & File X-Ray Transposition · Live Screen & Camera Vision · Glass-Box Observability · MCP JSON-RPC 2.0 Server · 24/7 Autonomous Daemon**

[![Launch MAJORIS 2.0](https://img.shields.io/badge/LIVE_SPATIAL_PWA-Launch_Majoris_2.0-eef2f7?style=for-the-badge&logo=googlechrome&logoColor=040609)](https://halifaabdourahmane93-wq.github.io/majoris-2/)
[![CI & Pages](https://github.com/halifaabdourahmane93-wq/majoris-2/actions/workflows/ci-pages.yml/badge.svg)](https://github.com/halifaabdourahmane93-wq/majoris-2/actions/workflows/ci-pages.yml)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0_npm_packages-7cc4ff?style=for-the-badge)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-9ba7b8?style=for-the-badge)](LICENSE)

</div>

---

## Live Experience

- **Open MAJORIS 2.0 directly (Desktop, Android, iPhone PWA):** **[https://halifaabdourahmane93-wq.github.io/majoris-2/](https://halifaabdourahmane93-wq.github.io/majoris-2/)**
- Runs standalone and offline out of the box, and upgrades transparently into a **full 22-tool local operating system daemon** with **Ollama (text + vision)**, **local neural TTS (Kokoro-82M / Piper)**, **24/7 background playbooks & webhooks**, and an **MCP JSON-RPC 2.0 endpoint** the instant you start the daemon on your computer or pair your smartphone over LAN.

<p align="center">
  <img src="assets/preview-core.png" alt="MAJORIS 2.0 obsidian and platinum 3D spatial intelligence interface" width="100%">
</p>

### Spatial X-Ray Transposition · Multi-Step Playbooks · Live Glass-Box Trace

Drag any **YouTube video**, **arXiv research paper**, **GitHub repository**, **webpage**, **live screen/camera capture**, or **local file** (images, CSVs with numerical profiling, JSON schemas, source code with symbol extraction, documents) directly onto the central 3D volumetric core to inspect its transparent **X-Ray data layer**, execute **Python / Node.js code locally**, and trace every millisecond of intent parsing, semantic memory recall, and tool execution inside the live **Glass-Box Trace**.

<p align="center">
  <img src="assets/preview-workspace.png" alt="MAJORIS 2.0 transposing a YouTube lecture and arXiv paper alongside live Glass-Box execution telemetry" width="100%">
</p>

<details>
<summary><strong>Preview Smartphone PWA Mode (iPhone &amp; Android 390×844)</strong></summary>
<p align="center">
  <img src="assets/preview-mobile.png" alt="MAJORIS 2.0 mobile PWA interface on iPhone and Android" width="320">
</p>
</details>

---

## Core Engineering Capabilities

### 1. Natural Neural Voice Studio (Non-Synthetic EN / FR)
- **Three-tier studio voice pipeline** ([`daemon/tts.mjs`](daemon/tts.mjs) + [`web/js/voice.js`](web/js/voice.js)):
  1. **Local Neural TTS Server**: Auto-detects **Kokoro-82M FastAPI / Piper / OpenedAI-Speech** on `http://127.0.0.1:8880/v1/audio/speech` for studio-natural, 100% local voice synthesis.
  2. **Studio Cloud Neural BYOK**: Native streaming for **ElevenLabs Multilingual v2** (`eleven_multilingual_v2`) and **OpenAI HD TTS** (`tts-1-hd` — `onyx`, `nova`, `sage`, `alloy`).
  3. **Intelligent OS Neural Voice Ranking + Prosody Engine**: Automatically scores available OS voices to select high-definition natural voices (Edge Online Natural, Apple Enhanced/Siri, Google Neural) while rejecting legacy robotic voices, strips URLs/Markdown before speaking, chunks replies into natural spoken sentences, and drives the 3D core's harmonic acoustic ribbons directly from the live speech audio spectrum.
- Bilingual **English & French** recognition with optional continuous `"Hey Majoris..."` wake-word listening.

### 2. 22 Native Local OS & Autonomous Research Tools
- **System & Process Intelligence**: `sys.telemetry` (CPU, load, RAM, disk capacity, uptime, LAN IPv4), `sys.processes` (live top CPU/RAM host processes).
- **Codebase & Developer Operations**: `fs.list`, `fs.read`, `fs.write`, `fs.search` (recursive regex/keyword workspace grep), `git.status`, `git.log`, `code.run` (isolated local **Python 3** & **Node.js** execution with stdout/stderr/timing capture), `shell.exec`.
- **Zero-Key Multi-Source Research & Transposition**: `web.search` (parallel **Wikipedia + DuckDuckGo + arXiv** synthesis), `media.transpose` (YouTube chapters/transcripts, arXiv abstracts/authors, GitHub repo telemetry, web pages, CSV numerical stats, JSON schemas, image palettes, code symbols).
- **Knowledge Vault & Semantic Graph**: `notes.create`, `notes.list` (local Markdown vault under `~/.majoris/notes/`), `memory.save`, `memory.search`, `memory.graph` (TF-IDF bilingual retrieval + interactive Knowledge Graph visualization).
- **Autonomous Automation**: `workflow.list`, `workflow.run` (4 built-in multi-step playbooks: `system-health-audit`, `workspace-code-review`, `deep-research-brief`, `daily-executive-brief`), `mission.create`, `mission.list` (persistent 24/7 recurring scheduler with optional **outbound Webhook URL** alerts for Slack, Discord, or n8n).

### 3. Live Screen & Camera Vision + Specialist Personas + Command Palette (`⌘K`)
- **Live Vision Capture**: Capture your desktop display (`getDisplayMedia`) or smartphone/webcam (`getUserMedia`) directly into a spatial X-Ray window and pass frames straight to local **Ollama vision models** (`llama3.2-vision`, `qwen2.5vl`, `llava`) or OpenAI Vision.
- **4 Specialist Cognitive Personas**: Switch seamlessly between **Core**, **Architect**, **Researcher**, and **Sentinel** modes.
- **Command Palette (`⌘K` / `Ctrl+K`) & Session Export**: Fuzzy-launch any tool, playbook, vision capture, or voice profile in milliseconds, and export complete session dossiers to **Markdown (`.md`)** or **JSON**.

### 4. Model Context Protocol (MCP) JSON-RPC 2.0 Server
- Exposes all 22 local MAJORIS tools via `POST http://127.0.0.1:7777/api/mcp` (`initialize`, `tools/list`, `tools/call`) so external AI IDEs and agents (Claude Desktop, Cursor, VS Code) can invoke your local MAJORIS daemon directly while every call streams live into your Glass-Box Trace.

---

## Architecture

```mermaid
flowchart LR
  subgraph HUD["Spatial Obsidian HUD & Cross-Platform PWA (Desktop · Android · iPhone)"]
    Core["3D Volumetric Platinum Core\n(160-vertex Geodesic + Harmonic Acoustic Ribbons)"]
    Voice["Natural Neural Voice Studio\n(Kokoro/Piper · OpenAI HD · ElevenLabs · OS Natural)"]
    Spatial["Spatial Gesture Stage\n(YouTube · arXiv · GitHub · Code · Live Vision X-Ray)"]
    Chrome["Command Palette (Cmd+K) · Specialist Personas\nGlass-Box · Playbooks · Memory Graph · Session Export"]
  end

  subgraph Daemon["Zero-Dependency Local OS Daemon (Node.js 22+ · Port 7777)"]
    API["HTTP + Live SSE + Neural TTS + MCP JSON-RPC 2.0"]
    Agent["Multi-Step Autonomous ReAct Engine"]
    Tools["22 Local OS & Research Tools\n(Telemetry · Processes · Git · Python/JS · arXiv · Notes · Playbooks)"]
    Mem["Persistent TF-IDF Memory & Knowledge Graph"]
    Sched["24/7 Mission Scheduler + Outbound Webhooks"]
    LLM["Universal Router\n(Ollama Text & Vision · LM Studio / BYOK · Embedded Core)"]
  end

  HUD <-->|"REST + Live SSE + Audio Stream\n(Localhost or Bearer-Auth LAN)"| API
  API --> Agent
  Agent --> Tools
  Agent --> Mem
  Agent --> LLM
  Sched --> Agent
```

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

Expose securely to your **iPhone or Android phone on your Wi-Fi / LAN**:

```bash
MAJORIS_TOKEN="choose-a-strong-secret" node cli.mjs start --lan --port 7777
```

### Docker + Local Ollama Sidecar

```bash
cd installers
docker compose up -d
```

### iPhone (iOS) & Android Smartphone App

1. Open **[https://halifaabdourahmane93-wq.github.io/majoris-2/](https://halifaabdourahmane93-wq.github.io/majoris-2/)** on your phone.
2. **iPhone (Safari):** tap **Share → Add to Home Screen**.
3. **Android (Chrome):** tap **Install** directly in the top bar.
4. *(Optional Desktop Bridge)* Open **Link** in the navigation bar and enter your computer's LAN address (`http://192.168.x.x:7777`) and `MAJORIS_TOKEN` to control your desktop 24/7 by voice.

---

## CLI & API Quick Reference

```bash
node cli.mjs doctor                                                 # Inspect runtime, Ollama, neural TTS & workflows
node cli.mjs start --port 7777 --lan                                # Start 24/7 HTTP + SSE + MCP daemon
node cli.mjs ask "git status and search workspace for TODO"         # Multi-step Glass-Box ReAct execution
node cli.mjs research "Mechanistic Interpretability"                # Multi-source Wikipedia + DuckDuckGo + arXiv
node cli.mjs workflow system-health-audit                           # Execute autonomous playbook
node cli.mjs transpose https://arxiv.org/abs/1706.03762             # Extract arXiv paper X-Ray JSON
```

| Endpoint | Purpose |
| :--- | :--- |
| `GET /api/status` | Live host telemetry, active LLM, voice engine status, 22 tool names, MCP status |
| `GET /api/events` | Real-time SSE Glass-Box stream (`intent`, `memory`, `plan`, `tool.call`, `tool.result`, `response`) |
| `POST /api/agent` | Execute bilingual multi-step commands with optional `persona` and `imageDataUrl` |
| `POST /api/vision` | Analyze captured live screen or camera frame via local Ollama Vision / multimodal LLM |
| `POST /api/tts` | Stream natural neural speech audio (Kokoro-82M / Piper / OpenAI HD / ElevenLabs) |
| `GET / POST /api/workflows` | List and trigger multi-step autonomous playbooks |
| `POST /api/transpose` | Transpose YouTube, arXiv, GitHub, webpages, or raw files into structured X-Ray data |
| `GET /api/memory/graph` | Semantic memory nodes and concept co-occurrence edges |
| `GET / POST / DELETE /api/missions` | Manage 24/7 recurring background missions & outbound webhooks |
| `POST /api/mcp` | JSON-RPC 2.0 Model Context Protocol bridge (`initialize`, `tools/list`, `tools/call`) |

---

## Running Tests

```bash
node --test tests/majoris.test.mjs
```

All automated tests cover persistent bilingual TF-IDF memory, YouTube & arXiv extraction, natural speech text cleaning, 24/7 `MissionScheduler`, live HTTP + SSE execution, Python/JS code sandbox, multi-step workflows, Markdown vault notes, Knowledge Graph, Neural TTS probe, and MCP JSON-RPC 2.0 calls — with **zero external dependencies**.

---

## License

MIT — see [LICENSE](LICENSE).
