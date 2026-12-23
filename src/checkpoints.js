import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { CONFIG_DIR } from "./config.js";

const CHECKPOINTS_ROOT = path.join(CONFIG_DIR, "checkpoints");
const MAX_CHECKPOINTS = 30;

function projectDir(cwd) {
  const hash = crypto.createHash("sha256").update(path.resolve(cwd)).digest("hex").slice(0, 16);
  const dir = path.join(CHECKPOINTS_ROOT, hash);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function beginCheckpoint(cwd, label = "") {
  return {
    id: `cp_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`,
    cwd: path.resolve(cwd),
    label: String(label || "Edit").replace(/\s+/g, " ").trim().slice(0, 80),
    createdAt: Date.now(),
    files: {}, // relPath -> { existed: boolean, content: string | null }
  };
}

export function recordFileBeforeEdit(cp, absPath, relPath) {
  if (!cp || !relPath) return;
  if (Object.prototype.hasOwnProperty.call(cp.files, relPath)) return; // preserve pre-turn state
  const existed = fs.existsSync(absPath);
  let content = null;
  if (existed) {
    try {
      const st = fs.statSync(absPath);
      if (st.size <= 1_500_000) {
        content = fs.readFileSync(absPath, "utf8");
      }
    } catch {}
  }
  cp.files[relPath] = { existed, content };
}

export function commitCheckpoint(cp) {
  if (!cp) return null;
  const touched = Object.keys(cp.files);
  if (!touched.length) return null;
  const dir = projectDir(cp.cwd);
  const file = path.join(dir, `${cp.id}.json`);
  try {
    fs.writeFileSync(file, JSON.stringify(cp, null, 2), { mode: 0o600 });
    pruneCheckpoints(dir);
    return { id: cp.id, files: touched, label: cp.label, createdAt: cp.createdAt };
  } catch {
    return null;
  }
}

function pruneCheckpoints(dir) {
  try {
    const entries = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => {
        const full = path.join(dir, f);
        try {
          const data = JSON.parse(fs.readFileSync(full, "utf8"));
          return { full, createdAt: data.createdAt || 0 };
        } catch {
          return { full, createdAt: 0 };
        }
      })
      .sort((a, b) => b.createdAt - a.createdAt);
    for (const old of entries.slice(MAX_CHECKPOINTS)) {
      try {
        fs.unlinkSync(old.full);
      } catch {}
    }
  } catch {}
}

export function listCheckpoints(cwd, limit = 10) {
  const dir = projectDir(cwd);
  const items = [];
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".json")) continue;
      try {
        const data = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
        if (data?.id) {
          items.push({
            id: data.id,
            label: data.label || "Edit",
            createdAt: data.createdAt || 0,
            files: Object.keys(data.files || {}),
          });
        }
      } catch {}
    }
  } catch {}
  items.sort((a, b) => b.createdAt - a.createdAt);
  return items.slice(0, limit);
}

export function undoCheckpoint(cwd, targetId = "") {
  const dir = projectDir(cwd);
  const list = listCheckpoints(cwd, MAX_CHECKPOINTS);
  if (!list.length) return { ok: false, error: "No checkpoints found for this project." };

  const chosen = targetId ? list.find((c) => c.id === targetId || c.id.endsWith(targetId)) : list[0];
  if (!chosen) return { ok: false, error: `Checkpoint not found: ${targetId}` };

  const fullFile = path.join(dir, `${chosen.id}.json`);
  let cp;
  try {
    cp = JSON.parse(fs.readFileSync(fullFile, "utf8"));
  } catch {
    return { ok: false, error: "Could not read checkpoint data." };
  }

  const root = path.resolve(cwd);
  const restored = [];
  const removed = [];

  for (const [relPath, snap] of Object.entries(cp.files || {})) {
    const abs = path.resolve(root, relPath);
    if (abs !== root && !abs.startsWith(root + path.sep)) continue;
    if (snap.existed) {
      if (typeof snap.content === "string") {
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, snap.content, "utf8");
        restored.push(relPath);
      }
    } else {
      if (fs.existsSync(abs)) {
        try {
          fs.unlinkSync(abs);
          removed.push(relPath);
        } catch {}
      }
    }
  }

  try {
    fs.unlinkSync(fullFile);
  } catch {}

  return {
    ok: true,
    id: chosen.id,
    label: cp.label,
    restored,
    removed,
  };
}
