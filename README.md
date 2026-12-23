# D-CODING

Autonomous terminal coding partner by **Dernon Corporation** (`dernon.com/d-coding`).

## Native Install

### macOS, Linux, WSL
```bash
curl -fsSL https://dernon.com/install.sh | bash
```

### Windows PowerShell
```powershell
irm https://dernon.com/install.ps1 | iex
```

### Windows CMD
```cmd
curl -fsSL https://dernon.com/install.cmd -o install.cmd && install.cmd && del install.cmd
```

## Quick Start

```bash
d-coding
```

Inside D-CODING, run `/login` and paste your personal Dernon API key from **https://dernon.com/app → Settings → API Keys**.

## Slash Commands

- `/login` — Connect your Dernon API key
- `/model` — Switch between Dernon Lite, Core, and Max
- `/init` — Generate `DERNON.md` project memory
- `/review` — AI git diff & security review
- `/resume` — Resume a previous coding session
- `/help` — Show all commands
