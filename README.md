# D-CODING v2.0.0

Autonomous terminal software engineering partner built by **Dernon Corporation**.

## Native Install

**macOS, Linux, WSL:**
```bash
curl -fsSL https://dernon.com/install.sh | bash
```

**Windows PowerShell:**
```powershell
irm https://dernon.com/install.ps1 | iex
```

**Windows CMD:**
```cmd
curl -fsSL https://dernon.com/install.cmd -o install.cmd && install.cmd && del install.cmd
```

## Quick Start

```bash
d-coding login   # 1-click browser sign-in with your dernon.com account
d-coding         # launch inside any project directory
```

## What's New in v2.0.0

- **Instant Checkpoints & `/undo`:** Every edit turn snapshots touched files automatically (even without git). Run `/undo` to revert cleanly.
- **Auto-Verify Loop (`/verify`, `/check`):** Automatically checks JS (`node --check`), JSON, Python (`py_compile`), CSS, and HTML/RTL integrity after every edit — and feeds errors back so D-CODING self-heals immediately.
- **Plan Mode (`/plan`, `/execute`):** Read-only exploration and structured planning before touching a single line of code, paired with line-numbered colored diffs.
- **1-Click Browser Login (`d-coding login` / `/login`):** Authorize your terminal in one click at `https://dernon.com/cli-auth` — no manual API key copy-paste needed.
- **Cloud Project Brain Sync (`/project`):** Bind any Project Brain saved in your `dernon.com` account directly to your terminal workspace.
- **Voice-to-Code (`/voice`):** Speak coding instructions in Arabic, Moroccan Darija, French, or English (or pass an audio file) via Dernon Cloud transcription.
- **Parallel Sub-Agents (`/parallel` & `spawn_subagents`):** Inspect multiple parts of large repositories concurrently.
- **Custom Slash Commands & MCP (`.dernon/commands/*.md`, `.dernon/mcp.json`):** Extend D-CODING with reusable team prompts and stdio MCP servers.
- **Usage Progress Bars (`/usage`):** View 5-hour session and weekly usage bars directly in your terminal.

Website: https://dernon.com/d-coding
Contact: contact@dernon.com
