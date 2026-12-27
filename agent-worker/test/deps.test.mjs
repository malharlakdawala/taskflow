import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { cacheKey, pickInstall, prepareDependencies, repoSlug } from "../src/deps.mjs";

test("pickInstall: needs package.json and a lockfile, honours a custom command", () => {
  assert.equal(pickInstall(["README.md"], null), null);
  assert.equal(pickInstall(["package.json"], null), null, "no lockfile, nothing reproducible to cache");
  assert.deepEqual(pickInstall(["package.json", "package-lock.json"], null), { lockfile: "package-lock.json", command: "npm ci" });
  assert.deepEqual(pickInstall(["package.json", "pnpm-lock.yaml"], ""), { lockfile: "pnpm-lock.yaml", command: "pnpm install --frozen-lockfile" });
  assert.equal(pickInstall(["package.json", "package-lock.json"], " npm ci --legacy-peer-deps ").command, "npm ci --legacy-peer-deps");
});

test("repoSlug is one safe directory name per repository", () => {
  assert.equal(repoSlug("https://github.com/Acme/Products.git"), "acme__products");
  assert.equal(repoSlug("https://github.com/acme/products/"), "acme__products");
  assert.equal(repoSlug("https://gitlab.com/a/b"), null);
  assert.equal(repoSlug("https://github.com/a/..%2f..%2fetc"), "a__..-2f..-2fetc");
});

test("cacheKey changes with the lockfile, the command, the node version and the platform", () => {
  const base = { lockfileContents: "L1", command: "npm ci", node: "v24", platform: "win32", arch: "x64" };
  assert.equal(cacheKey(base), cacheKey({ ...base }));
  for (const change of [{ lockfileContents: "L2" }, { command: "npm ci --x" }, { node: "v22" }, { platform: "linux" }, { arch: "arm64" }]) {
    assert.notEqual(cacheKey(base), cacheKey({ ...base, ...change }), JSON.stringify(change));
  }
});

/** A "repository" whose install is a script that counts how often it runs. */
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "deps-test-"));
  const cacheDir = path.join(root, "cache");
  const counter = path.join(root, "installs.txt");
  const installer = path.join(root, "install.mjs");
  await writeFile(installer, `import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
appendFileSync(${JSON.stringify(counter)}, "x");
if (process.env.FAIL_INSTALL) process.exit(3);
mkdirSync("node_modules/dep", { recursive: true });
writeFileSync("node_modules/dep/index.js", "module.exports = 1;");`);
  const clone = async (name, lock = "lock-1") => {
    const dir = path.join(root, name);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "package.json"), "{}");
    await writeFile(path.join(dir, "package-lock.json"), lock);
    return dir;
  };
  const installs = async () => (existsSync(counter) ? (await readFile(counter, "utf8")).length : 0);
  const prepare = (repoDir, extra = {}) =>
    prepareDependencies({ repoDir, repoUrl: "https://github.com/acme/products", installCommand: `node ${JSON.stringify(installer)}`, cacheDir, ...extra });
  return { root, cacheDir, clone, installs, prepare, cleanup: () => rm(root, { recursive: true, force: true }) };
}

test("first run installs and caches; the next run restores without installing", async () => {
  const f = await fixture();
  try {
    const a = await f.prepare(await f.clone("run-a"));
    assert.equal(a.state, "installed");
    assert.equal(await f.installs(), 1);

    const dirB = await f.clone("run-b");
    const b = await f.prepare(dirB);
    assert.equal(b.state, "restored");
    assert.equal(await f.installs(), 1, "no second install");
    assert.equal(await readFile(path.join(dirB, "node_modules/dep/index.js"), "utf8"), "module.exports = 1;");
  } finally {
    await f.cleanup();
  }
});

test("a run can change its node_modules without touching the cache", async () => {
  const f = await fixture();
  try {
    await f.prepare(await f.clone("run-a"));
    const dirB = await f.clone("run-b");
    await f.prepare(dirB);
    await writeFile(path.join(dirB, "node_modules/dep/index.js"), "tampered");
    await rm(path.join(dirB, "node_modules"), { recursive: true, force: true });

    const dirC = await f.clone("run-c");
    assert.equal((await f.prepare(dirC)).state, "restored");
    assert.equal(await readFile(path.join(dirC, "node_modules/dep/index.js"), "utf8"), "module.exports = 1;");
  } finally {
    await f.cleanup();
  }
});

test("a changed lockfile is a miss, and the old cache is pruned past two entries", async () => {
  const f = await fixture();
  try {
    for (const lock of ["lock-1", "lock-2", "lock-3"]) assert.equal((await f.prepare(await f.clone(`c-${lock}`, lock))).state, "installed");
    assert.equal(await f.installs(), 3);
    const kept = await readdir(path.join(f.cacheDir, "acme__products"));
    assert.equal(kept.length, 2, "only the two newest are kept");
  } finally {
    await f.cleanup();
  }
});

test("a failing install is reported, never cached, and leaves no half-installed node_modules", async () => {
  const f = await fixture();
  try {
    process.env.FAIL_INSTALL = "1";
    const dir = await f.clone("bad");
    const result = await f.prepare(dir);
    assert.equal(result.state, "failed");
    assert.match(result.detail, /exited 3/);
    assert.equal(existsSync(path.join(dir, "node_modules")), false);
    assert.equal(existsSync(path.join(f.cacheDir, "acme__products")), false, "nothing cached");
  } finally {
    delete process.env.FAIL_INSTALL;
    await f.cleanup();
  }
});

test("a repository with nothing to install, or a non-GitHub url, never reaches the installer", async () => {
  const f = await fixture();
  try {
    const empty = path.join(f.root, "empty");
    await mkdir(empty);
    assert.equal((await f.prepare(empty)).state, "none");
    assert.equal((await f.prepare(await f.clone("x"), { repoUrl: "https://example.com/a/b" })).state, "failed");
    assert.equal(await f.installs(), 0);
  } finally {
    await f.cleanup();
  }
});

import { buildPrompt } from "../src/prompt.mjs";

const job = {
  runId: "11111111-1111-1111-1111-111111111111",
  taskId: "22222222-2222-2222-2222-222222222222",
  taskUrl: "https://taskflow.example.com/tasks/22222222-2222-2222-2222-222222222222",
  mode: "FIX",
  project: { name: "Demo" },
  agent: { email: "agent@example.com" },
  repo: { url: "https://github.com/org/repo", baseBranch: "dev" },
};

test("the prompt tells the agent to skip the install only when the worker really did it", () => {
  for (const state of ["restored", "installed"]) assert.match(buildPrompt(job, [], { state }), /already installed in the clone by the worker/, state);
  for (const state of ["failed", "off", "none"]) {
    const prompt = buildPrompt(job, [], { state });
    assert.doesNotMatch(prompt, /already installed in the clone/, state);
    assert.match(prompt, /Run the install command from agent_settings/, state);
  }
  assert.match(buildPrompt(job), /Run the install command from agent_settings/, "default: nothing was prepared");
});
