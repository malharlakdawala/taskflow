import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { once } from "node:events";
import { killTree } from "../src/kill.mjs";

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const gitBash = process.env.CLAUDE_CODE_GIT_BASH_PATH ?? "C:/Program Files/Git/bin/bash.exe";

// The parent must not be Node: Node on Windows kills its own children when it
// exits, which hides the bug. Git Bash does not, and neither does claude.exe.
test(
  "killTree ends the child and the processes it started (Windows)",
  { skip: process.platform !== "win32" || !existsSync(gitBash) },
  async () => {
    const child = spawn(
      gitBash,
      ["-c", `node -e "console.log(process.pid); setInterval(() => {}, 1000)" & wait`],
      { windowsHide: true }
    );
    const [chunk] = await once(child.stdout, "data");
    const grandchild = Number(String(chunk).trim());
    assert.ok(alive(grandchild), "grandchild should be running before the kill");

    try {
      const closed = once(child, "close");
      killTree(child);
      // With a plain child.kill() the grandchild keeps stdout open and
      // "close" never fires: the worker's queue would hang.
      await Promise.race([
        closed,
        new Promise((_, reject) => setTimeout(() => reject(new Error("close never fired")), 10_000)),
      ]);
      for (let i = 0; i < 20 && alive(grandchild); i++) await new Promise((r) => setTimeout(r, 100));
      assert.equal(alive(grandchild), false, "grandchild should be gone");
    } finally {
      if (alive(grandchild)) process.kill(grandchild);
      if (alive(child.pid)) process.kill(child.pid);
      child.stdout.destroy();
    }
  }
);

test("killTree does nothing for a process that already exited", async () => {
  const child = spawn(process.execPath, ["-e", "0"]);
  await once(child, "close");
  assert.doesNotThrow(() => killTree(child));
});
