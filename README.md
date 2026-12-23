# D-CODING

Autonomous terminal coding partner powered exclusively by **Dernon Corporation**.

Zero external runtime dependencies. Connects directly to your private **Dernon Cloud** account over encrypted HTTPS with diff-verified edits, autonomous test verification, and persistent project memory (`DERNON.md`).

## Quick Start

```bash
npx github:CEODRIF/d-coding
```

Or install globally:

```bash
npm install -g github:CEODRIF/d-coding
d-coding
```

## Connect Your Account

1. Open [dernon.com/app](https://dernon.com/app) -> **Settings -> API Keys** and create a personal API key (`dn_live_...`).
2. Inside `d-coding`, run:
   ```
   /login
   ```

## Commands

| Command | Action |
| :--- | :--- |
| `/login` | Connect your Dernon API Key (`~/.dernon/config.json`) |
| `/model [lite\|core\|max]` | Switch model tier (Lite / Core / Max) |
| `/review` | Run AI security and code quality review on current `git diff` |
| `/init` | Generate a `DERNON.md` project memory file |
| `/resume` | Resume a recent coding session |
| `/diff` | Inspect current git status and diff |
| `/auto` | Toggle auto-approval for file edits |
| `/compact` | Compact conversation context |
| `/clear` | Start a new session |
