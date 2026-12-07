import { defineConfig } from "drizzle-kit";

// Node's own .env loader (no dotenv dependency): this app's .env, then the repository root's (a
// variable already set is never replaced). A missing file is fine: DATABASE_URL may come from the
// environment. Any other error (a malformed file) is reported.
for (const file of [".env", "../../.env"]) {
  try {
    const before = { ...process.env };
    process.loadEnvFile(file);
    Object.assign(process.env, before);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL! },
});
