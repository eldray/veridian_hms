import { passwordPolicyError } from '../../utils/passwordPolicy';

/**
 * Optional temporary password for imported staff accounts. Read from --default-password=<value> or the
 * LEGACY_DEFAULT_PASSWORD environment variable (preferred: it stays out of the shell history). Returns null when
 * none is given, in which case accounts keep an unusable random password until an administrator resets them.
 * Accounts given a temporary password are flagged mustChangePassword and must choose their own at first sign-in.
 */
export function resolveDefaultPassword(argv: string[] = process.argv, env: NodeJS.ProcessEnv = process.env): string | null {
  const fromArg = argv.find(a => a.startsWith('--default-password='))?.slice('--default-password='.length);
  const value = (fromArg ?? env.LEGACY_DEFAULT_PASSWORD ?? '').trim();
  if (!value) return null;
  const problem = passwordPolicyError(value);
  if (problem) throw new Error(`The default password is not acceptable: ${problem}`);
  return value;
}
