import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PlatformStore } from './db/sqlite.ts';
import { createApp } from './app.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = process.env.APP_ENV_FILE?.trim() || path.resolve(__dirname, '../../.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

const dbPath = process.env.SQLITE_PATH || path.resolve(__dirname, '../../data/platform.sqlite');
const port = Number(process.env.PORT || 3001);

const store = new PlatformStore(dbPath, envPath);
const app = createApp(store);

app.listen(port, () => {
  console.log(`[SERVER] AI-Powered API Testing Platform listening on http://localhost:${port}`);
  console.log(`[SQLITE] Database initialized at ${dbPath}`);
});
