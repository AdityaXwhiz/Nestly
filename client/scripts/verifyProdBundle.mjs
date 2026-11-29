/**
 * Production bundle hygiene check (Frontend V2 · Section 5c).
 * Ensures dev-only demo quick-fill accounts and passwords are NEVER present in client/dist/.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEMO_PASSWORD,
  DEMO_PRIMARY_ACCOUNTS,
} from '../../server/src/infrastructure/seed/demoCredentials.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../dist');

const FORBIDDEN_STRINGS = [
  DEMO_PASSWORD,
  ...DEMO_PRIMARY_ACCOUNTS.map((a) => a.email),
  'Quick-fill demo account',
];

async function collectFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(full)));
    } else if (/\.(js|mjs|html|css)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

const files = await collectFiles(DIST_DIR);
if (files.length === 0) {
  console.error('❌ No built assets found in client/dist/. Run `npm run build` first.');
  process.exit(1);
}

const leaks = [];
for (const file of files) {
  const content = await fs.readFile(file, 'utf8');
  for (const forbidden of FORBIDDEN_STRINGS) {
    if (forbidden && content.includes(forbidden)) {
      leaks.push({ file: path.relative(DIST_DIR, file), token: forbidden });
    }
  }
}

if (leaks.length > 0) {
  console.error('❌ Production bundle leaked dev-only demo credentials:', leaks);
  process.exit(1);
}

console.log(
  `✅ Verified ${files.length} production asset(s) in client/dist/: zero dev-only demo credentials present.`,
);
