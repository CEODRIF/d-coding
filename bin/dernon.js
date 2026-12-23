#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { execSync } from "node:child_process";
import {
  VERSION,
  MODEL_TIERS,
  DEFAULT_CLOUD_URL,
  DEFAULT_LOCAL_URL,
  loadConfig,
  saveConfig,
  loadProjectMemory,
  createSessionId,
  saveSession,
  listRecentSessions,
  loadSessionById,
  formatRelativeTime,
} from "../src/config.js";
import { C, renderWelcomeBox } from "../src/ui.js";
import { runAgentTurn } from "../src/agent.js";

function parseArgs(argv) {
  const out = { prompt: "", version: false, help: false, local: false, model: "", url: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-v" || a === "--version") out.version = true;
    else if (a === "-h" || a === "--help") out.help = true;
    else if (a === "--local") out.local = true;
    else if ((a === "-p" || a === "--prompt") && argv[i + 1]) out.prompt = argv[++i];
    else if ((a === "-m" || a === "--model") && argv[i + 1]) out.model = argv[++i];
    else if (a === "--url" && argv[i + 1]) out.url = argv[++i];
  }
  return out;
}

function printHelp() {
  console.log(`
${C.bold}${C.brandBright}Dernon Code v${VERSION}${C.reset} ${C.muted}— Autonomous terminal coding partner by Dernon Corporation${C.reset}

${C.bold}Slash commands:${C.reset}
  ${C.brand}/login${C.reset}                 Connect your Dernon API Key from dernon.com
  ${C.brand}/local [url] [model]${C.reset}   Switch to 100% offline local mode (Ollama / llama.cpp)
  ${C.brand}/cloud [url]${C.reset}           Switch back to Dernon Cloud (https://dernon.com/api/v1)
  ${C.brand}/model [lite|core|max]${C.reset} Change model strength
  ${C.brand}/resume${C.reset}                List and resume a previous coding session
  ${C.brand}/review${C.reset}                Run AI security & code review on current git diff
  ${C.brand}/diff${C.reset}                  Show current git diff summary
  ${C.brand}/init${C.reset}                  Generate DERNON.md project memory for this repo
  ${C.brand}/auto${C.reset}                  Toggle auto-approval for file edits
  ${C.brand}/compact${C.reset}               Trim conversation history to save context
  ${C.brand}/clear${C.reset}                 Start a fresh conversation
  ${C.brand}/help${C.reset}                  Show this help menu
  ${C.brand}/exit${C.reset}                  Save session and exit
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.version) {
    console.log(`dernon-code v${VERSION}`);
    process.exit(0);
  }
  if (args.help) {
    printHelp();
    process.exit(0);
  }

  const cwd = process.cwd();
  const cfg = loadConfig();
  if (args.local) cfg.mode = "local";
  if (args.url) {
    if (cfg.mode === "local") cfg.localUrl = args.url;
    else cfg.apiUrl = args.url;
  }
  if (args.model) {
    if (MODEL_TIERS[args.model]) cfg.tier = args.model;
    else cfg.localModel = args.model;
  }

  const state = {
    cfg,
    cwd,
    session: { id: createSessionId(), cwd, title: "", messages: [] },
  };

  // One-shot non-interactive mode: `dernon -p "explain this project"`
  if (args.prompt) {
    await runAgentTurn(args.prompt, state, {
      askConfirm: async () => "n", // non-interactive mode never mutates files without explicit flag
    });
    saveSession(state.session);
    process.exit(0);
  }

  const mem = loadProjectMemory(cwd);
  const recent = listRecentSessions(5);
  console.log(
    renderWelcomeBox({
      cfg,
      cwd,
      recentSessions: recent,
      memoryFile: mem?.file || null,
    })
  );

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
    historySize: 200,
  });

  const ask = (q) => new Promise((resolve) => rl.question(q, resolve));
  const askConfirm = async (q) => {
    const ans = (await ask(`${C.amber}${q}${C.reset}`)).trim().toLowerCase();
    return ans[0] || "n";
  };

  async function handleSlash(raw) {
    const parts = raw.trim().split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const rest = parts.slice(1);

    if (cmd === "/help") {
      printHelp();
      return true;
    }

    if (cmd === "/exit" || cmd === "/quit") {
      saveSession(state.session);
      console.log(`${C.muted}Session saved. Goodbye.${C.reset}`);
      rl.close();
      process.exit(0);
    }

    if (cmd === "/clear") {
      saveSession(state.session);
      state.session = { id: createSessionId(), cwd, title: "", messages: [] };
      console.log(`${C.brand}Started a fresh session.${C.reset}\n`);
      return true;
    }

    if (cmd === "/login") {
      console.log(`${C.muted}Get your API key at ${C.cyan}https://dernon.com/app${C.muted} -> Settings -> API Keys.${C.reset}`);
      const key = (await ask(`${C.brand}API Key (dn_live_...): ${C.reset}`)).trim();
      if (!key) {
        console.log(`${C.muted}Cancelled.${C.reset}\n`);
        return true;
      }
      const name = (await ask(`${C.brand}Your first name [${cfg.userName}]: ${C.reset}`)).trim();
      cfg.mode = "cloud";
      cfg.apiKey = key;
      if (name) cfg.userName = name;
      saveConfig(cfg);
      console.log(`${C.green}✓ Saved credentials to ~/.dernon/config.json (Cloud mode active).${C.reset}\n`);
      return true;
    }

    if (cmd === "/local") {
      cfg.mode = "local";
      if (rest[0]) cfg.localUrl = rest[0];
      if (rest[1]) cfg.localModel = rest[1];
      saveConfig(cfg);
      console.log(
        `${C.green}✓ Switched to Local Zero-Trace Mode:${C.reset} ${C.cyan}${cfg.localUrl || DEFAULT_LOCAL_URL}${C.reset} (${cfg.localModel})\n`
      );
      return true;
    }

    if (cmd === "/cloud") {
      cfg.mode = "cloud";
      if (rest[0]) cfg.apiUrl = rest[0];
      saveConfig(cfg);
      console.log(`${C.green}✓ Switched to Dernon Cloud:${C.reset} ${C.cyan}${cfg.apiUrl || DEFAULT_CLOUD_URL}${C.reset}\n`);
      return true;
    }

    if (cmd === "/model") {
      const m = (rest[0] || "").toLowerCase();
      if (cfg.mode === "local") {
        if (!m) {
          console.log(`${C.muted}Current local model: ${C.text}${cfg.localModel}${C.reset}. Usage: /model <model-name>\n`);
          return true;
        }
        cfg.localModel = rest[0];
        saveConfig(cfg);
        console.log(`${C.green}✓ Local model set to ${cfg.localModel}${C.reset}\n`);
        return true;
      }
      if (!MODEL_TIERS[m]) {
        console.log(`${C.muted}Choose: ${C.text}/model lite${C.muted} | ${C.text}/model core${C.muted} | ${C.text}/model max${C.reset}\n`);
        return true;
      }
      cfg.tier = m;
      saveConfig(cfg);
      console.log(`${C.green}✓ Model switched to ${MODEL_TIERS[m].label}${C.reset}\n`);
      return true;
    }

    if (cmd === "/auto") {
      cfg.autoApproveEdits = !cfg.autoApproveEdits;
      saveConfig(cfg);
      console.log(`${C.brand}Auto-approve file edits: ${cfg.autoApproveEdits ? "ON" : "OFF"}${C.reset}\n`);
      return true;
    }

    if (cmd === "/compact") {
      if (state.session.messages.length > 8) {
        state.session.messages = state.session.messages.slice(-8);
        console.log(`${C.brand}Compacted conversation to the last 8 turns.${C.reset}\n`);
      } else {
        console.log(`${C.muted}Conversation is already short.${C.reset}\n`);
      }
      return true;
    }

    if (cmd === "/diff") {
      try {
        const stat = execSync("git status --short && echo '---' && git diff --stat", { cwd, encoding: "utf8" }).trim();
        console.log(`\n${C.muted}${stat || "Working tree clean."}${C.reset}\n`);
      } catch {
        console.log(`${C.muted}Not inside a git repository.${C.reset}\n`);
      }
      return true;
    }

    if (cmd === "/resume") {
      const list = listRecentSessions(8);
      if (!list.length) {
        console.log(`${C.muted}No saved sessions yet.${C.reset}\n`);
        return true;
      }
      console.log(`\n${C.bold}${C.brandBright}Recent sessions:${C.reset}`);
      list.forEach((s, i) => {
        console.log(`  ${C.brand}${i + 1}.${C.reset} ${s.title} ${C.faint}(${formatRelativeTime(s.updatedAt)} · ${s.messages?.length || 0} msgs)${C.reset}`);
      });
      const pick = (await ask(`\n${C.muted}Enter number to resume (or Enter to cancel): ${C.reset}`)).trim();
      const idx = parseInt(pick, 10) - 1;
      if (idx >= 0 && idx < list.length) {
        const loaded = loadSessionById(list[idx].id);
        if (loaded) {
          state.session = loaded;
          console.log(`${C.green}✓ Resumed "${loaded.title}" (${loaded.messages.length} messages).${C.reset}\n`);
        }
      }
      return true;
    }

    if (cmd === "/review") {
      let diffText = "";
      try {
        diffText = execSync("git diff HEAD", { cwd, encoding: "utf8", maxBuffer: 1024 * 1024 }).slice(0, 12000);
      } catch {}
      const prompt = diffText.trim()
        ? `Perform a strict security, bug, and code quality review of these current git changes. List only real issues with exact file:line fixes:\n\n\`\`\`diff\n${diffText}\n\`\`\``
        : "Inspect the current workspace with list_dir and read_file on key files, and perform a concise security and code quality audit.";
      await runAgentTurn(prompt, state, { askConfirm });
      saveSession(state.session);
      return true;
    }

    if (cmd === "/init") {
      const target = path.join(cwd, "DERNON.md");
      if (fs.existsSync(target)) {
        console.log(`${C.muted}DERNON.md already exists in this project.${C.reset}\n`);
        return true;
      }
      await runAgentTurn(
        "Explore this repository with list_dir and read key config files (package.json, pyproject.toml, Cargo.toml, README, etc.), then write a concise, practical DERNON.md file documenting architecture, build/test commands, and conventions.",
        state,
        { askConfirm }
      );
      saveSession(state.session);
      return true;
    }

    console.log(`${C.muted}Unknown command ${cmd}. Type ${C.text}/help${C.muted} for commands.${C.reset}\n`);
    return true;
  }

  // Interactive prompt loop
  while (true) {
    let line;
    try {
      line = await ask(`${C.brandBright}>${C.reset} `);
    } catch {
      break;
    }
    const text = String(line || "").trim();
    if (!text) continue;
    if (text.startsWith("/")) {
      await handleSlash(text);
      continue;
    }
    await runAgentTurn(text, state, { askConfirm });
    saveSession(state.session);
  }
}

main().catch((err) => {
  console.error(`${C.red}Fatal:${C.reset} ${err.message}`);
  process.exit(1);
});
