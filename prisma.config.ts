import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    // The app talks to D1 through the binding (src/lib/prisma.ts). The CLI only
    // needs a SQLite URL for `prisma migrate diff`; this file is never deployed.
    url: "file:./prisma/dev.db",
  },
});
