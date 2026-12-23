import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { C, renderDiff, renderToolBadge } from "./ui.js";

const IGNORE_DIRS = new Set([
  "node_modules", ".git", ".next", "dist", "build", ".venv", "venv",
  "__pycache__", ".cache", ".turbo", "target", "coverage", ".wrangler",
]);

export const TOOL_SCHEMAS = [
  {
    type: "function",
    function: {
      name: "list_dir",
      description: "List files and subdirectories in a workspace directory.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path inside project (default '.')" },
          depth: { type: "number", description: "Max recursion depth (1-3, default 2)" },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a file from the workspace with line numbers.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path" },
          start_line: { type: "number", description: "Optional 1-indexed start line" },
          end_line: { type: "number", description: "Optional 1-indexed end line" },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_files",
      description: "Search for a text or regex pattern across workspace source files.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search string or regex pattern" },
          path: { type: "string", description: "Optional subfolder to narrow search" },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description: "Replace an exact substring in an existing file. Always read the file first.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path" },
          old_text: { type: "string", description: "Exact existing text to replace" },
          new_text: { type: "string", description: "Replacement text" },
        },
        required: ["path", "old_text", "new_text"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Create a new file or completely overwrite an existing file.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path" },
          content: { type: "string", description: "Complete file content" },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description: "Run a shell command in the workspace (tests, builds, git status/diff, linters).",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Shell command to execute" },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "web_fetch",
      description: "Fetch plain text content from a public HTTP/HTTPS documentation URL.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Public https:// URL to fetch" },
        },
        required: ["url"],
      },
    },
  },
];

function safePath(cwd, relPath = ".") {
  const resolved = path.resolve(cwd, String(relPath || "."));
  const root = path.resolve(cwd);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error(`Path escapes project root: ${relPath}`);
  }
  return resolved;
}

function walkTree(dir, root, maxDepth, depth = 0, out = []) {
  if (depth > maxDepth || out.length >= 200) return out;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
  for (const e of entries) {
    if (IGNORE_DIRS.has(e.name) || (e.name.startsWith(".") && e.name !== ".env.example")) continue;
    const full = path.join(dir, e.name);
    const rel = path.relative(root, full);
    out.push(e.isDirectory() ? `${rel}/` : rel);
    if (e.isDirectory() && depth < maxDepth) {
      walkTree(full, root, maxDepth, depth + 1, out);
    }
    if (out.length >= 200) break;
  }
  return out;
}

function searchRecursive(dir, root, regex, matches = []) {
  if (matches.length >= 60) return matches;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return matches;
  }
  for (const e of entries) {
    if (IGNORE_DIRS.has(e.name) || e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      searchRecursive(full, root, regex, matches);
    } else {
      try {
        const st = fs.statSync(full);
        if (st.size > 400_000) continue;
        const text = fs.readFileSync(full, "utf8");
        if (text.includes("\0")) continue;
        const lines = text.split("\n");
        for (let i = 0; i < lines.length; i++) {
          if (regex.test(lines[i])) {
            matches.push(`${path.relative(root, full)}:${i + 1}: ${lines[i].trim().slice(0, 140)}`);
            if (matches.length >= 60) return matches;
          }
        }
      } catch {}
    }
  }
  return matches;
}

export async function executeTool(name, args, { cwd, cfg, askConfirm }) {
  const a = args && typeof args === "object" ? args : {};

  if (name === "list_dir") {
    const target = safePath(cwd, a.path || ".");
    const depth = Math.max(1, Math.min(Number(a.depth) || 2, 3));
    console.log(renderToolBadge("List", a.path || "."));
    const items = walkTree(target, cwd, depth);
    return items.length ? items.join("\n") : "(empty directory)";
  }

  if (name === "read_file") {
    const target = safePath(cwd, a.path);
    const rel = path.relative(cwd, target);
    console.log(renderToolBadge("Read", rel));
    if (!fs.existsSync(target)) return `Error: File not found: ${rel}`;
    const raw = fs.readFileSync(target, "utf8");
    const lines = raw.split("\n");
    const s = Math.max(1, Number(a.start_line) || 1);
    const e = Math.min(lines.length, Number(a.end_line) || s + 249);
    const slice = lines.slice(s - 1, e).map((l, idx) => `${s + idx}: ${l}`);
    const note = e < lines.length ? `\n… (${lines.length - e} more lines; call read_file with start_line=${e + 1})` : "";
    return slice.join("\n").slice(0, 20000) + note;
  }

  if (name === "search_files") {
    const target = safePath(cwd, a.path || ".");
    const q = String(a.query || "").trim();
    console.log(renderToolBadge("Search", q));
    if (!q) return "Error: Empty search query.";
    let re;
    try {
      re = new RegExp(q, "i");
    } catch {
      re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    }
    const hits = searchRecursive(target, cwd, re);
    return hits.length ? hits.join("\n") : "No matches found.";
  }

  if (name === "edit_file") {
    const target = safePath(cwd, a.path);
    const rel = path.relative(cwd, target);
    console.log(renderToolBadge("Edit", rel));
    if (!fs.existsSync(target)) return `Error: File not found: ${rel}`;
    const current = fs.readFileSync(target, "utf8");
    const oldText = String(a.old_text ?? "");
    const newText = String(a.new_text ?? "");
    if (!oldText || !current.includes(oldText)) {
      return `Error: Could not find exact old_text in ${rel}. Read the file first and match whitespace exactly.`;
    }
    const updated = current.replace(oldText, newText);
    console.log(renderDiff(rel, current, updated));

    if (!cfg.autoApproveEdits) {
      const choice = await askConfirm(`Apply edit to ${rel}? [y] Yes / [n] No / [a] Always allow edits: `);
      if (choice === "a") {
        cfg.autoApproveEdits = true;
      } else if (choice !== "y") {
        return `User rejected edit to ${rel}.`;
      }
    }
    fs.writeFileSync(target, updated, "utf8");
    console.log(`${C.green}✓ Updated ${rel}${C.reset}`);
    return `Successfully edited ${rel}.`;
  }

  if (name === "write_file") {
    const target = safePath(cwd, a.path);
    const rel = path.relative(cwd, target);
    const existed = fs.existsSync(target);
    const prev = existed ? fs.readFileSync(target, "utf8") : "";
    const content = String(a.content ?? "");
    console.log(renderToolBadge(existed ? "Overwrite" : "Create", rel));
    console.log(renderDiff(rel, prev, content));

    if (!cfg.autoApproveEdits) {
      const choice = await askConfirm(`${existed ? "Overwrite" : "Create"} ${rel}? [y] Yes / [n] No / [a] Always allow edits: `);
      if (choice === "a") {
        cfg.autoApproveEdits = true;
      } else if (choice !== "y") {
        return `User rejected writing ${rel}.`;
      }
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, "utf8");
    console.log(`${C.green}✓ Wrote ${rel}${C.reset}`);
    return `Successfully wrote ${rel} (${content.length} bytes).`;
  }

  if (name === "run_command") {
    const cmd = String(a.command || "").trim();
    console.log(renderToolBadge("Bash", cmd));
    if (!cmd) return "Error: Empty command.";
    const risky = /\b(rm\s+-rf|mkfs|dd\s+if=|shutdown|reboot|git\s+push\s+--force|git\s+reset\s+--hard)\b/i.test(cmd);
    if (risky) {
      console.log(`${C.amber}Warning: Potentially destructive command.${C.reset}`);
    }
    const choice = await askConfirm(`Run command? [y] Yes / [n] No: `);
    if (choice !== "y") return "User rejected running command.";
    try {
      const output = execSync(cmd, {
        cwd,
        encoding: "utf8",
        timeout: 45_000,
        maxBuffer: 2 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const trimmed = String(output || "").trim();
      if (trimmed) console.log(`${C.faint}${trimmed.slice(0, 800)}${trimmed.length > 800 ? "\n…" : ""}${C.reset}`);
      return trimmed.slice(0, 12000) || "(command succeeded with no output)";
    } catch (err) {
      const out = `${err.stdout || ""}\n${err.stderr || err.message || ""}`.trim();
      console.log(`${C.red}Command exited with code ${err.status ?? 1}${C.reset}`);
      return `Exit code ${err.status ?? 1}:\n${out.slice(0, 10000)}`;
    }
  }

  if (name === "web_fetch") {
    const url = String(a.url || "").trim();
    console.log(renderToolBadge("Fetch", url));
    if (!/^https?:\/\//i.test(url)) return "Error: URL must start with http:// or https://";
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10_000);
      const res = await fetch(url, { signal: ctrl.signal, headers: { "user-agent": "DernonCode/1.0" } });
      clearTimeout(timer);
      if (!res.ok) return `HTTP ${res.status} fetching ${url}`;
      const raw = await res.text();
      return raw
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 10000);
    } catch (e) {
      return `Fetch failed: ${e.message}`;
    }
  }

  return `Unknown tool: ${name}`;
}
