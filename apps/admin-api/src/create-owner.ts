/**
 * Make the console's first owner, on the server (ADR 0031):
 *   pnpm nx run admin-api:create-owner --args="--email=you@company.com --name='Your Name'"
 * Prints a one-time link (24 hours) to set a password and enrol an authenticator. Refused once an
 * owner exists: owners invite everyone else from the console.
 */
import { parseArgs } from 'node:util';
import { loadConfig } from './config';
import { adminPlatform } from './platform';

const { values } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' } } });
if (!values.email) {
  process.stderr.write('Give --email=<address> (and --name="<name>")\n');
  process.exit(2);
}
const config = loadConfig();
const platform = await adminPlatform(config);
try {
  const r = await platform.staff.createFirstOwner({ email: values.email, name: values.name ?? values.email });
  process.stdout.write(
    `Owner ${r.staff.email} created. Open this link within 24 hours to set a password and two-factor:\n` +
      `${config.ADMIN_WEB_URL.replace(/\/$/, '')}/invite#${r.inviteToken}\n`,
  );
} catch (e) {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
} finally {
  await platform.close();
}
