// Works around a @prisma/adapter-d1 bug (7.10.x): for a query that returns no
// rows, the adapter discards the column names D1 gave it. Prisma splits a
// relation lookup over many rows into chunks of D1's 100-parameter limit and
// merges them using the first chunk's columns — so when that first chunk is
// empty (e.g. the first ~100 tasks have no project), every later row comes back
// as {"undefined": …} and the query fails with "Missing data field".
//
// Runs from postinstall. Idempotent; a no-op once the adapter is fixed upstream.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "node_modules", "@prisma", "adapter-d1", "dist");
const files = ["index-workerd.mjs", "index-workerd.js", "index-node.mjs", "index-node.js"];

const BROKEN = `    if (results.length === 0) {
      return {
        columnNames: [],
        columnTypes: [],
        rows: []
      };
    }`;
const FIXED = `    if (results.length === 0) {
      // patched by scripts/patch-prisma-d1.mjs: keep D1's column names.
      const names = Array.isArray(columnNames) ? columnNames : [];
      return {
        columnNames: names,
        columnTypes: Object.values(getColumnTypes(names, [])),
        rows: []
      };
    }`;

let patched = 0;
for (const file of files) {
  const path = join(dist, file);
  if (!existsSync(path)) continue;
  const source = readFileSync(path, "utf8").replace(/\r\n/g, "\n");
  if (!source.includes(BROKEN)) continue;
  writeFileSync(path, source.split(BROKEN).join(FIXED));
  patched++;
}
console.log(`patch-prisma-d1: patched ${patched} file(s)`);
