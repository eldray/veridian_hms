import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { resolveDefaultPassword } from '../migration/hospitalbooks/defaultPassword';
import { assertApplyAllowed } from '../migration/hospitalbooks/targetGuard';

/**
 * Gives every staff account created by the HospitalBooks users phase a temporary password and flags it to be
 * changed at first sign-in. Existing Veridian accounts that were only linked are never touched. Dry run by default.
 *
 *   LEGACY_DEFAULT_PASSWORD='...' npm run legacy:users-default-password -- [--apply --confirm-target=<db>]
 *   (or --default-password='...')
 */
const prisma = new PrismaClient();

async function main() {
  const apply = process.argv.includes('--apply');
  const password = resolveDefaultPassword();
  if (!password) throw new Error('Provide the temporary password with LEGACY_DEFAULT_PASSWORD or --default-password=');
  const maps = await prisma.legacyEntityMap.findMany({ where: { sourceSystem: 'hospitalbooks', sourceTable: 'App_Menu_Users', targetModel: 'User' }, select: { targetId: true } });
  const users = await prisma.user.findMany({ where: { id: { in: maps.map(m => m.targetId) }, isActive: true }, select: { id: true, username: true } });
  console.log(`${users.length} imported staff accounts would receive the temporary password and be flagged to change it at first sign-in.`);
  if (!apply) { console.log('Dry run: nothing changed. Re-run with --apply --confirm-target=<database name>.'); return; }
  assertApplyAllowed({ apply: true, confirmTarget: process.argv.find(a => a.startsWith('--confirm-target='))?.slice('--confirm-target='.length) ?? null });
  const hash = await bcrypt.hash(password, 12);
  const result = await prisma.user.updateMany({ where: { id: { in: users.map(u => u.id) } }, data: { password: hash, mustChangePassword: true, version: { increment: 1 } } });
  await prisma.refreshToken.deleteMany({ where: { userId: { in: users.map(u => u.id) } } });
  console.log(`Updated ${result.count} accounts. Each must choose a new password at first sign-in.`);
}
main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
