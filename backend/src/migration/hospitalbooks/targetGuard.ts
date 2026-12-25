/**
 * Safety lock for the cutover import. Writing to a database requires naming that database explicitly,
 * so a script can never write into the wrong one (for example the live hospital database) by accident.
 */
export function targetDatabaseName(databaseUrl = process.env.DATABASE_URL): string {
  if (!databaseUrl) throw new Error('DATABASE_URL is not set');
  const name = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ''));
  if (!name) throw new Error('DATABASE_URL has no database name');
  return name;
}

export function assertApplyAllowed(options: { apply: boolean; confirmTarget?: string | null; databaseUrl?: string }): string {
  const target = targetDatabaseName(options.databaseUrl);
  if (!options.apply) return target;
  if (!options.confirmTarget) {
    throw new Error(`Refusing to write. Add --confirm-target=${target} to confirm this is the database you mean to change.`);
  }
  if (options.confirmTarget !== target) {
    throw new Error(`Refusing to write. --confirm-target="${options.confirmTarget}" does not match the target database "${target}".`);
  }
  return target;
}
