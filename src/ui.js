import os from "node:os";
import { VERSION, activeModelLabel, formatRelativeTime } from "./config.js";

// True-color ANSI helpers (gracefully respects NO_COLOR)
const NO_COLOR = Boolean(process.env.NO_COLOR);
const esc = (code) => (NO_COLOR ? "" : `\x1b[${code}m`);
const rgb = (r, g, b) => (NO_COLOR ? "" : `\x1b[38;2;${r};${g};${b}m`);

export const C = {
  reset: esc("0"),
  bold: esc("1"),
  dim: esc("2"),
  italic: esc("3"),
  // Dernon Emerald signature palette
  brand: rgb(16, 185, 129),      // #10b981 emerald
  brandBright: rgb(52, 211, 153),// #34d399 mint
  brandDim: rgb(15, 118, 110),   // #0f766e deep teal
  border: rgb(72, 112, 98),      // muted emerald-slate dashed frame
  text: rgb(242, 244, 243),
  muted: rgb(138, 146, 144),
  faint: rgb(92, 100, 98),
  red: rgb(248, 113, 113),
  green: rgb(74, 222, 128),
  amber: rgb(251, 191, 36),
  cyan: rgb(56, 189, 248),
  codeBg: NO_COLOR ? "" : "\x1b[48;2;26;30;32m",
};

// Strip ANSI codes to compute exact visible column width
export function stripAnsi(str) {
  return String(str || "").replace(/\x1b\[[0-9;]*m/g, "");
}

function padRight(str, width) {
  const vis = stripAnsi(str).length;
  if (vis >= width) return str;
  return str + " ".repeat(width - vis);
}

function centerText(str, width) {
  const vis = stripAnsi(str).length;
  if (vis >= width) return str;
  const left = Math.floor((width - vis) / 2);
  const right = width - vis - left;
  return " ".repeat(left) + str + " ".repeat(right);
}

function truncate(str, max) {
  const s = String(str || "");
  if (s.length <= max) return s;
  return s.slice(0, Math.max(1, max - 1)) + "…";
}

function shortenPath(p, maxLen = 30) {
  const home = os.homedir();
  let out = p.startsWith(home) ? "~" + p.slice(home.length) : p;
  if (out.length <= maxLen) return out;
  return "…" + out.slice(-(maxLen - 1));
}

// Exact pixel-art Dernon mascot (chamfered corners, side notches, dark eyes, 4 legs + top-right '+')
// Rendered via Unicode half-blocks (▀ / ▄ / █) with true-color FG+BG for crisp gapless pixels.
function pixelMascotLines() {
  const grid = [
    "..GGGGGGGGGG....G.",
    ".GGGGGGGGGGGG..GGG",
    ".GGGGGGGGGGGG...G.",
    "..GGEEGGEEGG......",
    ".GGGGGGGGGGGG.....",
    ".GGGGGGGGGGGG.....",
    ".GGGGGGGGGGGG.....",
    "..GGGGGGGGGG......",
    "...G.G..G.G.......",
    "...G.G..G.G.......",
  ];
  const fg = {
    G: NO_COLOR ? "" : "\x1b[38;2;15;163;132m",
    E: NO_COLOR ? "" : "\x1b[38;2;13;17;18m",
  };
  const bg = {
    G: NO_COLOR ? "" : "\x1b[48;2;15;163;132m",
    E: NO_COLOR ? "" : "\x1b[48;2;13;17;18m",
  };
  const rows = [];
  for (let r = 0; r < grid.length; r += 2) {
    const top = grid[r];
    const bot = grid[r + 1] || ".".repeat(top.length);
    let line = "";
    for (let c = 0; c < top.length; c++) {
      const t = top[c];
      const b = bot[c];
      if (t === "." && b === ".") {
        line += " ";
      } else if (t === b) {
        line += `${fg[t]}█${C.reset}`;
      } else if (t !== "." && b === ".") {
        line += `${fg[t]}▀${C.reset}`;
      } else if (t === "." && b !== ".") {
        line += `${fg[b]}▄${C.reset}`;
      } else {
        line += `${fg[t]}${bg[b]}▀${C.reset}`;
      }
    }
    rows.push(line);
  }
  return rows;
}

export function renderWelcomeBox({ cfg, cwd, recentSessions, memoryFile, cloudProject }) {
  const cols = Math.min(Math.max(process.stdout.columns || 86, 68), 96);
  const inner = cols - 2;
  const leftW = Math.max(30, Math.floor(inner * 0.44));
  const rightW = inner - leftW - 1;

  const userName = (cfg.userName || "Developer").split(/\s+/)[0];
  const mascot = pixelMascotLines();
  const modelLine = truncate(activeModelLabel(cfg), leftW - 4);
  const cwdLine = shortenPath(cwd, leftW - 4);
  const statusBits = [];
  if (cloudProject?.name) statusBits.push(`Brain: ${cloudProject.name}`);
  else if (memoryFile) statusBits.push(`Memory: ${memoryFile}`);
  if (cfg.planMode) statusBits.push("PLAN");
  const memLine = statusBits.length
    ? statusBits.join(" · ")
    : cfg.apiKey
      ? "Auto-Verify ON · Ready"
      : "Run /login to connect";

  const leftRows = [
    "",
    centerText(`${C.bold}${C.text}Welcome back ${userName}!${C.reset}`, leftW),
    "",
    centerText(mascot[0], leftW),
    centerText(mascot[1], leftW),
    centerText(mascot[2], leftW),
    centerText(mascot[3], leftW),
    centerText(mascot[4], leftW),
    "",
    centerText(`${C.muted}${modelLine}${C.reset}`, leftW),
    centerText(`${C.faint}${cwdLine}${C.reset}`, leftW),
    centerText(`${cfg.apiKey ? C.brandDim : C.amber}${truncate(memLine, leftW - 4)}${C.reset}`, leftW),
  ];

  // Right top: Recent activity
  const actRows = [` ${C.bold}${C.brandBright}Recent activity${C.reset}`];
  if (recentSessions && recentSessions.length) {
    for (const s of recentSessions.slice(0, 4)) {
      const ago = formatRelativeTime(s.updatedAt).padEnd(8);
      const title = truncate(s.title, Math.max(10, rightW - 12));
      actRows.push(` ${C.muted}${ago}${C.reset} ${C.text}${title}${C.reset}`);
    }
    actRows.push(` ${C.faint}... /resume for more${C.reset}`);
  } else {
    actRows.push(` ${C.muted}No recent sessions yet${C.reset}`);
    actRows.push(` ${C.faint}Checkpoints & auto-verify active${C.reset}`);
    actRows.push(` ${C.faint}automatically on every edit.${C.reset}`);
    actRows.push("");
    actRows.push("");
  }

  // Right bottom: What's new in v2.0
  const newsRows = [
    ` ${C.bold}${C.brandBright}What's new in v2.0${C.reset}`,
    ` ${C.text}/undo${C.muted}    instant checkpoint rollback${C.reset}`,
    ` ${C.text}/plan${C.muted}    safe plan mode & colored diff${C.reset}`,
    ` ${C.text}/voice${C.muted}   voice-to-code (AR/Darija/FR/EN)${C.reset}`,
    ` ${C.text}/project${C.muted} sync dernon.com Project Brain${C.reset}`,
  ];

  const dividerRight = `${C.border}${"┈".repeat(rightW)}${C.reset}`;
  const rightRows = [...actRows, dividerRight, ...newsRows];

  const totalRows = Math.max(leftRows.length, rightRows.length);
  while (leftRows.length < totalRows) leftRows.push("");
  while (rightRows.length < totalRows) rightRows.push("");

  const titleLabel = ` D-CODING v${VERSION} `;
  const topLeftDash = 3;
  const topRightDash = Math.max(2, inner - topLeftDash - titleLabel.length);
  const topLine =
    `${C.border}╭${"┄".repeat(topLeftDash)}${C.reset}` +
    `${C.bold}${C.brandBright}${titleLabel}${C.reset}` +
    `${C.border}${"┄".repeat(topRightDash)}╮${C.reset}`;
  const bottomLine = `${C.border}╰${"┄".repeat(inner)}╯${C.reset}`;

  const out = ["", topLine];
  for (let i = 0; i < totalRows; i++) {
    const l = padRight(leftRows[i], leftW);
    const r = padRight(rightRows[i], rightW);
    out.push(`${C.border}┆${C.reset}${l}${C.border}┆${C.reset}${r}${C.border}┆${C.reset}`);
  }
  out.push(bottomLine);
  out.push("");
  out.push(`${C.faint}${"─".repeat(cols)}${C.reset}`);
  return out.join("\n");
}

// Smooth terminal Braille spinner
export function startSpinner(label = "Thinking") {
  if (!process.stdout.isTTY) {
    process.stdout.write(`${C.muted}· ${label}…${C.reset}\n`);
    return {
      update() {},
      stop() {},
    };
  }
  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let idx = 0;
  let text = label;
  const t0 = Date.now();
  const draw = () => {
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    const line = `\r\x1b[2K${C.brand}${frames[idx % frames.length]}${C.reset} ${C.muted}${text}…${C.reset} ${C.faint}(${sec}s)${C.reset}`;
    process.stdout.write(line);
    idx++;
  };
  draw();
  const iv = setInterval(draw, 85);
  return {
    update(nextLabel) {
      text = nextLabel;
    },
    stop(finalLine = "") {
      clearInterval(iv);
      process.stdout.write("\r\x1b[2K");
      if (finalLine) process.stdout.write(finalLine + "\n");
    },
  };
}

// Claude-style 5-hour session + Weekly usage bars (zero raw token counts!)
export function renderUsageBars(quota) {
  if (!quota) return `${C.muted}Usage information unavailable.${C.reset}`;
  if (quota.unlimited) {
    return `\n${C.bold}${C.brandBright}Plan usage limits${C.reset}\n  ${C.green}Unlimited active${C.reset} ${C.muted}— no 5-hour or weekly caps.${C.reset}\n`;
  }
  const fmtReset = (ts) => {
    if (!ts || ts <= Date.now()) return "Starts when you send a message";
    const diff = Math.max(60000, ts - Date.now());
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    if (d > 0) return `Resets in ${d}d ${h}h`;
    return h > 0 ? `Resets in ${h}h ${m}m` : `Resets in ${m}m`;
  };
  const makeBar = (pct) => {
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    const width = 26;
    const filled = Math.round((p / 100) * width);
    const color = p >= 100 ? C.red : p >= 80 ? C.amber : C.brand;
    return `${color}${"█".repeat(filled)}${C.faint}${"░".repeat(width - filled)}${C.reset} ${C.bold}${p}%${C.reset} ${C.muted}used${C.reset}`;
  };
  return [
    "",
    `${C.bold}${C.brandBright}Plan usage limits${C.reset}`,
    `  ${C.text}Current session${C.reset} ${C.faint}(5-hour)${C.reset}  ${makeBar(quota.sessionPct)}  ${C.muted}${fmtReset(quota.sessionResetAt)}${C.reset}`,
    `  ${C.text}Weekly limits${C.reset}   ${C.faint}(7-day) ${C.reset}  ${makeBar(quota.weeklyPct)}  ${C.muted}${fmtReset(quota.weeklyResetAt)}${C.reset}`,
    "",
  ].join("\n");
}

// Upgraded colored unified diff preview with line numbers & +N/-M stats
export function renderDiff(filePath, oldText, newText) {
  const oldLines = String(oldText || "").split("\n");
  const newLines = String(newText || "").split("\n");

  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start++;
  let endOld = oldLines.length - 1;
  let endNew = newLines.length - 1;
  while (endOld >= start && endNew >= start && oldLines[endOld] === newLines[endNew]) {
    endOld--;
    endNew--;
  }

  const removedCount = Math.max(0, endOld - start + 1);
  const addedCount = Math.max(0, endNew - start + 1);
  const header =
    `${C.bold}${C.cyan}─── ${filePath}${C.reset} ` +
    `${C.green}+${addedCount}${C.reset} ${C.red}-${removedCount}${C.reset}`;
  const lines = [header];

  const ctxStart = Math.max(0, start - 2);
  const ctxEndOld = Math.min(oldLines.length - 1, endOld + 2);
  const ctxEndNew = Math.min(newLines.length - 1, endNew + 2);

  lines.push(`${C.faint}@@ -${ctxStart + 1},${Math.max(0, ctxEndOld - ctxStart + 1)} +${ctxStart + 1},${Math.max(0, ctxEndNew - ctxStart + 1)} @@${C.reset}`);

  const ln = (n) => String(n).padStart(4, " ");

  for (let i = ctxStart; i < start; i++) {
    lines.push(`${C.faint}${ln(i + 1)}   ${oldLines[i]}${C.reset}`);
  }
  const maxShow = 28;
  let shown = 0;
  for (let i = start; i <= endOld; i++) {
    if (shown++ < maxShow) lines.push(`${C.red}${ln(i + 1)} - ${oldLines[i]}${C.reset}`);
  }
  if (removedCount > maxShow) lines.push(`${C.faint}       … (${removedCount - maxShow} more removed lines)${C.reset}`);

  shown = 0;
  for (let i = start; i <= endNew; i++) {
    if (shown++ < maxShow) lines.push(`${C.green}${ln(i + 1)} + ${newLines[i]}${C.reset}`);
  }
  if (addedCount > maxShow) lines.push(`${C.faint}       … (${addedCount - maxShow} more added lines)${C.reset}`);

  for (let i = endNew + 1; i <= ctxEndNew; i++) {
    lines.push(`${C.faint}${ln(i + 1)}   ${newLines[i]}${C.reset}`);
  }
  return lines.join("\n");
}

// Clean terminal Markdown formatter (zero dependencies)
export function renderMarkdown(md) {
  const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let inCode = false;

  for (const raw of lines) {
    if (raw.trim().startsWith("```")) {
      if (!inCode) {
        const lang = raw.trim().slice(3).trim();
        inCode = true;
        out.push(`${C.faint}┌─ ${lang || "code"} ${"─".repeat(Math.max(4, 44 - (lang || "code").length))}${C.reset}`);
      } else {
        inCode = false;
        out.push(`${C.faint}└${"─".repeat(48)}${C.reset}`);
      }
      continue;
    }
    if (inCode) {
      out.push(`${C.faint}│${C.reset} ${C.cyan}${raw}${C.reset}`);
      continue;
    }

    let line = raw;
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      out.push(`${C.bold}${C.brandBright}${h[2]}${C.reset}`);
      continue;
    }
    line = line.replace(/`([^`]+)`/g, (_, code) => `${C.brandBright}${code}${C.reset}`);
    line = line.replace(/\*\*([^*]+)\*\*/g, (_, txt) => `${C.bold}${C.text}${txt}${C.reset}`);
    line = line.replace(/^(\s*)[-*]\s+/, `$1${C.brand}•${C.reset} `);
    out.push(line);
  }
  return out.join("\n");
}

export function renderToolBadge(name, summary) {
  return `${C.brand}●${C.reset} ${C.bold}${name}${C.reset}${summary ? `${C.muted}(${summary})${C.reset}` : ""}`;
}
