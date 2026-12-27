export type SeedAvatarCategory = 'patients' | 'users';

/**
 * Remote portrait generation is intentionally disabled.
 *
 * Test seeding leaves patient and staff image fields empty unless an image was
 * uploaded through the application. This keeps database resets and test reseeds
 * offline and prevents external portrait URLs from being reintroduced.
 */
export const seedAvatarImages = async (
  _category: SeedAvatarCategory,
  _keys: string[],
): Promise<Map<string, string>> => {
  return new Map<string, string>();
};
