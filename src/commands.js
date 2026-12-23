import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { CONFIG_DIR } from "./config.js";

// ---- Custom Slash Commands (.dernon/commands/*.md & ~/.dernon/commands/*.md) ----
export function loadCustomCommands(cwd) {
  const dirs = [
    path.join(CONFIG_DIR, "commands"),
    path.join(cwd, ".dernon", "commands"),
  ];
  const map = new Map();
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith(".md")) continue;
        const name = f.slice(0, -3).toLowerCase().replace(/[^a-z0-9_-]/g, "");
        if (!name) continue;
        const raw = fs.readFileSync(path.join(dir, f), "utf8").trim();
        if (!raw) continue;
        const firstLine = raw.split("\n")[0].replace(/^#+\s*/, "").trim().slice(0, 64);
        map.set(name, {
          name,
          slash: `/${name}`,
          summary: firstLine || "Custom command",
          template: raw,
          source: dir.startsWith(cwd) ? ".dernon/commands" : "~/.dernon/commands",
        });
      }
    } catch {}
  }
  return map;
}

export function expandCustomCommand(cmdObj, argText) {
  const args = String(argText || "").trim();
  if (cmdObj.template.includes("$ARGUMENTS")) {
    return cmdObj.template.replace(/\$ARGUMENTS/g, args);
  }
  return args ? `${cmdObj.template}\n\nAdditional context: ${args}` : cmdObj.template;
}

// ---- Lightweight Stdio MCP Bridge (.dernon/mcp.json & ~/.dernon/mcp.json) ----
export function loadMcpServers(cwd) {
  const paths = [
    path.join(CONFIG_DIR, "mcp.json"),
    path.join(cwd, ".dernon", "mcp.json"),
  ];
  const merged = {};
  for (const p of paths) {
    if (!fs.existsSync(p)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(p, "utf8"));
      const servers = data?.mcpServers && typeof data.mcpServers === "object" ? data.mcpServers : {};
      for (const [k, v] of Object.entries(servers)) {
        if (v && typeof v.command === "string") {
          merged[k] = {
            command: v.command,
            args: Array.isArray(v.args) ? v.args.map(String) : [],
            env: v.env && typeof v.env === "object" ? v.env : {},
          };
        }
      }
    } catch {}
  }
  return merged;
}

export async function callMcpServer(cwd, serverName, method, params = {}) {
  const servers = loadMcpServers(cwd);
  const spec = servers[serverName];
  if (!spec) {
    const names = Object.keys(servers);
    return `Error: MCP server "${serverName}" not found in .dernon/mcp.json. Available: ${names.length ? names.join(", ") : "(none)"}`;
  }

  return new Promise((resolve) => {
    const child = spawn(spec.command, spec.args, {
      cwd,
      env: { ...process.env, ...spec.env },
      stdio: ["pipe", "pipe", "pipe"],
    });

    let buf = "";
    let stderr = "";
    let done = false;

    const finish = (txt) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {}
      resolve(txt);
    };

    const timer = setTimeout(() => {
      finish(`Error: MCP server "${serverName}" timed out after 15s.${stderr ? `\n${stderr.slice(0, 400)}` : ""}`);
    }, 15_000);

    const send = (obj) => {
      try {
        child.stdin.write(JSON.stringify(obj) + "\n");
      } catch {}
    };

    child.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed);
          if (msg.id === 1) {
            send({ jsonrpc: "2.0", method: "notifications/initialized" });
            send({ jsonrpc: "2.0", id: 2, method, params });
          } else if (msg.id === 2) {
            if (msg.error) {
              finish(`MCP Error: ${msg.error.message || JSON.stringify(msg.error)}`);
            } else {
              const out = typeof msg.result === "string" ? msg.result : JSON.stringify(msg.result, null, 2);
              finish(out.slice(0, 12000));
            }
          }
        } catch {}
      }
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (e) => finish(`Failed to start MCP server "${serverName}": ${e.message}`));
    child.on("close", (code) => {
      if (!done) finish(`MCP server "${serverName}" exited (${code}). ${stderr.slice(0, 400)}`.trim());
    });

    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "D-CODING", version: "2.0.0" },
      },
    });
  });
}
