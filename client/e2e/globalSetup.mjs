import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

export default async function globalSetup() {
  const e2eDbUrl =
    process.env.E2E_DATABASE_URL ||
    'postgresql://nestly:nestly_dev@localhost:5433/nestly_e2e';

  const parsed = new URL(e2eDbUrl);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName.endsWith('_e2e') && !dbName.endsWith('_test')) {
    throw new Error(
      `[playwright globalSetup] Refusing to run E2E against database "${dbName}". ` +
        'E2E_DATABASE_URL must end in "_e2e" or "_test" so the demo database is never touched.',
    );
  }

  console.log(`[playwright globalSetup] Resetting dedicated E2E database "${dbName}"...`);
  execFileSync(process.execPath, [path.join(repoRoot, 'server/scripts/resetE2e.js')], {
    cwd: repoRoot,
    stdio: 'inherit',
    env: {
      ...process.env,
      E2E_DATABASE_URL: e2eDbUrl,
    },
  });
}
