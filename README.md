# Dernon Code

Autonomous terminal coding partner by **Dernon Corporation**.

Works with **Dernon Cloud** (`https://dernon.com`) or **100% offline local models** (Zero-Trace Local Mode via Ollama / llama.cpp / LM Studio). Zero external runtime dependencies.

## Quick Start

```bash
npx github:CEODRIF/dernon-code
```

Or install globally:

```bash
npm install -g github:CEODRIF/dernon-code
dernon
```

## Connect Your Account

1. Open [dernon.com/app](https://dernon.com/app) -> **Settings -> API Keys** and generate a key (`dn_live_...`).
2. Inside `dernon`, run:
   ```
   /login
   ```
3. Or switch to **100% Offline Local Mode**:
   ```
   /local http://127.0.0.1:11434/v1 dernon
   ```

## Commands

| Command | Action |
| :--- | :--- |
| `/login` | Save your Dernon API Key (`~/.dernon/config.json`) |
| `/local [url] [model]` | Switch to offline zero-trace local inference |
| `/cloud [url]` | Switch back to Dernon Cloud |
| `/model [lite\|core\|max]` | Switch model tier |
| `/review` | Run AI security and code quality review on current `git diff` |
| `/init` | Generate a `DERNON.md` project memory file |
| `/resume` | Resume a recent coding session |
| `/diff` | Inspect current git status and diff |
| `/auto` | Toggle auto-approval for file edits |
| `/clear` | Start a new session |

## Project Memory (`DERNON.md`)

Place a `DERNON.md` file in your repository root (or run `/init`) to give Dernon Code persistent project context, architecture rules, and test commands automatically on every run.
