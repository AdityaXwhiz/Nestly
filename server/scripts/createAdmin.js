import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { withTx, pool } from '../src/infrastructure/postgres.js';
import { usersRepository } from '../src/modules/users/repository.js';
import { auditService } from '../src/modules/admin/auditService.js';
import { adminModerationActionsTotal } from '../src/infrastructure/metrics/index.js';
import { env } from '../src/config/env.js';

const BCRYPT_SALT_ROUNDS = 10;

async function promptLine(question, { silent = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: Boolean(process.stdin.isTTY),
    });

    if (silent && process.stdin.isTTY) {
      rl._writeToOutput = function writeToOutput(stringToWrite) {
        if (rl.stdoutMuted) {
          rl.output.write('*');
        } else {
          rl.output.write(stringToWrite);
        }
      };
    }

    rl.stdoutMuted = false;
    rl.question(question, (answer) => {
      if (silent && process.stdin.isTTY) {
        process.stdout.write('\n');
      }
      rl.close();
      resolve(answer);
    });
    if (silent && process.stdin.isTTY) {
      rl.stdoutMuted = true;
    }
  });
}

function validateAdminCredentials(email, password) {
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error('A valid ADMIN_EMAIL is required');
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 72) {
    throw new Error('ADMIN_PASSWORD must be between 8 and 72 characters');
  }
  return { email: normalizedEmail, password };
}

/**
 * Creates an ADMIN account and appends an ADMIN_BOOTSTRAP audit_logs record
 * in a single atomic transaction. Refuses in production unless ADMIN_BOOTSTRAP_ALLOWED=true.
 */
export async function bootstrapAdmin({
  email,
  password,
  requestId = `cli_admin_bootstrap_${crypto.randomUUID()}`,
  nodeEnv = process.env.NODE_ENV || env.NODE_ENV,
  adminBootstrapAllowed = process.env.ADMIN_BOOTSTRAP_ALLOWED === 'true' ||
    env.ADMIN_BOOTSTRAP_ALLOWED === true,
} = {}) {
  if (nodeEnv === 'production' && !adminBootstrapAllowed) {
    throw new Error(
      'Refusing admin:create in production environment unless ADMIN_BOOTSTRAP_ALLOWED=true is explicitly set',
    );
  }

  const creds = validateAdminCredentials(email, password);
  const passwordHash = await bcrypt.hash(creds.password, BCRYPT_SALT_ROUNDS);

  const created = await withTx(async (tx) => {
    const existing = await usersRepository.findByEmail(creds.email, tx);
    if (existing) {
      throw new Error(`User with email ${creds.email} already exists`);
    }

    const user = await usersRepository.createUser(
      {
        email: creds.email,
        role: 'ADMIN',
        passwordHash,
        status: 'ACTIVE',
      },
      tx,
    );

    const auditLog = await auditService.recordAction(
      {
        actor: { id: user.id, role: 'ADMIN' },
        action: 'ADMIN_BOOTSTRAP',
        entity: 'USER',
        entityId: user.id,
        beforeState: null,
        afterState: {
          id: user.id,
          email: user.email,
          role: user.role,
          status: user.status,
        },
        reason: 'Initial admin account bootstrap via admin:create CLI',
        requestId,
      },
      tx,
    );

    return { user, auditLog };
  });

  adminModerationActionsTotal.inc({ action: 'ADMIN_BOOTSTRAP', outcome: 'success' });
  return created;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  (async () => {
    const email =
      process.env.ADMIN_EMAIL ||
      (process.stdin.isTTY ? await promptLine('Admin email: ') : '');
    const password =
      process.env.ADMIN_PASSWORD ||
      (process.stdin.isTTY ? await promptLine('Admin password (8-72 chars): ', { silent: true }) : '');

    const { user, auditLog } = await bootstrapAdmin({ email, password });
    console.log(`Created ADMIN user ${user.email} (id=${user.id}), audit_log=${auditLog.id}`);
    await pool.end().catch(() => {});
    process.exit(0);
  })().catch(async (err) => {
    console.error(`[admin:create] Error: ${err.message}`);
    await pool.end().catch(() => {});
    process.exit(1);
  });
}
