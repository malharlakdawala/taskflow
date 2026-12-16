import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { exec } from "../src/exec.mjs";

const gitBash = process.env.CLAUDE_CODE_GIT_BASH_PATH ?? "C:/Program Files/Git/bin/bash.exe";
const shell = process.platform === "win32" ? gitBash : "/bin/sh";

test("exec returns the exit code and output", async () => {
  const result = await exec(process.execPath, ["-e", "console.log('hi'); process.exit(3)"]);
  assert.equal(result.code, 3);
  assert.equal(result.stdout.trim(), "hi");
  assert.equal(result.timedOut, false);
});

// The agent once left a background job running after it finished. That job
// kept stdout open, so "close" never fired and the run sat until the timeout.
test(
  "exec stops waiting soon after the child exits, even if a leftover process holds stdout",
  { skip: !existsSync(shell) },
  async () => {
    const started = Date.now();
    const result = await exec(
      shell,
      ["-c", `node -e "console.log('BG ' + process.pid); setTimeout(() => {}, 60000)" & sleep 1; echo done`],
      { timeoutMs: 30_000, exitGraceMs: 1_000 }
    );
    const leftover = Number(/BG (\d+)/.exec(result.stdout)?.[1]);
    try {
      assert.equal(result.timedOut, false);
      assert.equal(result.code, 0);
      assert.match(result.stdout, /done/);
      assert.ok(Date.now() - started < 10_000, `took ${Date.now() - started} ms`);
    } finally {
      if (leftover) {
        try {
          process.kill(leftover);
        } catch {}
      }
    }
  }
);
