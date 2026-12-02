import { PrismaClient } from "@/generated/prisma/client";
import { PrismaD1 } from "@prisma/adapter-d1";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { D1Database } from "@cloudflare/workers-types";

/**
 * TaskFlow's data lives in Cloudflare D1, reached through the `DB` binding in
 * wrangler.jsonc. On a Worker that binding comes with the request; under
 * `next dev`, initOpenNextCloudflareForDev (next.config.ts) provides a local
 * D1 with the same name.
 *
 * A client is created per request and cached on its ExecutionContext: a
 * binding belongs to one request, and building the client is cheap — there's
 * no connection to open, unlike the old Postgres setup.
 */
type RequestContext = { env: { DB?: D1Database }; ctx: object };

const perRequest = new WeakMap<object, PrismaClient>();

function getPrismaClient(): PrismaClient {
  let context: RequestContext;
  try {
    context = getCloudflareContext() as unknown as RequestContext;
  } catch {
    throw new Error(
      "No Cloudflare context: TaskFlow's database is Cloudflare D1, which is only " +
        "reachable on Workers (`npm run cf:preview`/`cf:deploy`) or under `next dev`."
    );
  }
  const db = context.env.DB;
  if (!db) {
    throw new Error("The D1 binding `DB` is missing — check d1_databases in wrangler.jsonc.");
  }
  let client = perRequest.get(context.ctx);
  if (!client) {
    client = new PrismaClient({ adapter: new PrismaD1(db) });
    perRequest.set(context.ctx, client);
  }
  return client;
}

/**
 * Lazy so `next build`, which imports every route module, doesn't need a
 * database binding.
 */
export const prisma = new Proxy({} as PrismaClient, {
  get(_target, property) {
    const client = getPrismaClient();
    const value = Reflect.get(client, property);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
