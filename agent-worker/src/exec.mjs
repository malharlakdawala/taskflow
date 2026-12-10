import { spawn } from "node:child_process";
import { killTree } from "./kill.mjs";

/**
 * Runs a command and resolves with its exit code and output. Never rejects.
 *
 * "close" normally ends the wait, but it only fires once every process holding
 * the child's stdout/stderr has let go. A process the child left running in the
 * background (a dev server, a watch loop) can hold them open for good, even
 * though the child itself is done and its output is complete. So once the child
 * has exited, wait at most `exitGraceMs` for "close", then stop waiting.
 */
export function exec(command, args, { cwd, input, timeoutMs = 60_000, exitGraceMs = 10_000, shell = false } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: process.env, windowsHide: true, shell });
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const stopWaiting = (code) => {
      child.stdout.destroy();
      child.stderr.destroy();
      finish({ code, stdout, stderr, timedOut });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      setTimeout(() => killTree(child, { force: true }), 10_000).unref();
      // Last resort: if something outside the tree still holds the pipes,
      // "close" never comes. Stop waiting rather than hang the queue.
      setTimeout(() => stopWaiting(child.exitCode ?? -1), 20_000).unref();
    }, timeoutMs);

    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", (error) => {
      finish({ code: -1, stdout, stderr: stderr + String(error), timedOut });
    });
    child.on("exit", (code) => {
      setTimeout(() => stopWaiting(code ?? -1), exitGraceMs).unref();
    });
    child.on("close", (code) => {
      finish({ code: code ?? -1, stdout, stderr, timedOut });
    });

    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}
