import { spawn } from "node:child_process";

/**
 * Stops a child process and everything it started.
 *
 * On Windows, child.kill() ends only the process itself (claude.exe), not the
 * git, node or npm processes it launched. Those keep running, hold files in
 * the run's temp directory, and keep the child's stdout pipe open, so the
 * job's "close" event never fires. taskkill /T ends the whole tree. Console
 * programs without a window ignore a polite taskkill, so it is always /F.
 *
 * Elsewhere, signals behave as expected: SIGTERM first, SIGKILL if `force`.
 */
export function killTree(child, { force = false } = {}) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    // If taskkill itself cannot run, end at least the direct child.
    killer.on("error", () => child.kill());
  } else {
    child.kill(force ? "SIGKILL" : "SIGTERM");
  }
}
