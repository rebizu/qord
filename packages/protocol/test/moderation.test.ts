// @qord/protocol moderation helpers (moderation-core_20260929 phase 4):
// the client-side mirror of the server's ModerationGate — who may moderate,
// who may delete a message, what a member action targets, and the owner's
// ROLE_SET rules. Node-tested; the Svelte UI only wires these.
import {
  GRANTABLE_ROLES,
  canDeleteMessage,
  canModerate,
  canSetRole,
  moderationTarget,
} from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function main(): number {
  console.log('canModerate (server ModerationGate mirror):');
  check(canModerate('owner', 'member') === true, 'owner moderates everywhere');
  check(canModerate('admin', 'member') === true, 'admin moderates everywhere');
  check(canModerate('moderator', 'member') === true, 'account moderator moderates');
  check(canModerate('member', 'admin') === true, 'room_roles admin moderates in-room');
  check(canModerate('member', 'moderator') === false, 'per-room moderator does NOT');
  check(canModerate('member', 'member') === false, 'plain member does not');
  check(canModerate('bot', 'admin') === false, 'bots never moderate');

  console.log('canDeleteMessage (author or moderator):');
  check(canDeleteMessage({ myId: 7, myRole: 'member', effectiveRoomRole: 'member', senderUid: 7 }),
    'the author deletes their own message');
  check(canDeleteMessage({ myId: 7, myRole: 'member', effectiveRoomRole: 'member', senderUid: 8 }) === false,
    'a stranger cannot delete');
  check(canDeleteMessage({ myId: 2, myRole: 'moderator', effectiveRoomRole: 'member', senderUid: 8 }),
    'a moderator deletes anyone');
  check(canDeleteMessage({ myId: null, myRole: 'member', effectiveRoomRole: 'member', senderUid: 8 }) === false,
    'anonymous sessions never delete');
  check(canDeleteMessage({ myId: 8, myRole: 'member', effectiveRoomRole: 'member', senderUid: 0 }) === false,
    'anonymous-authored rows are moderator-only (uid 0 is nobody)');

  console.log('moderation targets:');
  check(moderationTarget(4, 'kim') === '4', 'claimed members target by account id');
  check(moderationTarget(undefined, 'anon1') === 'anon1', 'anonymous members target by room name');
  check(moderationTarget(undefined, 'a b') === 'a b', 'names pass through unescaped (send() escapes text args)');

  console.log('ROLE_SET rules (owner-only, never self):');
  check(canSetRole('owner', 5, 1) === true, 'the owner grants roles');
  check(canSetRole('owner', 1, 1) === false, 'the owner cannot change their own role');
  check(canSetRole('admin', 5, 1) === false, 'admins cannot grant roles');
  check(canSetRole('moderator', 5, 1) === false, 'moderators cannot grant roles');
  check(JSON.stringify(GRANTABLE_ROLES) === JSON.stringify(['admin', 'moderator', 'member']),
    'grantable roles are admin|moderator|member (owner is bootstrap, bots are minted)');

  console.log(failures === 0 ? 'MODERATION HELPERS GREEN' : `${failures} FAILURES`);
  return failures;
}

process.exit(main());
