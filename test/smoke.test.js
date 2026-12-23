import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { renderWelcomeBox, renderDiff, renderMarkdown, renderUsageBars, stripAnsi } from "../src/ui.js";
import { executeTool } from "../src/tools.js";
import { runAgentTurn } from "../src/agent.js";
import { beginCheckpoint, commitCheckpoint, listCheckpoints, undoCheckpoint } from "../src/checkpoints.js";
import { verifyFile } from "../src/verify.js";
import { loadCustomCommands, expandCustomCommand } from "../src/commands.js";

// 1. TUI welcome box v2.0.0 & usage bars (zero raw token counts)
const box = renderWelcomeBox({
  cfg: { userName: "Drif", tier: "core", apiKey: "dn_live_test" },
  cwd: "/workspace/my-app",
  recentSessions: [{ title: "Added live voice", updatedAt: Date.now() - 120_000 }],
  memoryFile: "DERNON.md",
  cloudProject: { id: "p1", name: "Dernon Web" },
});
const plainBox = stripAnsi(box);
assert.ok(plainBox.includes("D-CODING v2.0.0"), "Header version 2.0.0 missing");
assert.ok(plainBox.includes("Welcome back Drif!"), "Welcome greeting missing");
assert.ok(plainBox.includes("Brain: Dernon Web"), "Cloud Project Brain indicator missing");
assert.ok(plainBox.includes("/undo"), "v2 /undo highlight missing");

const bars = stripAnsi(
  renderUsageBars({
    unlimited: false,
    sessionPct: 24,
    sessionResetAt: Date.now() + 3 * 3600 * 1000,
    weeklyPct: 12,
    weeklyResetAt: Date.now() + 5 * 86400 * 1000,
  })
);
assert.ok(bars.includes("Current session") && bars.includes("24% used"), "5-hour session bar missing");
assert.ok(bars.includes("Weekly limits") && bars.includes("12% used"), "Weekly bar missing");

// 2. Upgraded Diff & Markdown rendering
const diff = stripAnsi(renderDiff("app.js", "const a = 1;\n", "const a = 2;\n"));
assert.ok(diff.includes("+1 -1") && diff.includes("- const a = 1;") && diff.includes("+ const a = 2;"), "Diff formatting failed");
const md = stripAnsi(renderMarkdown("## Hello\n- **Bold** `code`\n```js\nconsole.log(1);\n```"));
assert.ok(md.includes("Hello") && md.includes("console.log(1);"), "Markdown formatting failed");

// 3. Tools + Checkpoints /undo + Auto-Verify + Plan Mode + Custom Commands in isolated temp workspace
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "d-coding-v2-test-"));
const cfg = { autoApproveEdits: true, autoVerify: true };
const askConfirm = async () => "y";

// 3a. Plan mode blocks writes
const blockedPlan = await executeTool("write_file", { path: "blocked.js", content: "1" }, { cwd: tmp, cfg, askConfirm, planMode: true, silent: true });
assert.ok(blockedPlan.includes("Plan Mode"), "Plan mode should block write_file");
assert.ok(!fs.existsSync(path.join(tmp, "blocked.js")), "blocked.js should not exist");

// 3b. Write valid JS + Auto-Verify passes + Checkpoint saved
const cp1 = beginCheckpoint(tmp, "Create demo.js");
const wRes = await executeTool("write_file", { path: "demo.js", content: "export const x = 42;\n" }, { cwd: tmp, cfg, askConfirm, checkpoint: cp1, silent: true });
assert.ok(wRes.includes("Auto-verify node --check: Syntax OK"), "JS auto-verify failed");
commitCheckpoint(cp1);

// 3c. Edit with broken JS -> Auto-Verify catches error immediately
const cp2 = beginCheckpoint(tmp, "Break demo.js");
const badRes = await executeTool("edit_file", { path: "demo.js", old_text: "42;", new_text: "(((" }, { cwd: tmp, cfg, askConfirm, checkpoint: cp2, silent: true });
assert.ok(badRes.includes("AUTO-VERIFY FAILED"), "Auto-verify should catch JS syntax error");
commitCheckpoint(cp2);

// 3d. Instant /undo reverts cp2 -> demo.js restored to valid code!
const cps = listCheckpoints(tmp);
assert.ok(cps.length >= 2, "Should have at least 2 checkpoints");
const undo1 = undoCheckpoint(tmp);
assert.ok(undo1.ok && undo1.restored.includes("demo.js"), "Undo cp2 failed");
assert.equal(fs.readFileSync(path.join(tmp, "demo.js"), "utf8"), "export const x = 42;\n", "demo.js content not restored");

// 3e. Second /undo reverts cp1 -> deletes newly created demo.js!
const undo2 = undoCheckpoint(tmp);
assert.ok(undo2.ok && undo2.removed.includes("demo.js"), "Undo cp1 should delete created file");
assert.ok(!fs.existsSync(path.join(tmp, "demo.js")), "demo.js should be deleted after second undo");

// 3f. HTML/RTL + CSS + JSON verifier checks
const htmlPath = path.join(tmp, "index.html");
fs.writeFileSync(htmlPath, "<html><body>مرحبا بالعالم<div id='a'></div><div id='a'></div></body></html>");
const htmlCheck = verifyFile(tmp, htmlPath, "index.html");
assert.equal(htmlCheck.ok, false, "Duplicate IDs in HTML should fail web-audit");
assert.ok(htmlCheck.warnings.some((w) => w.includes("RTL") || w.includes("dir=")), "RTL hint should trigger for Arabic HTML without dir");

// 3g. Custom .dernon/commands/*.md
fs.mkdirSync(path.join(tmp, ".dernon", "commands"), { recursive: true });
fs.writeFileSync(path.join(tmp, ".dernon", "commands", "audit.md"), "# Security audit\nCheck $ARGUMENTS thoroughly.");
const customCmds = loadCustomCommands(tmp);
assert.ok(customCmds.has("audit"), "Custom command /audit should load");
assert.ok(expandCustomCommand(customCmds.get("audit"), "src/api.js").includes("src/api.js"), "$ARGUMENTS expansion failed");

// 3h. Path traversal protection
let blocked = false;
try {
  await executeTool("read_file", { path: "../../etc/passwd" }, { cwd: tmp, cfg, askConfirm, silent: true });
} catch {
  blocked = true;
}
assert.ok(blocked, "Path traversal protection failed");

// 4. End-to-end Agent Loop + Parallel Sub-Agents against local mock OpenAI server
fs.writeFileSync(path.join(tmp, "hello.txt"), "Hello Dernon v2\n");
let callCount = 0;
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    callCount++;
    const parsed = JSON.parse(body || "{}");
    const isSub = String(parsed.messages?.[0]?.content || "").includes("SUB-AGENT RESEARCH MODE");
    res.setHeader("content-type", "application/json");
    if (isSub) {
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Sub-agent checked workspace OK." } }] }));
      return;
    }
    if (callCount === 1) {
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content: "",
                tool_calls: [
                  {
                    id: "call_sub",
                    type: "function",
                    function: {
                      name: "spawn_subagents",
                      arguments: JSON.stringify({ tasks: ["Check frontend", "Check backend"] }),
                    },
                  },
                ],
              },
            },
          ],
        })
      );
    } else {
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content: "Both parallel sub-agents completed cleanly.",
              },
            },
          ],
        })
      );
    }
  });
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const port = server.address().port;

const state = {
  cfg: { apiUrl: `http://127.0.0.1:${port}/v1`, apiKey: "dn_live_testkey", tier: "core", autoApproveEdits: true, autoVerify: true },
  cwd: tmp,
  session: { id: "test-v2", cwd: tmp, title: "", messages: [] },
};

await runAgentTurn("Run parallel audit", state, { askConfirm });
server.close();
fs.rmSync(tmp, { recursive: true, force: true });

assert.equal(callCount, 4, "Expected 1 parent tool call + 2 parallel sub-agents + 1 final parent reply");
assert.ok(state.session.messages.at(-1)?.content.includes("parallel sub-agents"), "Final agent response missing");

console.log("\nALL D-CODING v2.0.0 SMOKE TESTS PASSED!");
console.log(box);
