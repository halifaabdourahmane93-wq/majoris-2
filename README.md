<div align="center">

# MAJORIS 2.0

### Autonomous Local-First Spatial Intelligence OS

**Volumetric Golden-Amber 3D Holographic Core · Permanent Streaming Markdown Dialogue · Real On-Device Qwen 2.5 WebGPU/WASM LLM · On-Device Human Neural Voice (Piper VITS EN/FR & Kokoro-82M) · User-Driven Video/YouTube/File X-Ray Transposition · Live Vision · 22 Local OS Tools · MCP JSON-RPC 2.0 Server · 24/7 Daemon**

[![Launch MAJORIS 2.0](https://img.shields.io/badge/LIVE_SPATIAL_PWA-Launch_Majoris_2.0-f5a623?style=for-the-badge&logo=googlechrome&logoColor=020306)](https://halifaabdourahmane93-wq.github.io/majoris-2/)
[![CI & Pages](https://github.com/halifaabdourahmane93-wq/majoris-2/actions/workflows/ci-pages.yml/badge.svg)](https://github.com/halifaabdourahmane93-wq/majoris-2/actions/workflows/ci-pages.yml)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0_npm_packages-72c8ff?style=for-the-badge)](package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-b5afa2?style=for-the-badge)](LICENSE)

</div>

---

## Live Interactive OS (Desktop, Android & iPhone)

- **Launch directly in any browser (installable PWA):** **[https://halifaabdourahmane93-wq.github.io/majoris-2/](https://halifaabdourahmane93-wq.github.io/majoris-2/)**
- **True 100% Local AI & Human Voice even without installing a backend:** click **⚡ Load Local AI** to run **Qwen 2.5 1.5B / Llama 3.2** directly on your GPU/CPU (WebGPU / WASM) and click **◉ Human Voice** to synthesize lifelike **Piper Neural (French & English)** or **Kokoro-82M** speech locally in your browser with zero API keys.
- **Upgrade seamlessly to full OS control:** start the zero-dependency Node.js 22+ daemon on macOS, Linux, Windows, Docker, or Android Termux to unlock all **22 local OS tools**, local **Ollama (text + vision)**, **24/7 autonomous playbooks & webhooks**, and the **MCP JSON-RPC 2.0 server**.

<p align="center">
  <img src="assets/preview-core.png" alt="MAJORIS 2.0 volumetric golden holographic neural core and permanent Markdown dialogue stream" width="100%">
</p>

### Permanent Streaming Written Dialogue · Local Code Sandbox · User-Driven Transposition

Every exchange renders live in structured **Markdown** beside the volumetric golden neural core (with per-message **Speak**, **Copy**, and **Export `.md`**). Drag **your own** YouTube link, local video (`.mp4`/`.webm`), audio, image, PDF, CSV, JSON, or source code onto the core — or open the **Transpose URL / YouTube** modal — to inspect its transparent **X-Ray data layer** and ask questions about it.

<p align="center">
  <img src="assets/preview-workspace.png" alt="MAJORIS 2.0 answering bilingual knowledge questions in Markdown while executing local Python code in a spatial X-Ray window" width="100%">
</p>

<details>
<summary><strong>Preview Smartphone PWA Mode (iPhone &amp; Android 390×844)</strong></summary>
<p align="center">
  <img src="assets/preview-mobile.png" alt="MAJORIS 2.0 mobile spatial interface with golden 3D core and live Markdown dialogue" width="320">
</p>
</details>

---

## Core Engineering Pillars

### 1. Real On-Device Local Neural Brain (Zero Server, Zero API Key)
- **WebGPU Acceleration (`@mlc-ai/web-llm`)**: Runs **`Qwen2.5-1.5B-Instruct`** (fluent English & French), **`Llama-3.2-1B-Instruct`**, or **`Qwen2.5-0.5B-Instruct`** directly on your GPU with live token-by-token streaming and permanent local caching.
- **Universal CPU/WASM Fallback (`@huggingface/transformers` v3)**: Automatically falls back to ONNX WASM on devices without WebGPU.
- **Instant Live Knowledge Grounding**: Even before downloading model weights or connecting Ollama, open questions in English and French are automatically answered with live Wikipedia EN/FR + DuckDuckGo + arXiv citations and grounded TF-IDF Q&A over your transposed files.
- **Full Local Ollama & BYOK Support**: Auto-detects local Ollama (`http://127.0.0.1:11434`, including vision models `llama3.2-vision`, `qwen2.5vl`, `llava`) and any OpenAI-compatible server (LM Studio, vLLM, LocalAI).

### 2. Real Human Neural Voice Studio (Non-Synthetic EN & FR)
- **On-Device Browser Piper VITS Neural WASM (`@diffusionstudio/vits-web`)**: Genuine human **French (`fr_FR-siwis-medium`)** and **English (`en_GB-alan-medium`)** neural speech running locally inside your browser on desktop, Android, and iPhone — zero API keys, cached offline after first load.
- **On-Device Kokoro-82M Neural ONNX (`kokoro-js`)**: Lifelike open-weights studio English narration directly in the browser.
- **Local Daemon & Studio Cloud Support**: Auto-probes local Kokoro/Piper HTTP TTS (`:8880`) and supports **ElevenLabs Multilingual v2** and **OpenAI HD (`tts-1-hd`)**.
- Live Web Audio FFT analysis synchronizes the volumetric golden core's acoustic aura directly to the real spoken waveform.

### 3. 22 Native Local OS Tools, Live Vision, Playbooks & MCP Server
- **Host & Dev Operations**: `sys.telemetry`, `sys.processes`, `fs.list`, `fs.read`, `fs.write`, `fs.search` (recursive grep), `git.status`, `git.log`, `code.run` (local **Python 3** & **Node.js** sandbox), `shell.exec`, `math.eval`.
- **100% User-Driven Multimodal Transposition**: `media.transpose` for your own YouTube videos, local video/audio files, images (palette & luminance X-Ray), arXiv papers, GitHub repos, webpages, CSV numerical profiling, JSON schemas, and code symbol outlines.
- **Live Screen & Camera Vision**: Capture your screen (`getDisplayMedia`) or phone/webcam (`getUserMedia`) into a spatial X-Ray frame and query local vision models about what is shown.
- **Knowledge Vault, 24/7 Missions & MCP JSON-RPC 2.0**: Local Markdown vault (`~/.majoris/notes/`), persistent TF-IDF Memory Graph, 4 multi-step autonomous playbooks, 24/7 recurring background missions with outbound **Webhooks**, and a full **MCP JSON-RPC 2.0 endpoint (`POST /api/mcp`)** for Claude Desktop, Cursor, and VS Code.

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
