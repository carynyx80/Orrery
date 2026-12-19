import { execSync } from "node:child_process";

/** Applies committed migrations to the ephemeral test database (when one is configured). */
export default function setup(): void {
  const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) {
    console.warn("[vitest] No TEST_DATABASE_URL/DATABASE_URL: Postgres-backed suites will be skipped.");
    return;
  }
  execSync("npx prisma migrate deploy", { stdio: "inherit", env: { ...process.env, DATABASE_URL: url } });
}
