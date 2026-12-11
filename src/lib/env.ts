// Loads the repo's .env (gitignored) into process.env before any setting is read. An exported shell variable wins.
// Imported first by src/config.ts and src/lib/common.ts, so every entry point sees the same values.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseEnv } from 'dotenv';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// VIDEO_ENV_PATH points to another file if you keep the keys elsewhere.
export const ENV_PATH = process.env.VIDEO_ENV_PATH ?? join(ROOT, '.env');

if (existsSync(ENV_PATH)) {
  for (const [key, value] of Object.entries(parseEnv(readFileSync(ENV_PATH)))) {
    if (process.env[key] === undefined && value.trim()) process.env[key] = value.trim();
  }
}
