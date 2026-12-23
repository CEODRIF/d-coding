#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { execSync } from "node:child_process";
import {
  VERSION,
  MODEL_TIERS,
  loadConfig,
  saveConfig,
  loadProjectMemory,
  loadBoundProject,
  saveBoundProject,
  createSessionId,
  saveSession,
  listRecentSessions,
  loadSessionById,
  formatRelativeTime,
} from "../src/config.js";
import { C, renderWelcomeBox, renderUsageBars, renderMarkdown, startSpinner } from "../src/ui.js";
import { runAgentTurn, runParallelSubagents } from "../src/agent.js";
import { listCheckpoints, undoCheckpoint } from "../src/checkpoints.js";
import { runProjectCheck } from "../src/verify.js";
import { loadCustomCommands, expandCustomCommand, loadMcpServers } from "../src/commands.js";
import {
  openBrowser,
  startBrowserLogin,
  pollBrowserLogin,
  fetchCloudProjects,
  fetchCloudUsage,
  transcribeAudioFile,
  recordMicWav,
} from "../src/cloud.js";

function parseArgs(argv) {
  const out = { prompt: "", version: false, help: false, model: "", subcmd: "", plan: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-v" || a === "--version") out.version = true;
    else if (a === "-h" || a === "--help") out.help = true;
    else if (a === "--plan") out.plan = true;
    else if ((a === "-p" || a === "--prompt") && argv[i + 1]) out.prompt = argv[++i];
    else if ((a === "-m" || a === "--model") && argv[i + 1]) out.model = argv[++i];
    else if (!out.subcmd && !a.startsWith("-")) out.subcmd = a.toLowerCase();
  }
  return out;
}

function printHelp(customCmds) {
  let extra = "";
  if (customCmds && customCmds.size) {
    extra = `\n${C.bold}Custom project commands:${C.reset}\n`;
    for (const c of customCmds.values()) {
      extra += `  ${C.brand}${c.slash.padEnd(22)}${C.reset} ${c.summary} ${C.faint}(${c.source})${C.reset}\n`;
    }
  }
  console.log(`
${C.bold}${C.brandBright}D-CODING v${VERSION}${C.reset} ${C.muted}— Autonomous terminal coding partner by Dernon Corporation${C.reset}

${C.bold}Core & Auth:${C.reset}
  ${C.brand}/login [key]${C.reset}           1-click browser sign-in (or /login key to paste manually)
  ${C.brand}/usage${C.reset}                 Show 5-hour session & weekly usage bars
  ${C.brand}/project [clear]${C.reset}       Sync & bind a Project Brain from dernon.com
  ${C.brand}/model [lite|core|max]${C.reset} Switch model strength (Lite / Core / Max)

${C.bold}Safety, Verification & Planning:${C.reset}
  ${C.brand}/undo [id]${C.reset}             Instantly revert the last file checkpoint (works without git)
  ${C.brand}/checkpoints${C.reset}           List saved file rollback checkpoints for this project
  ${C.brand}/plan [task]${C.reset}           Toggle Plan Mode (read-only) or plan a specific task
  ${C.brand}/execute${C.reset}               Exit Plan Mode and execute the approved plan
  ${C.brand}/verify${C.reset}                Toggle automatic post-edit syntax & HTML/RTL verification
  ${C.brand}/check${C.reset}                 Run project tests / syntax / web-RTL check right now

${C.bold}Power Workflows:${C.reset}
  ${C.brand}/voice [file]${C.reset}          Voice-to-Code (AR / Darija / FR / EN via mic or audio file)
  ${C.brand}/parallel a | b${C.reset}        Run up to 3 read-only sub-agents simultaneously
  ${C.brand}/review${C.reset}                Run AI security & code review on current git diff
  ${C.brand}/diff${C.reset}                  Show current git status & diff summary
  ${C.brand}/init${C.reset}                  Generate DERNON.md project memory for this repo
  ${C.brand}/commands${C.reset}              List custom .dernon/commands/*.md slash commands
  ${C.brand}/mcp${C.reset}                   Show configured MCP servers (.dernon/mcp.json)
  ${C.brand}/resume${C.reset}                List and resume a previous coding session
  ${C.brand}/auto${C.reset}                  Toggle auto-approval for file edits
  ${C.brand}/compact / /clear / /exit${C.reset}${extra}
`);
}

async function performLogin(cfg, modeArg, ask) {
  if (modeArg === "key" || modeArg === "manual") {
    console.log(`${C.muted}Get your API key at ${C.cyan}https://dernon.com/app${C.muted} -> Settings -> API Keys.${C.reset}`);
    const key = (await ask(`${C.brand}API Key (dn_live_...): ${C.reset}`)).trim();
    if (!key) {
      console.log(`${C.muted}Cancelled.${C.reset}\n`);
      return;
    }
    const name = (await ask(`${C.brand}Your first name [${cfg.userName}]: ${C.reset}`)).trim();
    cfg.apiKey = key;
    if (name) cfg.userName = name;
    saveConfig(cfg);
    console.log(`${C.green}✓ Connected to Dernon Cloud (~/.dernon/config.json).${C.reset}\n`);
    return;
  }

  try {
    const start = await startBrowserLogin(cfg);
    console.log(`\n${C.bold}${C.brandBright}1-Click Browser Login${C.reset}`);
    console.log(`  Verification code: ${C.bold}${C.text}${start.userCode}${C.reset}`);
    console.log(`  Open in browser:   ${C.cyan}${start.verifyUrl}${C.reset}\n`);
    openBrowser(start.verifyUrl);
    const spin = startSpinner("Waiting for approval in browser (or Ctrl+C to cancel)");
    const result = await pollBrowserLogin(cfg, start.deviceCode);
    spin.stop();
    if (result.ok) {
      cfg.apiKey = result.apiKey;
      if (result.userName) cfg.userName = result.userName;
      saveConfig(cfg);
      console.log(`${C.green}✓ Connected as ${cfg.userName}${result.email ? ` (${result.email})` : ""}!${C.reset}\n`);
      return;
    }
    console.log(`${C.amber}${result.error}${C.reset}\n`);
  } catch (e) {
    console.log(`${C.amber}Browser login unavailable (${e.message}). Falling back to manual key entry.${C.reset}`);
    await performLogin(cfg, "key", ask);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cwd = process.cwd();
  const cfg = loadConfig();

  if (args.version) {
    console.log(`D-CODING v${VERSION}`);
    process.exit(0);
  }
  if (args.help) {
    printHelp(loadCustomCommands(cwd));
    process.exit(0);
  }
  if (args.model && MODEL_TIERS[args.model.toLowerCase()]) {
    cfg.tier = args.model.toLowerCase();
  }
  if (args.plan) {
    cfg.planMode = true;
  }

  // Non-interactive CLI subcommands (d-coding login | undo | check | usage)
  if (args.subcmd === "undo") {
    const res = undoCheckpoint(cwd);
    if (!res.ok) {
      console.log(`${C.amber}${res.error}${C.reset}`);
      process.exit(1);
    }
    console.log(`${C.green}✓ Reverted checkpoint ${res.id}${C.reset} (${res.restored.length} restored, ${res.removed.length} removed)`);
    process.exit(0);
  }
  if (args.subcmd === "check") {
    const checks = runProjectCheck(cwd);
    let allOk = true;
    for (const c of checks) {
      if (!c.ok) allOk = false;
      console.log(`${c.ok ? C.green + "✓" : C.red + "✗"} ${c.name}${C.reset}`);
      if (c.output) console.log(`${C.faint}${c.output}${C.reset}`);
    }
    process.exit(allOk ? 0 : 1);
  }
  if (args.subcmd === "usage") {
    try {
      const q = await fetchCloudUsage(cfg);
      console.log(renderUsageBars(q));
      process.exit(0);
    } catch (e) {
      console.error(`${C.red}Error:${C.reset} ${e.message}`);
      process.exit(1);
    }
  }
  if (args.subcmd === "login") {
    const rlOnce = readline.createInterface({ input: process.stdin, output: process.stdout });
    const askOnce = (q) => new Promise((r) => rlOnce.question(q, r));
    await performLogin(cfg, "", askOnce);
    rlOnce.close();
    process.exit(0);
  }

  const state = {
    cfg,
    cwd,
    session: { id: createSessionId(), cwd, title: "", messages: [] },
  };

  if (args.prompt) {
    await runAgentTurn(args.prompt, state, {
      askConfirm: async () => "n",
      forcePlan: args.plan,
    });
    saveSession(state.session);
    process.exit(0);
  }

  const mem = loadProjectMemory(cwd);
  const cloudProj = loadBoundProject(cwd);
  const recent = listRecentSessions(5);
  console.log(
    renderWelcomeBox({
      cfg,
      cwd,
      recentSessions: recent,
      memoryFile: mem?.file || null,
      cloudProject: cloudProj,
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
    const restStr = rest.join(" ").trim();

    if (cmd === "/help") {
      printHelp(loadCustomCommands(cwd));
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
      await performLogin(cfg, (rest[0] || "").toLowerCase(), ask);
      return true;
    }

    if (cmd === "/usage") {
      try {
        const spin = startSpinner("Checking usage");
        const q = await fetchCloudUsage(cfg);
        spin.stop();
        console.log(renderUsageBars(q));
      } catch (e) {
        console.log(`${C.red}Error:${C.reset} ${e.message}\n`);
      }
      return true;
    }

    if (cmd === "/project") {
      if (rest[0] === "clear" || rest[0] === "off") {
        saveBoundProject(cwd, null);
        console.log(`${C.brand}Unbound cloud Project Brain from this folder.${C.reset}\n`);
        return true;
      }
      try {
        const spin = startSpinner("Syncing Project Brains from dernon.com");
        const projects = await fetchCloudProjects(cfg);
        spin.stop();
        if (!projects.length) {
          console.log(`${C.muted}No Project Brains found on dernon.com yet. Create one in the Projects sidebar at https://dernon.com/app.${C.reset}\n`);
          return true;
        }
        const current = loadBoundProject(cwd);
        console.log(`\n${C.bold}${C.brandBright}Your Dernon Project Brains:${C.reset}`);
        projects.forEach((p, i) => {
          const active = current?.id === p.id ? ` ${C.green}(active)${C.reset}` : "";
          console.log(`  ${C.brand}${i + 1}.${C.reset} ${p.name}${active}`);
        });
        const pick = (await ask(`\n${C.muted}Select number to sync to this folder (0 to unbind, Enter to cancel): ${C.reset}`)).trim();
        if (pick === "0") {
          saveBoundProject(cwd, null);
          console.log(`${C.brand}Project Brain unbound.${C.reset}\n`);
          return true;
        }
        const idx = parseInt(pick, 10) - 1;
        if (idx >= 0 && idx < projects.length) {
          saveBoundProject(cwd, projects[idx]);
          console.log(`${C.green}✓ Synced Project Brain "${projects[idx].name}" to this workspace.${C.reset}\n`);
        }
      } catch (e) {
        console.log(`${C.red}Error:${C.reset} ${e.message}\n`);
      }
      return true;
    }

    if (cmd === "/undo") {
      const res = undoCheckpoint(cwd, rest[0] || "");
      if (!res.ok) {
        console.log(`${C.amber}${res.error}${C.reset}\n`);
        return true;
      }
      console.log(`${C.green}✓ Reverted checkpoint ${res.id}${C.reset} (${res.label})`);
      if (res.restored.length) console.log(`  ${C.muted}Restored:${C.reset} ${res.restored.join(", ")}`);
      if (res.removed.length) console.log(`  ${C.muted}Removed created file(s):${C.reset} ${res.removed.join(", ")}`);
      console.log("");
      return true;
    }

    if (cmd === "/checkpoints") {
      const list = listCheckpoints(cwd, 12);
      if (!list.length) {
        console.log(`${C.muted}No checkpoints saved yet for this project.${C.reset}\n`);
        return true;
      }
      console.log(`\n${C.bold}${C.brandBright}Saved rollback checkpoints:${C.reset}`);
      for (const cp of list) {
        console.log(
          `  ${C.brand}${cp.id}${C.reset} ${C.faint}(${formatRelativeTime(cp.createdAt)})${C.reset} ${cp.label} ${C.muted}[${cp.files.join(", ")}]${C.reset}`
        );
      }
      console.log(`${C.faint}Run /undo or /undo <id> to revert.${C.reset}\n`);
      return true;
    }

    if (cmd === "/plan") {
      if (restStr) {
        await runAgentTurn(restStr, state, { askConfirm, forcePlan: true });
        saveSession(state.session);
        return true;
      }
      cfg.planMode = !cfg.planMode;
      saveConfig(cfg);
      console.log(`${C.brand}Plan Mode (read-only): ${cfg.planMode ? "ON — run /execute when ready" : "OFF"}${C.reset}\n`);
      return true;
    }

    if (cmd === "/execute") {
      cfg.planMode = false;
      saveConfig(cfg);
      console.log(`${C.green}✓ Plan Mode OFF — executing approved plan with automatic checkpoints.${C.reset}`);
      await runAgentTurn(
        restStr || "Execute the plan we just agreed on step by step, verifying every edited file.",
        state,
        { askConfirm, forcePlan: false }
      );
      saveSession(state.session);
      return true;
    }

    if (cmd === "/verify") {
      cfg.autoVerify = cfg.autoVerify === false ? true : false;
      saveConfig(cfg);
      console.log(`${C.brand}Auto-Verify after edits: ${cfg.autoVerify ? "ON" : "OFF"}${C.reset}\n`);
      return true;
    }

    if (cmd === "/check") {
      const checks = runProjectCheck(cwd);
      console.log("");
      for (const c of checks) {
        console.log(`${c.ok ? C.green + "✓" : C.red + "✗"} ${C.bold}${c.name}${C.reset}`);
        if (c.output) console.log(`${C.faint}${c.output}${C.reset}`);
      }
      console.log("");
      return true;
    }

    if (cmd === "/voice") {
      let audioPath = restStr;
      let tmpCreated = false;
      try {
        if (!audioPath) {
          audioPath = await recordMicWav(ask);
          tmpCreated = true;
        } else {
          audioPath = path.resolve(cwd, audioPath);
        }
        const spin = startSpinner("Transcribing voice with Dernon Cloud");
        const tr = await transcribeAudioFile(cfg, audioPath);
        spin.stop();
        if (tmpCreated) {
          try {
            fs.unlinkSync(audioPath);
          } catch {}
        }
        if (!tr.text) {
          console.log(`${C.amber}No speech detected. Please try again.${C.reset}\n`);
          return true;
        }
        console.log(`${C.brandBright}Voice${tr.language ? ` (${tr.language})` : ""}:${C.reset} ${tr.text}\n`);
        await runAgentTurn(tr.text, state, { askConfirm });
        saveSession(state.session);
      } catch (e) {
        if (tmpCreated && audioPath) {
          try {
            fs.unlinkSync(audioPath);
          } catch {}
        }
        console.log(`${C.red}Voice error:${C.reset} ${e.message}\n`);
      }
      return true;
    }

    if (cmd === "/parallel") {
      const tasks = restStr
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 3);
      if (tasks.length < 2) {
        console.log(`${C.muted}Usage: ${C.text}/parallel Inspect frontend routes | Inspect backend API auth${C.reset}\n`);
        return true;
      }
      const merged = await runParallelSubagents(tasks, state);
      console.log("\n" + renderMarkdown(merged) + "\n");
      state.session.messages.push({ role: "assistant", content: merged });
      saveSession(state.session);
      return true;
    }

    if (cmd === "/commands") {
      const map = loadCustomCommands(cwd);
      if (!map.size) {
        console.log(`${C.muted}No custom commands yet. Add Markdown templates to ${C.text}.dernon/commands/<name>.md${C.muted} (supports $ARGUMENTS).${C.reset}\n`);
        return true;
      }
      console.log(`\n${C.bold}${C.brandBright}Custom slash commands:${C.reset}`);
      for (const c of map.values()) {
        console.log(`  ${C.brand}${c.slash}${C.reset} — ${c.summary} ${C.faint}(${c.source})${C.reset}`);
      }
      console.log("");
      return true;
    }

    if (cmd === "/mcp") {
      const servers = loadMcpServers(cwd);
      const names = Object.keys(servers);
      if (!names.length) {
        console.log(`${C.muted}No MCP servers configured. Create ${C.text}.dernon/mcp.json${C.muted} with {"mcpServers":{"name":{"command":"...","args":[]}}}.${C.reset}\n`);
        return true;
      }
      console.log(`\n${C.bold}${C.brandBright}Configured MCP servers:${C.reset}`);
      for (const k of names) {
        const s = servers[k];
        console.log(`  ${C.brand}${k}${C.reset} ${C.muted}→ ${s.command} ${s.args.join(" ")}${C.reset}`);
      }
      console.log("");
      return true;
    }

    if (cmd === "/model") {
      const m = (rest[0] || "").toLowerCase();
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

    // Check custom .dernon/commands/<name>.md
    const customCmds = loadCustomCommands(cwd);
    const customName = cmd.slice(1);
    if (customCmds.has(customName)) {
      const expanded = expandCustomCommand(customCmds.get(customName), restStr);
      console.log(`${C.brandDim}Running custom command ${cmd}…${C.reset}`);
      await runAgentTurn(expanded, state, { askConfirm });
      saveSession(state.session);
      return true;
    }

    console.log(`${C.muted}Unknown command ${cmd}. Type ${C.text}/help${C.muted} for commands.${C.reset}\n`);
    return true;
  }

  while (true) {
    let line;
    try {
      const promptPrefix = cfg.planMode ? `${C.amber}[PLAN]${C.reset} ${C.brandBright}>${C.reset} ` : `${C.brandBright}>${C.reset} `;
      line = await ask(promptPrefix);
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
