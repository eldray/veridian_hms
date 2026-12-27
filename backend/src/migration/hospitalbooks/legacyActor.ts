import { LegacyRow, field, text } from './legacyRow';

// Only fields already identified by the archived full-account reconciliation are considered.
// Numeric physician IDs and unrelated user IDs are deliberately not guessed as usernames.
const ACTOR_FIELDS = [
  'create_by', 'created_by', 'createdby', 'modify_by', 'modifyby',
  'updatedby', 'updated_by', 'loguser', 'postinguser', 'acceptedby',
  'action_by', 'processed_user', 'created_user', 'usercreated',
  'approved_by', 'posted', 'request_user', 'modified_by',
];

export function resolveLegacyActorId(
  row: LegacyRow,
  legacyUsers: Map<string, string> | undefined,
  fallbackUserId: string,
  preferredFields: string[] = ACTOR_FIELDS,
): string {
  if (!legacyUsers?.size) return fallbackUserId;
  for (const fieldName of preferredFields) {
    const raw = text(field(row, fieldName));
    if (!raw) continue;
    const match = legacyUsers.get(raw.trim().toLowerCase());
    if (match) return match;
  }
  return fallbackUserId;
}
