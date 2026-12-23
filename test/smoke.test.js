import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { renderWelcomeBox, renderDiff, renderMarkdown, stripAnsi } from "../src/ui.js";
import { executeTool } from "../src/tools.js";
import { runAgentTurn } from "../src/agent.js";

// 1. TUI welcome box & pixel mascot render cleanly
const box = renderWelcomeBox({
  cfg: { userName: "Drif", mode: "cloud", tier: "core", apiKey: "dn_live_test" },
  cwd: "/workspace/my-app",
  recentSessions: [{ title: "Added live voice", updatedAt: Date.now() - 120_000 }],
  memoryFile: "DERNON.md",
});
const plainBox = stripAnsi(box);
assert.ok(plainBox.includes("Dernon Code v1.0.0"), "Header version missing");
assert.ok(plainBox.includes("Welcome back Drif!"), "Welcome greeting missing");
assert.ok(plainBox.includes("Recent activity"), "Recent activity section missing");
assert.ok(plainBox.includes("What's new"), "What's new section missing");
assert.ok(plainBox.includes("Added live voice"), "Recent session title missing");

// 2. Diff & Markdown rendering
const diff = stripAnsi(renderDiff("app.js", "const a = 1;\n", "const a = 2;\n"));
assert.ok(diff.includes("- const a = 1;") && diff.includes("+ const a = 2;"), "Diff formatting failed");
const md = stripAnsi(renderMarkdown("## Hello\n- **Bold** `code`\n```js\nconsole.log(1);\n```"));
assert.ok(md.includes("Hello") && md.includes("console.log(1);"), "Markdown formatting failed");

// 3. Tools + path-escape security check in isolated temp workspace
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dernon-code-test-"));
const cfg = { autoApproveEdits: true };
const askConfirm = async () => "y";

await executeTool("write_file", { path: "hello.txt", content: "Hello world\nLine two\n" }, { cwd: tmp, cfg, askConfirm });
const readOut = await executeTool("read_file", { path: "hello.txt" }, { cwd: tmp, cfg, askConfirm });
assert.ok(readOut.includes("1: Hello world"), "read_file failed");

await executeTool("edit_file", { path: "hello.txt", old_text: "world", new_text: "Dernon" }, { cwd: tmp, cfg, askConfirm });
const searchOut = await executeTool("search_files", { query: "Dernon" }, { cwd: tmp, cfg, askConfirm });
assert.ok(searchOut.includes("hello.txt:1: Hello Dernon"), "search_files/edit_file failed");

let blocked = false;
try {
  await executeTool("read_file", { path: "../../etc/passwd" }, { cwd: tmp, cfg, askConfirm });
} catch {
  blocked = true;
}
assert.ok(blocked, "Path traversal protection failed");

// 4. End-to-end Agent Loop against local mock OpenAI server (tool call -> final reply)
let callCount = 0;
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    callCount++;
    res.setHeader("content-type", "application/json");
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
                    id: "call_1",
                    type: "function",
                    function: { name: "read_file", arguments: JSON.stringify({ path: "hello.txt" }) },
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
                content: "The file says **Hello Dernon**.",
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
  cfg: { apiUrl: `http://127.0.0.1:${port}/v1`, apiKey: "dn_live_testkey", tier: "core", autoApproveEdits: true },
  cwd: tmp,
  session: { id: "test", cwd: tmp, title: "", messages: [] },
};

await runAgentTurn("What does hello.txt say?", state, { askConfirm });
server.close();
fs.rmSync(tmp, { recursive: true, force: true });

assert.equal(callCount, 2, "Agent should complete tool call + final answer in 2 turns");
assert.ok(state.session.messages.at(-1)?.content.includes("Hello Dernon"), "Final agent response missing");

console.log("\nALL DERNON CODE SMOKE TESTS PASSED!");
console.log(box);
