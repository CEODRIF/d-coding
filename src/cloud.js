import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { DEFAULT_CLOUD_URL } from "./config.js";

export function cloudBaseOrigin(cfg) {
  const raw = String(cfg?.apiUrl || DEFAULT_CLOUD_URL).trim();
  try {
    const u = new URL(raw);
    return u.origin;
  } catch {
    return "https://dernon.com";
  }
}

export function v1BaseUrl(cfg) {
  const raw = String(cfg?.apiUrl || DEFAULT_CLOUD_URL).replace(/\/+$/, "");
  if (raw.endsWith("/chat/completions")) return raw.replace(/\/chat\/completions$/, "");
  if (raw.endsWith("/v1")) return raw;
  return `${raw}/v1`;
}

export function openBrowser(url) {
  try {
    const plat = process.platform;
    let cmd;
    let args;
    if (plat === "darwin") {
      cmd = "open";
      args = [url];
    } else if (plat === "win32") {
      cmd = "cmd";
      args = ["/c", "start", "", url];
    } else {
      cmd = "xdg-open";
      args = [url];
    }
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

export async function startBrowserLogin(cfg) {
  const origin = cloudBaseOrigin(cfg);
  const res = await fetch(`${origin}/api/cli/auth/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.deviceCode) {
    throw new Error(data.error || `Could not start browser login (HTTP ${res.status})`);
  }
  return data;
}

export async function pollBrowserLogin(cfg, deviceCode, timeoutMs = 180_000) {
  const origin = cloudBaseOrigin(cfg);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const res = await fetch(`${origin}/api/cli/auth/poll?device=${encodeURIComponent(deviceCode)}`);
      const data = await res.json().catch(() => ({}));
      if (data.status === "approved" && data.apiKey) {
        return { ok: true, apiKey: data.apiKey, userName: data.userName, email: data.email };
      }
      if (data.status === "expired" || data.status === "invalid") {
        return { ok: false, error: "Authorization expired. Run /login again." };
      }
    } catch {}
  }
  return { ok: false, error: "Timed out waiting for browser authorization." };
}

export async function fetchCloudProjects(cfg) {
  if (!cfg.apiKey) throw new Error("Not logged in. Run /login first.");
  const res = await fetch(`${v1BaseUrl(cfg)}/projects`, {
    headers: { authorization: `Bearer ${cfg.apiKey}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || data?.error || `HTTP ${res.status}`);
  return Array.isArray(data.projects) ? data.projects : [];
}

export async function fetchCloudUsage(cfg) {
  if (!cfg.apiKey) throw new Error("Not logged in. Run /login first.");
  const res = await fetch(`${v1BaseUrl(cfg)}/usage`, {
    headers: { authorization: `Bearer ${cfg.apiKey}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || data?.error || `HTTP ${res.status}`);
  return data.quota || null;
}

export async function transcribeAudioFile(cfg, filePath, lang = "auto") {
  if (!cfg.apiKey) throw new Error("Not logged in. Run /login first.");
  if (!fs.existsSync(filePath)) throw new Error(`Audio file not found: ${filePath}`);
  const buf = fs.readFileSync(filePath);
  if (buf.length < 64) throw new Error("Audio recording is too short.");
  if (buf.length > 8 * 1024 * 1024) throw new Error("Audio file is too large (max 8 MB).");
  const res = await fetch(`${v1BaseUrl(cfg)}/audio/transcribe`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({ audio: buf.toString("base64"), lang }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || data?.error || `Transcription failed (HTTP ${res.status})`);
  return { text: String(data.text || "").trim(), language: data.language || "" };
}

function hasBin(bin) {
  try {
    const r = spawnSync(process.platform === "win32" ? "where" : "which", [bin], { stdio: "ignore" });
    return r.status === 0;
  } catch {
    return false;
  }
}

export async function recordMicWav(ask) {
  const tmpFile = path.join(os.tmpdir(), `dcoding-voice-${Date.now()}.wav`);
  let cmd = null;
  let args = null;

  if (hasBin("rec")) {
    cmd = "rec";
    args = ["-q", "-c", "1", "-r", "16000", "-b", "16", tmpFile];
  } else if (hasBin("arecord")) {
    cmd = "arecord";
    args = ["-q", "-f", "S16_LE", "-r", "16000", "-c", "1", tmpFile];
  } else if (hasBin("ffmpeg")) {
    cmd = "ffmpeg";
    if (process.platform === "darwin") {
      args = ["-loglevel", "error", "-f", "avfoundation", "-i", ":0", "-ar", "16000", "-ac", "1", "-y", tmpFile];
    } else if (process.platform === "win32") {
      args = ["-loglevel", "error", "-f", "dshow", "-i", "audio=default", "-ar", "16000", "-ac", "1", "-y", tmpFile];
    } else {
      args = ["-loglevel", "error", "-f", "pulse", "-i", "default", "-ar", "16000", "-ac", "1", "-y", tmpFile];
    }
  } else {
    throw new Error(
      "No microphone recorder found (install 'sox', 'alsa-utils', or 'ffmpeg') — or pass an audio file directly: /voice note.m4a"
    );
  }

  const proc = spawn(cmd, args, { stdio: "ignore" });
  await ask("Recording… speak in Arabic, Darija, French, or English, then press Enter to send: ");
  try {
    proc.kill("SIGINT");
  } catch {}
  await new Promise((r) => setTimeout(r, 350));
  if (!fs.existsSync(tmpFile) || fs.statSync(tmpFile).size < 256) {
    throw new Error("No audio captured. Check microphone permissions or pass an audio file: /voice clip.wav");
  }
  return tmpFile;
}
