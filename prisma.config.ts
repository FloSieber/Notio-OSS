import { existsSync } from "node:fs";
import process from "node:process";
import { defineConfig } from "prisma/config";

if (existsSync(".env")) {
  process.loadEnvFile();
}

const databaseUrl = process.env.DATABASE_URL;
const datasource = databaseUrl ? { datasource: { url: databaseUrl } } : {};

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  ...datasource,
});