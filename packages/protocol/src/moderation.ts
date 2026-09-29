/**
 * Client-side moderation helpers (moderation-core_20260929 phase 4): the
 * mirror of the server's ModerationGate plus the action-level rules the UI
 * wires (who may delete a message, what a member action targets, the
 * owner's ROLE_SET limits). Pure logic — the server stays the authority;
 * these only decide what the client SHOWS.
 */

/** Account roles that may run moderation verbs anywhere. Bots never —
 * not even with a per-room admin grant. */
export function canModerate(accountRole: string, effectiveRoomRole: string): boolean {
  return (
    accountRole !== 'bot' &&
    (accountRole === 'owner' || accountRole === 'admin' || accountRole === 'moderator'
      || effectiveRoomRole === 'admin')
  );
}

/** Author-or-moderator deletion rule. senderUid 0 (anonymous-authored
 * rows) belongs to nobody — moderators only. Anonymous sessions
 * (myId null) never delete. */
export function canDeleteMessage(input: {
  myId: number | null;
  myRole: string;
  effectiveRoomRole: string;
  senderUid: number;
}): boolean {
  if (input.myId === null || input.myId === 0) return false;
  if (input.senderUid !== 0 && input.senderUid === input.myId) return true;
  return canModerate(input.myRole, input.effectiveRoomRole);
}

/** The `user=` argument a moderation verb carries: claimed members by
 * account id, anonymous members by their room name (the kick-only path). */
export function moderationTarget(userId: number | undefined, name: string): string {
  return userId !== undefined ? String(userId) : name;
}

/** ROLE_SET is owner-only and never targets the owner themself (the
 * bootstrap account cannot change its own role). */
export function canSetRole(myRole: string, targetId: number, myId: number): boolean {
  return myRole === 'owner' && targetId !== myId;
}

/** What ROLE_SET may grant: owner is the bootstrap account, bots are
 * minted — neither is a promotable role. */
export const GRANTABLE_ROLES = ['admin', 'moderator', 'member'] as const;
