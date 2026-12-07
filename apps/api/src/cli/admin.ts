/**
 * Administrative commands, run on the server with the schema-owner connection
 * (DATABASE_ADMIN_URL). There is no public sign-up: the owner account is
 * created here.
 *
 *   create-owner --email you@example.org --name "Your Name"
 *   set-password --email you@example.org        (also signs out every device)
 *   set-quota --email you@example.org --gb 5    (storage for personal uploads)
 *
 * The password is read from RLW_PASSWORD if set, otherwise prompted for.
 */
import { parseArgs } from 'node:util';
import pg from 'pg';
import { hashPassword, MIN_PASSWORD_LENGTH } from '../auth.ts';
import { readHidden } from './prompt.ts';

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: { email: { type: 'string' }, name: { type: 'string' }, gb: { type: 'string' } },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function askPassword(): Promise<string> {
  const fromEnv = process.env.RLW_PASSWORD;
  const password = fromEnv ?? (await readHidden('New password: '));
  if (!fromEnv && process.stdin.isTTY && (await readHidden('Repeat password: ')) !== password) {
    fail('Passwords do not match.');
  }
  if ([...password].length < MIN_PASSWORD_LENGTH) {
    fail(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  return password;
}

const url = process.env.DATABASE_ADMIN_URL ?? fail('DATABASE_ADMIN_URL is not set.');
const email = values.email ?? fail('--email is required.');

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  if (command === 'create-owner') {
    const name = values.name ?? fail('--name is required.');
    const existing = await client.query(`select email from core.app_user where role = 'owner'`);
    if (existing.rowCount) fail(`An owner already exists (${existing.rows[0].email}).`);
    const passwordHash = await hashPassword(await askPassword());
    await client.query('begin');
    const { rows } = await client.query<{ id: string }>(
      `insert into core.app_user (email, display_name, role) values ($1, $2, 'owner') returning id`,
      [email, name],
    );
    const id = rows[0]?.id;
    await client.query('insert into core.credential (user_id, password_hash) values ($1, $2)', [
      id,
      passwordHash,
    ]);
    await client.query('insert into ai.budget (user_id, monthly_limit_usd) values ($1, 2.00)', [
      id,
    ]);
    await client.query('commit');
    console.log(`Owner account created for ${email}.`);
  } else if (command === 'set-quota') {
    const gb = Number(values.gb);
    if (!values.gb || !Number.isFinite(gb) || gb < 0 || gb > 10_000)
      fail('--gb must be a number of gigabytes, e.g. --gb 5');
    const bytes = Math.round(gb * 1024 ** 3);
    const done = await client.query(
      'update core.app_user set storage_quota_bytes = $2 where lower(email) = lower($1)',
      [email, bytes],
    );
    if (!done.rowCount) fail(`No account for ${email}.`);
    console.log(`Upload storage for ${email} set to ${gb} GB.`);
  } else if (command === 'set-password') {
    const user = await client.query<{ id: string }>(
      'select id from core.app_user where lower(email) = lower($1)',
      [email],
    );
    const id = user.rows[0]?.id ?? fail(`No account for ${email}.`);
    const passwordHash = await hashPassword(await askPassword());
    await client.query('begin');
    await client.query(
      `insert into core.credential (user_id, password_hash) values ($1, $2)
       on conflict (user_id) do update set password_hash = excluded.password_hash, updated_at = now()`,
      [id, passwordHash],
    );
    const signedOut = await client.query('delete from core.session where user_id = $1', [id]);
    await client.query('commit');
    console.log(`Password updated for ${email}; signed out of ${signedOut.rowCount} session(s).`);
  } else {
    fail(
      'Usage: admin.ts create-owner --email E --name N | set-password --email E | set-quota --email E --gb N',
    );
  }
} catch (err) {
  await client.query('rollback').catch(() => {});
  fail(`Failed: ${(err as Error).message}`);
} finally {
  await client.end();
}
