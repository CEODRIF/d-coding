import fs from "node:fs";
import path from "node:path";
import { execFileSync, execSync } from "node:child_process";

function auditHtml(content, relPath) {
  const issues = [];
  const warnings = [];
  const s = String(content || "");

  // Check duplicate IDs
  const idRe = /\bid\s*=\s*["']([^"']+)["']/gi;
  const seen = new Map();
  let m;
  while ((m = idRe.exec(s)) !== null) {
    const id = m[1];
    seen.set(id, (seen.get(id) || 0) + 1);
  }
  const dupIds = [...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k);
  if (dupIds.length) {
    issues.push(`Duplicate HTML id(s): ${dupIds.slice(0, 5).join(", ")}`);
  }

  // Unclosed <script> or <style> tags
  const scriptOpens = (s.match(/<script\b[^>]*>/gi) || []).length;
  const scriptCloses = (s.match(/<\/script>/gi) || []).length;
  if (scriptOpens !== scriptCloses) {
    issues.push(`Mismatched <script> tags (${scriptOpens} open, ${scriptCloses} close)`);
  }
  const styleOpens = (s.match(/<style\b[^>]*>/gi) || []).length;
  const styleCloses = (s.match(/<\/style>/gi) || []).length;
  if (styleOpens !== styleCloses) {
    issues.push(`Mismatched <style> tags (${styleOpens} open, ${styleCloses} close)`);
  }

  // Check inline JS syntax if small full document
  const inlineJsRe = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let jm;
  while ((jm = inlineJsRe.exec(s)) !== null) {
    const code = jm[1].trim();
    if (!code) continue;
    try {
      new Function(code);
    } catch (e) {
      issues.push(`Inline <script> syntax error in ${relPath}: ${e.message}`);
    }
  }

  // Full HTML document checks (viewport + RTL hint for Arabic content)
  if (/<html\b/i.test(s)) {
    if (!/name\s*=\s*["']viewport["']/i.test(s)) {
      warnings.push("Missing <meta name=\"viewport\"> for mobile responsiveness");
    }
    const hasArabic = /[\u0600-\u06FF]{4,}/.test(s);
    const hasDir = /\bdir\s*=\s*["'](rtl|auto)["']/i.test(s);
    if (hasArabic && !hasDir) {
      warnings.push("Arabic text detected without dir=\"rtl\" or dir=\"auto\"");
    }
  }

  return { issues, warnings };
}

function auditCss(content) {
  // Strip strings and comments before checking brace balance
  const cleaned = String(content || "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(["'])(?:\\.|(?!\1).)*\1/g, "");
  let depth = 0;
  for (const ch of cleaned) {
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    if (depth < 0) return { issues: ["Unexpected closing '}' in CSS"], warnings: [] };
  }
  if (depth !== 0) {
    return { issues: [`Unbalanced CSS braces (${depth} unclosed '{')`], warnings: [] };
  }
  return { issues: [], warnings: [] };
}

export function verifyFile(cwd, absPath, relPath) {
  const ext = path.extname(absPath).toLowerCase();
  if (!fs.existsSync(absPath)) return { ok: true, summary: "" };

  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") {
    try {
      const code = fs.readFileSync(absPath, "utf8");
      const isEsm = ext === ".mjs" || (ext === ".js" && /^\s*(import|export)\b/m.test(code));
      const checkArgs = isEsm ? ["--input-type=module", "--check"] : ["--check"];
      execFileSync(process.execPath, checkArgs, {
        cwd,
        input: code,
        encoding: "utf8",
        timeout: 8000,
        stdio: ["pipe", "pipe", "pipe"],
      });
      return { ok: true, checker: "node --check", summary: "Syntax OK" };
    } catch (e) {
      const msg = String(e.stderr || e.message || "Syntax error").trim().slice(0, 600);
      return { ok: false, checker: "node --check", error: msg };
    }
  }

  if (ext === ".json") {
    try {
      JSON.parse(fs.readFileSync(absPath, "utf8"));
      return { ok: true, checker: "json", summary: "Valid JSON" };
    } catch (e) {
      return { ok: false, checker: "json", error: `Invalid JSON: ${e.message}` };
    }
  }

  if (ext === ".py") {
    try {
      execFileSync("python3", ["-m", "py_compile", absPath], {
        cwd,
        encoding: "utf8",
        timeout: 8000,
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { ok: true, checker: "py_compile", summary: "Python syntax OK" };
    } catch (e) {
      if (e.code === "ENOENT") return { ok: true, summary: "" };
      const msg = String(e.stderr || e.message || "Python syntax error").trim().slice(0, 600);
      return { ok: false, checker: "py_compile", error: msg };
    }
  }

  if (ext === ".html" || ext === ".htm") {
    const content = fs.readFileSync(absPath, "utf8");
    const { issues, warnings } = auditHtml(content, relPath);
    if (issues.length) {
      return { ok: false, checker: "web-audit", error: issues.join("; "), warnings };
    }
    return {
      ok: true,
      checker: "web-audit",
      summary: warnings.length ? `HTML OK (${warnings.join("; ")})` : "HTML & RTL OK",
      warnings,
    };
  }

  if (ext === ".css") {
    const content = fs.readFileSync(absPath, "utf8");
    const { issues } = auditCss(content);
    if (issues.length) return { ok: false, checker: "css-audit", error: issues.join("; ") };
    return { ok: true, checker: "css-audit", summary: "CSS braces OK" };
  }

  return { ok: true, summary: "" };
}

export function runProjectCheck(cwd) {
  const results = [];
  const pkgPath = path.join(cwd, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      if (pkg.scripts?.test && !pkg.scripts.test.includes("no test specified")) {
        try {
          const out = execSync("npm test", { cwd, encoding: "utf8", timeout: 45000, stdio: ["ignore", "pipe", "pipe"] });
          results.push({ name: "npm test", ok: true, output: out.trim().slice(0, 500) });
        } catch (e) {
          results.push({
            name: "npm test",
            ok: false,
            output: `${e.stdout || ""}\n${e.stderr || e.message}`.trim().slice(0, 900),
          });
        }
      }
      if (pkg.scripts?.typecheck) {
        try {
          const out = execSync("npm run typecheck", { cwd, encoding: "utf8", timeout: 45000, stdio: ["ignore", "pipe", "pipe"] });
          results.push({ name: "typecheck", ok: true, output: out.trim().slice(0, 500) });
        } catch (e) {
          results.push({
            name: "typecheck",
            ok: false,
            output: `${e.stdout || ""}\n${e.stderr || e.message}`.trim().slice(0, 900),
          });
        }
      }
    } catch (e) {
      results.push({ name: "package.json", ok: false, output: `Invalid JSON: ${e.message}` });
    }
  }
  if (!results.length) {
    // Fallback quick check on root source files
    try {
      const entries = fs.readdirSync(cwd).slice(0, 25);
      let checked = 0;
      const errs = [];
      for (const name of entries) {
        const full = path.join(cwd, name);
        try {
          if (!fs.statSync(full).isFile()) continue;
        } catch {
          continue;
        }
        const v = verifyFile(cwd, full, name);
        if (v.checker) checked++;
        if (!v.ok) errs.push(`${name}: ${v.error}`);
      }
      results.push({
        name: `static scan (${checked} files)`,
        ok: errs.length === 0,
        output: errs.length ? errs.join("\n") : "All checked files passed.",
      });
    } catch {}
  }
  return results;
}
