import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const VERSION = "2.0.0";
export const CONFIG_DIR = path.join(os.homedir(), ".dernon");
export const CONFIG_PATH = path.join(CONFIG_DIR, "config.json");
export const SESSIONS_DIR = path.join(CONFIG_DIR, "sessions");
export const PROJECTS_DIR = path.join(CONFIG_DIR, "projects");

export const DEFAULT_CLOUD_URL = "https://dernon.com/api/v1";

export const MODEL_TIERS = {
  lite: { id: "dernon-lite", label: "Dernon Lite · Fast" },
  core: { id: "dernon-core", label: "Dernon Core · Balanced" },
  max:  { id: "dernon-max",  label: "Dernon Max · Deep Reasoning" },
};

function ensureDirs() {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.mkdirSync(SESSIONS_DIR, { recursive: true, mode: 0o700 });
  fs.mkdirSync(PROJECTS_DIR, { recursive: true, mode: 0o700 });
}

export function loadConfig() {
  ensureDirs();
  const base = {
    apiUrl: process.env.DERNON_API_URL || DEFAULT_CLOUD_URL,
    apiKey: process.env.DERNON_API_KEY || "",
    tier: "core",
    userName: os.userInfo().username || "Developer",
    autoApproveEdits: false,
    autoVerify: true,
    planMode: false,
  };
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const saved = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
      Object.assign(base, saved);
    }
  } catch {}
  if (process.env.DERNON_API_KEY) base.apiKey = process.env.DERNON_API_KEY;
  if (process.env.DERNON_API_URL) base.apiUrl = process.env.DERNON_API_URL;
  return base;
}

export function saveConfig(cfg) {
  ensureDirs();
  const toWrite = {
    apiUrl: cfg.apiUrl || DEFAULT_CLOUD_URL,
    apiKey: cfg.apiKey || "",
    tier: cfg.tier || "core",
    userName: cfg.userName || os.userInfo().username || "Developer",
    autoApproveEdits: Boolean(cfg.autoApproveEdits),
    autoVerify: cfg.autoVerify !== false,
    planMode: Boolean(cfg.planMode),
  };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(toWrite, null, 2) + "\n", { mode: 0o600 });
  try {
    fs.chmodSync(CONFIG_PATH, 0o600);
  } catch {}
}

export function activeEndpoint(cfg) {
  const raw = cfg.apiUrl || DEFAULT_CLOUD_URL;
  const clean = raw.replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  if (clean.endsWith("/v1")) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

export function activeModelId(cfg) {
  return (MODEL_TIERS[cfg.tier] || MODEL_TIERS.core).id;
}

export function activeModelLabel(cfg) {
  return (MODEL_TIERS[cfg.tier] || MODEL_TIERS.core).label;
}

export function loadProjectMemory(cwd) {
  const names = ["DERNON.md", ".dernon.md", "CLAUDE.md"];
  for (const name of names) {
    const p = path.join(cwd, name);
    if (fs.existsSync(p)) {
      try {
        const text = fs.readFileSync(p, "utf8").trim().slice(0, 14000);
        if (text) return { file: name, text };
      } catch {}
    }
  }
  return null;
}

// ---- Cloud Project Brain Binding (per workspace directory) ----
function projectBindingPath(cwd) {
  ensureDirs();
  const hash = crypto.createHash("sha256").update(path.resolve(cwd)).digest("hex").slice(0, 16);
  return path.join(PROJECTS_DIR, `${hash}.json`);
}

export function loadBoundProject(cwd) {
  const p = projectBindingPath(cwd);
  if (!fs.existsSync(p)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(p, "utf8"));
    return data && data.id ? data : null;
  } catch {
    return null;
  }
}

export function saveBoundProject(cwd, project) {
  const p = projectBindingPath(cwd);
  if (!project) {
    try {
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {}
    return;
  }
  const clean = {
    id: String(project.id),
    name: String(project.name || "Project"),
    instructions: String(project.instructions || "").slice(0, 2000),
    notes: String(project.notes || "").slice(0, 16000),
    syncedAt: Date.now(),
  };
  fs.writeFileSync(p, JSON.stringify(clean, null, 2), { mode: 0o600 });
}

// ---- Session Persistence for Recent Activity & /resume ----
export function createSessionId() {
  return crypto.randomBytes(6).toString("hex");
}

export function saveSession(session) {
  ensureDirs();
  if (!session?.id || !session.messages?.length) return;
  const firstUser = session.messages.find((m) => m.role === "user");
  const title =
    session.title ||
    String(firstUser?.content || "Untitled session")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 44);
  const payload = {
    id: session.id,
    title,
    cwd: session.cwd,
    updatedAt: Date.now(),
    messages: session.messages.slice(-60),
  };
  const file = path.join(SESSIONS_DIR, `${session.id}.json`);
  try {
    fs.writeFileSync(file, JSON.stringify(payload, null, 2), { mode: 0o600 });
  } catch {}
}

export function listRecentSessions(limit = 8) {
  ensureDirs();
  try {
    const files = fs.readdirSync(SESSIONS_DIR).filter((f) => f.endsWith(".json"));
    const items = [];
    for (const f of files) {
      try {
        const data = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, f), "utf8"));
        if (data?.id) items.push(data);
      } catch {}
    }
    items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return items.slice(0, limit);
  } catch {
    return [];
  }
}

export function loadSessionById(id) {
  ensureDirs();
  const safe = String(id || "").replace(/[^a-zA-Z0-9_-]/g, "");
  const file = path.join(SESSIONS_DIR, `${safe}.json`);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function formatRelativeTime(ts) {
  const sec = Math.max(1, Math.floor((Date.now() - (ts || Date.now())) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  if (days < 7) return `${days}d ago`;
  return `${Math.floor(days / 7)}w ago`;
}
