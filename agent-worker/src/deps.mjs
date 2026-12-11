import { createHash } from "node:crypto";
import { cp, mkdir, readdir, readFile, rename, rm, stat, utimes } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { exec } from "./exec.mjs";

/**
 * A dependency cache for the agent's clones.
 *
 * Every run starts from a fresh clone, and installing from scratch was the
 * biggest cost of a run (about 7 of 17 minutes on the Windows VM). The worker
 * now installs once per repository and lockfile, keeps the result, and gives
 * each later run its own COPY of it, so a run can never change the cache.
 * A changed lockfile, install command, Node version or OS is a different key,
 * so a stale cache is never reused. Any failure here only means the agent
 * installs for itself, as before: the cache can slow a run down, never break it.
 */

const LOCKFILES = [
  { file: "package-lock.json", install: "npm ci" },
  { file: "pnpm-lock.yaml", install: "pnpm install --frozen-lockfile" },
  { file: "yarn.lock", install: "yarn install --frozen-lockfile" },
];

/** The lockfile and install command to use for a clone, or null when it has no dependencies to install. */
export function pickInstall(files, installCommand) {
  if (!files.includes("package.json")) return null;
  const lock = LOCKFILES.find((entry) => files.includes(entry.file));
  if (!lock) return null; // no lockfile, no reproducible install to cache
  return { lockfile: lock.file, command: installCommand?.trim() || lock.install };
}

/** One directory name per repository: owner__repo, lower case, safe on every filesystem. */
export function repoSlug(url) {
  const match = /github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url ?? "");
  if (!match) return null;
  return `${match[1]}__${match[2]}`.toLowerCase().replace(/[^a-z0-9_.-]/g, "-");
}

/** Same inputs, same key; any change to what the install depends on gives a new one. */
export function cacheKey({ lockfileContents, command, node = process.version, platform = process.platform, arch = process.arch }) {
  return createHash("sha256")
    .update([lockfileContents, command, node, platform, arch].join("\0"))
    .digest("hex")
    .slice(0, 24);
}

/** Copies a tree. robocopy on Windows (multi-threaded, an order of magnitude faster than a single-threaded copy of 50k files), fs.cp elsewhere. */
export async function copyTree(from, to) {
  if (process.platform === "win32") {
    const result = await exec("robocopy", [from, to, "/E", "/MT:32", "/R:1", "/W:1", "/NFL", "/NDL", "/NJH", "/NJS", "/NC", "/NS", "/NP"], { timeoutMs: 15 * 60_000 });
    // robocopy exits 0-7 for success (bit flags for what it copied), 8 and above for failure.
    if (result.code >= 0 && result.code < 8) return;
    throw new Error(`robocopy failed (${result.code}): ${result.stderr.slice(-300) || result.stdout.slice(-300)}`);
  }
  await cp(from, to, { recursive: true, verbatimSymlinks: true });
}

async function pruneOlder(repoCache, keep, keepMax = 2) {
  const entries = [];
  for (const name of await readdir(repoCache).catch(() => [])) {
    const info = await stat(path.join(repoCache, name)).catch(() => null);
    if (info?.isDirectory()) entries.push({ name, mtime: info.mtimeMs });
  }
  entries.sort((a, b) => b.mtime - a.mtime);
  for (const entry of entries.slice(keepMax)) {
    if (entry.name !== keep) await rm(path.join(repoCache, entry.name), { recursive: true, force: true });
  }
}

/**
 * Makes node_modules ready in `repoDir`.
 *
 * Returns { state, ms, detail }:
 *   "none"      the repository has nothing to install (or no lockfile)
 *   "restored"  copied from the cache
 *   "installed" installed now, and cached for next time
 *   "failed"    could not prepare it; the agent must install for itself
 */
export async function prepareDependencies({ repoDir, repoUrl, installCommand, cacheDir, installTimeoutMs = 25 * 60_000, log = () => {} }) {
  const started = Date.now();
  const done = (state, detail = "") => ({ state, ms: Date.now() - started, detail });
  try {
    const files = await readdir(repoDir);
    const pick = pickInstall(files, installCommand);
    if (!pick) return done("none");
    const slug = repoSlug(repoUrl);
    if (!slug) return done("failed", "not a GitHub repository URL");

    const key = cacheKey({ lockfileContents: await readFile(path.join(repoDir, pick.lockfile), "utf8"), command: pick.command });
    const repoCache = path.join(cacheDir, slug);
    const entry = path.join(repoCache, key);
    const target = path.join(repoDir, "node_modules");

    if (existsSync(path.join(entry, "node_modules"))) {
      await copyTree(path.join(entry, "node_modules"), target);
      const now = new Date();
      await utimes(entry, now, now).catch(() => {}); // most recently used survives pruning
      log(`dependencies restored from cache (${key})`);
      return done("restored", key);
    }

    const install = await exec(pick.command, [], { cwd: repoDir, timeoutMs: installTimeoutMs, shell: true });
    if (install.code !== 0 || install.timedOut) {
      await rm(target, { recursive: true, force: true }).catch(() => {});
      return done("failed", `${pick.command} ${install.timedOut ? "timed out" : `exited ${install.code}`}: ${install.stderr.slice(-300)}`);
    }

    // Cache the clean result before the agent touches anything. Written under a
    // temporary name and renamed, so a crash never leaves a half-copied cache.
    await mkdir(repoCache, { recursive: true });
    const temp = `${entry}.tmp-${process.pid}`;
    try {
      await rm(temp, { recursive: true, force: true });
      await copyTree(target, path.join(temp, "node_modules"));
      await rename(temp, entry);
      await pruneOlder(repoCache, key);
    } catch (error) {
      await rm(temp, { recursive: true, force: true }).catch(() => {});
      log(`could not cache dependencies: ${error.message}`);
    }
    log(`dependencies installed and cached (${key})`);
    return done("installed", key);
  } catch (error) {
    return done("failed", String(error?.message ?? error));
  }
}
