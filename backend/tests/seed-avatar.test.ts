import { describe, expect, it } from 'vitest';
import { seedAvatarImages } from '../src/seed/testSeed/avatars.js';

describe('demo seed avatar generation', () => {
  it.each(['patients', 'users'] as const)(
    'keeps %s demo portraits empty and offline',
    async (category) => {
      const keys = category === 'patients'
        ? ['seed-patient-123', 'seed-patient-456']
        : ['seed-user-123', 'seed-user-456'];

      const images = await seedAvatarImages(category, keys);

      // Demo seeding must not generate remote portrait URLs. Real images are
      // added only through the application's authenticated upload workflow.
      expect(images).toBeInstanceOf(Map);
      expect(images.size).toBe(0);
      for (const key of keys) {
        expect(images.has(key)).toBe(false);
      }
    },
  );
});
