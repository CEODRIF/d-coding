import { activeEndpoint, activeModelId, loadBoundProject, loadProjectMemory } from "./config.js";
import { TOOL_SCHEMAS, READ_ONLY_TOOL_SCHEMAS, executeTool } from "./tools.js";
import { beginCheckpoint, commitCheckpoint } from "./checkpoints.js";
import { loadMcpServers } from "./commands.js";
import { C, renderMarkdown, startSpinner } from "./ui.js";

function buildSystemPrompt(cwd, { planMode = false, readOnlySubagent = false } = {}) {
  const mem = loadProjectMemory(cwd);
  const cloudProj = loadBoundProject(cwd);
  const mcpServers = Object.keys(loadMcpServers(cwd));

  let sys =
    "You are D-CODING v2, an autonomous terminal software engineering partner built by Dernon Corporation.\n" +
    `Current project working directory: ${cwd}\n\n` +
    "Operating rules:\n" +
    "- Match the user's language naturally and fluently (Arabic, Moroccan Darija, French, English, etc.).\n" +
    "- When building or editing web pages with Arabic/RTL content, ensure proper dir=\"rtl\" / dir=\"auto\", clean typography, and mobile viewport meta tags.\n" +
    "- Always inspect real files before editing them. Make surgical, clean, production-grade changes.\n" +
    "- Auto-verify runs automatically after edits. If Auto-verify reports ANY syntax, JSON, CSS, or HTML/RTL error, fix it immediately before finishing.\n" +
    "- Be concise, clear, and direct — output clean terminal Markdown without emojis or fluff.\n";

  if (planMode) {
    sys +=
      "\n[PLAN MODE ACTIVE — READ ONLY]\n" +
      "Do NOT attempt to edit files or run shell commands. Explore the codebase using read_file / list_dir / search_files, then produce a crisp, numbered implementation plan listing the exact files to change, risks, and verification steps. Remind the user they can run /execute to apply the plan.\n";
  } else if (readOnlySubagent) {
    sys +=
      "\n[SUB-AGENT RESEARCH MODE — READ ONLY]\n" +
      "Inspect only what is needed for your assigned sub-task and return a concise, high-signal technical report with exact file paths and line numbers.\n";
  } else {
    sys +=
      "- You can call spawn_subagents with 2-3 independent investigation tasks to inspect large codebases in parallel.\n" +
      "- If native function calling is unavailable, you may invoke a tool by outputting:\n" +
      "  <tool_call>{\"name\":\"read_file\",\"arguments\":{\"path\":\"package.json\"}}</tool_call>\n" +
      "  Available tools: list_dir, read_file, search_files, edit_file, write_file, run_command, web_fetch, mcp_call, spawn_subagents.\n";
  }

  if (mcpServers.length) {
    sys += `\n[MCP SERVERS CONFIGURED]: ${mcpServers.join(", ")} (use mcp_call with method "tools/list" or "tools/call")\n`;
  }

  if (cloudProj) {
    sys += `\n\n[CLOUD PROJECT BRAIN — ${cloudProj.name} (synced from dernon.com)]`;
    if (cloudProj.instructions) sys += `\nInstructions:\n${cloudProj.instructions}`;
    if (cloudProj.notes) sys += `\nKnowledge notes:\n${cloudProj.notes}`;
  }

  if (mem) {
    sys += `\n\n[PROJECT MEMORY — ${mem.file}]\n${mem.text}`;
  }
  return sys;
}

function extractTextToolCalls(content) {
  const calls = [];
  const re = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/gi;
  let m;
  while ((m = re.exec(content || "")) !== null) {
    try {
      const parsed = JSON.parse(m[1]);
      if (parsed?.name) {
        calls.push({
          id: `tc_${Date.now()}_${calls.length}`,
          name: String(parsed.name),
          arguments: parsed.arguments || parsed.args || {},
        });
      }
    } catch {}
  }
  const cleanText = String(content || "").replace(re, "").trim();
  return { calls, cleanText };
}

async function callModelAPI(cfg, messages, tools) {
  const endpoint = activeEndpoint(cfg);
  const model = activeModelId(cfg);
  const headers = { "content-type": "application/json" };
  if (cfg.apiKey) {
    headers.authorization = `Bearer ${cfg.apiKey}`;
  }

  const body = {
    model,
    messages,
    temperature: 0.3,
    max_tokens: 4096,
    tools,
    tool_choice: "auto",
  };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 95_000);
  let res;
  try {
    res = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body), signal: ctrl.signal });
  } catch (e) {
    clearTimeout(timer);
    throw new Error(`Network error reaching Dernon API (${endpoint}): ${e.message}`);
  }
  clearTimeout(timer);

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || data?.error || `HTTP ${res.status}`;
    if (res.status === 401) {
      throw new Error("Unauthorized — run /login to connect your Dernon account.");
    }
    throw new Error(String(msg));
  }
  return data;
}

function extractCallsFromChoice(msg) {
  let rawContent = typeof msg.content === "string" ? msg.content : "";
  rawContent = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

  const nativeCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
  let toolCalls = [];

  if (nativeCalls.length) {
    toolCalls = nativeCalls.map((tc, idx) => {
      let parsedArgs = {};
      try {
        parsedArgs =
          typeof tc.function?.arguments === "string"
            ? JSON.parse(tc.function.arguments || "{}")
            : tc.function?.arguments || {};
      } catch {}
      return {
        id: tc.id || `tc_${Date.now()}_${idx}`,
        name: tc.function?.name || "",
        arguments: parsedArgs,
      };
    });
  } else {
    const fallback = extractTextToolCalls(rawContent);
    toolCalls = fallback.calls;
    rawContent = fallback.cleanText;
  }
  return { rawContent, nativeCalls, toolCalls };
}

async function runSingleSubagent(task, idx, { cfg, cwd }) {
  const msgs = [
    { role: "system", content: buildSystemPrompt(cwd, { readOnlySubagent: true }) },
    { role: "user", content: task },
  ];
  for (let step = 0; step < 6; step++) {
    const data = await callModelAPI(cfg, msgs, READ_ONLY_TOOL_SCHEMAS);
    const msg = data?.choices?.[0]?.message || {};
    const { rawContent, nativeCalls, toolCalls } = extractCallsFromChoice(msg);
    if (toolCalls.length) {
      if (nativeCalls.length) msgs.push({ role: "assistant", content: rawContent || null, tool_calls: nativeCalls });
      else msgs.push({ role: "assistant", content: msg.content || "" });
      for (const tc of toolCalls) {
        const res = await executeTool(tc.name, tc.arguments, {
          cwd,
          cfg,
          askConfirm: async () => "n",
          planMode: true,
          silent: true,
        });
        if (nativeCalls.length) msgs.push({ role: "tool", tool_call_id: tc.id, name: tc.name, content: String(res) });
        else msgs.push({ role: "user", content: `[Tool result: ${tc.name}]\n${String(res)}` });
      }
      continue;
    }
    return `### Sub-agent ${idx + 1}: ${task}\n${rawContent || "(no findings)"}`;
  }
  return `### Sub-agent ${idx + 1}: ${task}\n(reached read-only step limit)`;
}

export async function runParallelSubagents(tasks, state) {
  const spin = startSpinner(`Running ${tasks.length} parallel sub-agents`);
  try {
    const reports = await Promise.all(
      tasks.slice(0, 3).map((t, i) =>
        runSingleSubagent(t, i, state).catch((e) => `### Sub-agent ${i + 1}: ${t}\nError: ${e.message}`)
      )
    );
    spin.stop(`${C.green}✓ ${reports.length} parallel sub-agents finished${C.reset}`);
    return reports.join("\n\n");
  } catch (e) {
    spin.stop();
    return `Parallel sub-agents failed: ${e.message}`;
  }
}

export async function runAgentTurn(userText, state, { askConfirm, forcePlan = false } = {}) {
  const { cfg, cwd, session } = state;
  if (!cfg.apiKey) {
    console.log(
      `\n${C.amber}Not logged in yet.${C.reset} Run ${C.bold}/login${C.reset} for 1-click browser sign-in with ${C.cyan}https://dernon.com${C.reset}.\n`
    );
    return;
  }

  const planMode = Boolean(forcePlan || cfg.planMode);
  const checkpoint = planMode ? null : beginCheckpoint(cwd, userText);
  const tools = planMode ? READ_ONLY_TOOL_SCHEMAS : TOOL_SCHEMAS;

  session.messages.push({ role: "user", content: userText });

  const systemMsg = { role: "system", content: buildSystemPrompt(cwd, { planMode }) };
  const maxIterations = 16;

  try {
    for (let step = 0; step < maxIterations; step++) {
      const spin = startSpinner(planMode ? "Planning" : step === 0 ? "Thinking" : "Working");
      let data;
      try {
        const apiMessages = [systemMsg, ...session.messages.slice(-40)];
        data = await callModelAPI(cfg, apiMessages, tools);
        spin.stop();
      } catch (err) {
        spin.stop();
        console.log(`\n${C.red}Error:${C.reset} ${err.message}\n`);
        return;
      }

      const msg = data?.choices?.[0]?.message || {};
      const { rawContent, nativeCalls, toolCalls } = extractCallsFromChoice(msg);

      if (toolCalls.length) {
        if (rawContent) {
          console.log("\n" + renderMarkdown(rawContent) + "\n");
        }
        if (nativeCalls.length) {
          session.messages.push({ role: "assistant", content: rawContent || null, tool_calls: nativeCalls });
        } else {
          session.messages.push({ role: "assistant", content: msg.content || "" });
        }

        for (const tc of toolCalls) {
          const result = await executeTool(tc.name, tc.arguments, {
            cwd,
            cfg,
            askConfirm,
            checkpoint,
            planMode,
            runSubagents: (tasks) => runParallelSubagents(tasks, state),
          });
          if (nativeCalls.length) {
            session.messages.push({ role: "tool", tool_call_id: tc.id, name: tc.name, content: String(result) });
          } else {
            session.messages.push({
              role: "user",
              content: `[Tool result: ${tc.name}]\n${String(result)}`,
            });
          }
        }
        continue;
      }

      session.messages.push({ role: "assistant", content: rawContent });
      console.log("\n" + renderMarkdown(rawContent) + "\n");
      return;
    }

    console.log(`${C.amber}Reached step limit (${maxIterations}). Send a follow-up to continue.${C.reset}\n`);
  } finally {
    const saved = commitCheckpoint(checkpoint);
    if (saved) {
      console.log(
        `${C.faint}Checkpoint ${saved.id} saved (${saved.files.length} file${saved.files.length > 1 ? "s" : ""}) — run /undo to revert.${C.reset}\n`
      );
    }
  }
}
