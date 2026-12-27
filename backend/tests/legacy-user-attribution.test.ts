import { describe, expect, it } from 'vitest';
import { resolveLegacyActorId } from '../src/migration/hospitalbooks/legacyActor';

describe('HospitalBooks legacy actor resolution', () => {
  it('resolves an exact username case-insensitively to the imported User ID', () => {
    const users = new Map([['emmanuel.appiah', 'veridian-user-1']]);
    expect(resolveLegacyActorId({ Create_By: 'Emmanuel.Appiah' }, users, 'system-user'))
      .toBe('veridian-user-1');
  });

  it('does not fuzzy-match similar usernames', () => {
    const users = new Map([
      ['abdul.aziz', 'user-a'],
      ['amidu.abdul-aziz', 'user-b'],
    ]);
    expect(resolveLegacyActorId({ Created_By: 'Abdul.Aziz' }, users, 'system-user')).toBe('user-a');
    expect(resolveLegacyActorId({ Created_By: 'Abdul Aziz' }, users, 'system-user')).toBe('system-user');
  });

  it('can prioritize the update actor when finalization is attributed separately', () => {
    const users = new Map([['creator.user', 'creator-id'], ['closing.user', 'closer-id']]);
    expect(resolveLegacyActorId(
      { Create_By: 'Creator.User', Modify_By: 'Closing.User' },
      users,
      'system-user',
      ['modify_by', 'updated_by'],
    )).toBe('closer-id');
  });

  it('uses the controlled system account only when no archived username matches', () => {
    expect(resolveLegacyActorId({ created_by: null }, new Map(), 'system-user')).toBe('system-user');
  });
});
