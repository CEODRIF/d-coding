import { activeEndpoint, activeModelId, loadProjectMemory } from "./config.js";
import { TOOL_SCHEMAS, executeTool } from "./tools.js";
import { C, renderMarkdown, startSpinner } from "./ui.js";

function buildSystemPrompt(cwd) {
  const mem = loadProjectMemory(cwd);
  let sys =
    "You are Dernon Code, an autonomous terminal software engineering partner built by Dernon Corporation.\n" +
    `Current project working directory: ${cwd}\n\n` +
    "Operating rules:\n" +
    "- Match the user's language naturally (Arabic, Darija, English, French, etc.).\n" +
    "- Always inspect real files before editing them. Make surgical, clean, production-grade changes.\n" +
    "- Verify changes by running relevant tests/linters when appropriate.\n" +
    "- Be concise, clear, and direct — output clean terminal Markdown without fluff.\n" +
    "- If native function calling is unavailable, you may invoke a tool by outputting:\n" +
    "  <tool_call>{\"name\":\"read_file\",\"arguments\":{\"path\":\"package.json\"}}</tool_call>\n" +
    "  Available tools: list_dir, read_file, search_files, edit_file, write_file, run_command, web_fetch.";

  if (mem) {
    sys += `\n\n[PROJECT MEMORY — ${mem.file}]\n${mem.text}`;
  }
  return sys;
}

// Parse fallback <tool_call>{...}</tool_call> blocks if model emits textual tool calls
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

async function callModelAPI(cfg, messages) {
  const endpoint = activeEndpoint(cfg);
  const model = activeModelId(cfg);
  const headers = { "content-type": "application/json" };
  if (cfg.mode === "cloud" && cfg.apiKey) {
    headers.authorization = `Bearer ${cfg.apiKey}`;
  } else if (cfg.mode === "local" && process.env.DERNON_LOCAL_KEY) {
    headers.authorization = `Bearer ${process.env.DERNON_LOCAL_KEY}`;
  }

  const body = {
    model,
    messages,
    temperature: 0.3,
    max_tokens: 4096,
    tools: TOOL_SCHEMAS,
    tool_choice: "auto",
  };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 95_000);
  let res;
  try {
    res = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body), signal: ctrl.signal });
  } catch (e) {
    clearTimeout(timer);
    if (cfg.mode === "local") {
      throw new Error(`Cannot reach local server at ${endpoint}. Start Ollama/llama.cpp or run /cloud.`);
    }
    throw new Error(`Network error reaching ${endpoint}: ${e.message}`);
  }
  clearTimeout(timer);

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || data?.error || `HTTP ${res.status}`;
    if (res.status === 401) {
      throw new Error("Unauthorized — run /login with an API Key from https://dernon.com/app (Settings -> API Keys), or /local for offline mode.");
    }
    throw new Error(String(msg));
  }
  return data;
}

export async function runAgentTurn(userText, state, { askConfirm }) {
  const { cfg, cwd, session } = state;
  if (cfg.mode === "cloud" && !cfg.apiKey) {
    console.log(
      `\n${C.amber}Not logged in yet.${C.reset} Run ${C.bold}/login${C.reset} with a key from ${C.cyan}https://dernon.com/app${C.reset} (Settings -> API Keys), or run ${C.bold}/local${C.reset} for 100% offline local mode.\n`
    );
    return;
  }

  session.messages.push({ role: "user", content: userText });

  const systemMsg = { role: "system", content: buildSystemPrompt(cwd) };
  const maxIterations = 14;

  for (let step = 0; step < maxIterations; step++) {
    const spin = startSpinner(step === 0 ? "Thinking" : "Working");
    let data;
    try {
      const apiMessages = [systemMsg, ...session.messages.slice(-40)];
      data = await callModelAPI(cfg, apiMessages);
      spin.stop();
    } catch (err) {
      spin.stop();
      console.log(`\n${C.red}Error:${C.reset} ${err.message}\n`);
      return;
    }

    const choice = data?.choices?.[0];
    const msg = choice?.message || {};
    let rawContent = typeof msg.content === "string" ? msg.content : "";
    // Strip any <think>...</think> reasoning from final terminal output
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
          raw: tc,
        };
      });
    } else {
      const fallback = extractTextToolCalls(rawContent);
      toolCalls = fallback.calls;
      rawContent = fallback.cleanText;
    }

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
        const result = await executeTool(tc.name, tc.arguments, { cwd, cfg, askConfirm });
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

    // Final assistant response
    session.messages.push({ role: "assistant", content: rawContent });
    console.log("\n" + renderMarkdown(rawContent) + "\n");
    return;
  }

  console.log(`${C.amber}Reached step limit (${maxIterations}). Send a follow-up to continue.${C.reset}\n`);
}
