// @qord/protocol unit tests — esbuild+node, same harness style as the QOV-S
// selftest. Covers the line grammar, builders, server-event parsing, and the
// media envelope; plus the golden control transcript shared with the C# suite
// (handoff §7: protocol drift must fail a gate, not a call).
import {
  ControlLineFormatError,
  Verbs,
  parseControlLine,
  parseServerLine,
  parseQovpHeader,
  writeQovpHeader,
  writeMediaEnvelope,
  readMediaEnvelope,
  QOVP_HEADER_SIZE,
} from '../src/index';
import * as golden from '../../../tools/golden/control-transcript.json';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function main(): number {
  console.log('@qord/protocol unit tests');

  // --- generic grammar
  const join = parseControlLine('JOIN general name=alice');
  check(join.verb === 'JOIN' && join.positional[0] === 'general' && join.args['name'] === 'alice',
    'parse verb + positional + k=v');
  const multi = parseControlLine('REPORT loss=1.2 rtt=45000 buf=120');
  check(Object.keys(multi.args).length === 3 && multi.args['rtt'] === '45000', 'parse multiple k=v');
  const bare = parseControlLine('BYE');
  check(bare.verb === 'BYE' && bare.positional.length === 0, 'bare verb is legal');
  check(throws(() => parseControlLine('')), 'empty line rejected');
  const emptyValue = parseControlLine('REPORT loss=');
  check(emptyValue.args['loss'] === '', 'empty k=v value is legal wire data (parses as empty string)');
  check(throws(() => parseControlLine('REPORT loss=1 loss=2')), 'duplicate k=v key rejected');

  // --- builders mirror the server's expected wire format
  check(Verbs.join('general', 'alice') === 'JOIN general name=alice', 'join builder');
  check(Verbs.auth('tok_x') === 'AUTH tok_x', 'auth builder');
  check(Verbs.publish(3, 'video') === 'PUBLISH 3 video', 'publish builder (audio shape)');
  check(Verbs.publish(5, 'video', 1) === 'PUBLISH 5 video rung=1', 'publish builder with rung');
  check(Verbs.publish(6, 'video', 1, 'screen') === 'PUBLISH 6 video rung=1 kind=screen',
    'publish builder with rung + screen kind');
  check(Verbs.subscribe(3, 'auto') === 'SUBSCRIBE 3 rung=auto', 'subscribe auto');
  check(Verbs.subscribe(3, 2) === 'SUBSCRIBE 3 rung=2', 'subscribe rung 2');
  check(Verbs.msg('hello world') === 'MSG text=hello%20world', 'msg escapes text');
  check(Verbs.keyframe(3, 42) === 'KEYFRAME sid=3 frame_id=42', 'keyframe builder');
  check(Verbs.presence(true, false) === 'PRESENCE muted=true deafened=false', 'presence builder');
  check(Verbs.speaking(true) === 'SPEAKING state=on', 'speaking builder');
  check(Verbs.token('vc:general') === 'TOKEN room=vc%3Ageneral', 'token builder');
  check(Verbs.claim('inv_x', 'rene', 'general') === 'CLAIM invite=inv_x name=rene room=general',
    'claim builder (auto discriminator)');
  check(Verbs.claim('inv_x', 'rene', 'general', '1234') === 'CLAIM invite=inv_x name=rene room=general discrim=1234',
    'claim builder with discriminator');
  check(Verbs.inviteMint('gaming', 1) === 'INVITE_MINT room=gaming uses=1', 'inviteMint builder');
  check(Verbs.inviteMint('gaming', 2, 9999999999999) === 'INVITE_MINT room=gaming uses=2 expires_ms=9999999999999',
    'inviteMint builder with expiry');
  check(Verbs.inviteList() === 'INVITE_LIST', 'inviteList builder');
  check(Verbs.inviteRevoke('inv_x') === 'INVITE_REVOKE token=inv_x', 'inviteRevoke builder');

  // --- bot admin verbs (bot-api_20260924)
  check(Verbs.botMint('musicbot', 'general') === 'BOT_MINT name=musicbot room=general', 'botMint builder');
  check(Verbs.botList() === 'BOT_LIST', 'botList builder');
  check(Verbs.botRevoke(1) === 'BOT_REVOKE id=1', 'botRevoke builder');
  const botMinted = parseServerLine('BOT id=1 name=musicbot discrim=1234 room=general token=bot_abc123def456');
  check(botMinted.kind === 'bot' && botMinted.id === 1 && botMinted.name === 'musicbot'
    && botMinted.discrim === '1234' && botMinted.room === 'general' && botMinted.token === 'bot_abc123def456',
    'parse BOT mint reply (token carried once)');
  const botsHeader = parseServerLine('BOTS count=2');
  check(botsHeader.kind === 'bots' && botsHeader.count === 2, 'parse BOTS header');
  const botRow = parseServerLine('BOT_ROW id=1 name=musicbot room=general created_ms=1690000000000 revoked=true');
  check(botRow.kind === 'botRow' && botRow.id === 1 && botRow.createdMs === 1690000000000 && botRow.revoked === true,
    'parse BOT_ROW listing shape');

  // --- identity server events (users-invites_20260922)
  const claimed = parseServerLine('CLAIMED user=1 name=rene discrim=1234 role=member session=ses_x');
  check(claimed.kind === 'claimed' && claimed.user === 1 && claimed.name === 'rene'
    && claimed.discrim === '1234' && claimed.role === 'member' && claimed.session === 'ses_x',
    'parse CLAIMED');
  const ident = parseServerLine('IDENT user=2 name=opa discrim=4321 role=owner');
  check(ident.kind === 'ident' && ident.role === 'owner' && ident.user === 2, 'parse IDENT');
  const joinedId = parseServerLine('JOINED name=bob user=2 discrim=5678');
  check(joinedId.kind === 'joined' && joinedId.user === 2 && joinedId.discrim === '5678',
    'parse JOINED with identity');
  const anonJoined = parseServerLine('JOINED name=bob');
  check(anonJoined.kind === 'joined' && anonJoined.user === undefined, 'parse anonymous JOINED has no user');
  const botJoined = parseServerLine('JOINED name=musicbot user=3 discrim=1234 bot=1');
  check(botJoined.kind === 'joined' && botJoined.bot === true, 'parse JOINED bot=1 (bot announcement)');
  const plainJoined = parseServerLine('JOINED name=bob user=1');
  check(plainJoined.kind === 'joined' && plainJoined.bot === undefined, 'plain JOINED carries no bot flag');
  const invites = parseServerLine('INVITES count=3');
  check(invites.kind === 'invites' && invites.count === 3, 'parse INVITES header');
  const invite = parseServerLine('INVITE token=inv_x room=gaming max_uses=2 uses=1');
  check(invite.kind === 'invite' && invite.expiresMs === null && invite.revoked === false,
    'parse INVITE without expiry');
  const inviteExp = parseServerLine('INVITE token=inv_x room=gaming max_uses=2 uses=0 expires_ms=5 revoked=true');
  check(inviteExp.kind === 'invite' && inviteExp.expiresMs === 5 && inviteExp.revoked === true,
    'parse INVITE with expiry + revoked');

  // --- server events
  check(parseServerLine('OK').kind === 'ok', 'parse OK');
  const err = parseServerLine('ERR reason=invalid%20token');
  check(err.kind === 'err' && err.reason === 'invalid token', 'parse ERR with escaping');
  const joined = parseServerLine('JOINED name=bob');
  check(joined.kind === 'joined' && joined.name === 'bob', 'parse JOINED');
  const msg = parseServerLine('MSG from=alice ts=1789999999000 text=hello%20world');
  check(msg.kind === 'msg' && msg.from === 'alice' && msg.text === 'hello world' && msg.tsMs === 1789999999000,
    'parse MSG');
  const members = parseServerLine('MEMBERS names=alice,bob');
  check(members.kind === 'members' && members.names.length === 2 && members.names[1] === 'bob',
    'parse MEMBERS');
  const presence = parseServerLine('PRESENCE name=alice muted=true deafened=false');
  check(presence.kind === 'presence' && presence.muted === true && presence.deafened === false,
    'parse PRESENCE');
  const speaking = parseServerLine('SPEAKING name=alice state=on');
  check(speaking.kind === 'speaking' && speaking.speaking === true, 'parse SPEAKING');
  const kf = parseServerLine('KEYFRAME sid=3 frame_id=42');
  check(kf.kind === 'keyframe' && kf.sid === 3 && kf.frameId === 42, 'parse KEYFRAME');
  const cfg = parseServerLine('CONFIG sid=3 data=cXZvZg==');
  check(cfg.kind === 'config' && cfg.sid === 3 && cfg.base64 === 'cXZvZg==', 'parse CONFIG');
  check(Verbs.config(3, 'cXZvZg==') === 'CONFIG sid=3 data=cXZvZg==', 'config builder');
  const token = parseServerLine('TOKEN token=tok_abc123');
  check(token.kind === 'token' && token.token === 'tok_abc123', 'parse TOKEN');
  const pub = parseServerLine('PUBLISHED name=alice sid=3 media=audio');
  check(pub.kind === 'published' && pub.sid === 3 && pub.media === 'audio' && pub.rung === null && pub.pubKind === null,
    'parse PUBLISHED');
  const pubV = parseServerLine('PUBLISHED name=alice sid=5 media=video rung=1');
  check(pubV.kind === 'published' && pubV.rung === 1 && pubV.pubKind === null, 'parse PUBLISHED video rung');
  const pubS = parseServerLine('PUBLISHED name=dave sid=6 media=video rung=1 kind=screen');
  check(pubS.kind === 'published' && pubS.pubKind === 'screen', 'parse PUBLISHED screen kind');
  const pubs = parseServerLine('PUBS entries=alice:3:audio,bob:4:video:2,dave:6:video:1:screen');
  check(pubs.kind === 'pubs' && pubs.entries.length === 3
    && pubs.entries[0].rung === null && pubs.entries[0].kind === null
    && pubs.entries[1].rung === 2 && pubs.entries[1].kind === null
    && pubs.entries[2].rung === 1 && pubs.entries[2].kind === 'screen',
    'parse PUBS with rung + kind segments');
  const viewers = parseServerLine('VIEWERS sid=6 count=2');
  check(viewers.kind === 'viewers' && viewers.sid === 6 && viewers.count === 2, 'parse VIEWERS');

  // --- envelope round trip (mirrors MediaEnvelopeTests on the C# side)
  const header: import('../src/envelope').QovpHeader = {
    packetType: 0x00,
    version: 0x02,
    seq: 1234,
    frameId: 77,
    fragmentId: 0,
    fragmentCount: 1,
    payloadSize: 8,
  };
  const payload = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const packet = new Uint8Array(QOVP_HEADER_SIZE + payload.length);
  packet.set(writeQovpHeader(header));
  packet.set(payload, QOVP_HEADER_SIZE);

  const envelope = writeMediaEnvelope(3, 0, packet);
  check(envelope[0] === 3 && envelope[1] === 0, 'envelope prefix written');
  const read = readMediaEnvelope(envelope);
  check(read !== null && read.sid === 3 && read.header.seq === 1234 && read.header.frameId === 77,
    'envelope round trip header fields');
  check(read !== null && read.payload.every((b, i) => b === payload[i]), 'payload untouched');

  const corrupted = envelope.slice();
  corrupted[2 + 0] = 0x58; // break the QOVP magic
  check(readMediaEnvelope(corrupted) === null, 'bad magic rejected');
  check(readMediaEnvelope(envelope.slice(0, 15)) === null, 'short envelope rejected');
  const chopped = envelope.slice(0, envelope.length - 3);
  check(readMediaEnvelope(chopped) === null, 'payload-size mismatch rejected');

  check(parseQovpHeader(new Uint8Array(10)) === null, 'short header rejected');

  // --- message editing (message-editing_20261005): live broadcast + replay
  const msgEdited = parseServerLine('MSGEDITED msg=41 user=7 name=rene text=edited%20words edited_ms=1790000050000');
  check(msgEdited.kind === 'msgEdited' && msgEdited.msg === 41 && msgEdited.user === 7
    && msgEdited.name === 'rene' && msgEdited.text === 'edited words'
    && msgEdited.editedMs === 1790000050000, 'parse MSGEDITED');
  const editedReplay = parseServerLine('MSG from=rene ts=1789999999000 text=edited%20words user=7 id=41 edited_ms=1790000050000');
  check(editedReplay.kind === 'msg' && editedReplay.editedMs === 1790000050000, 'parse MSG edited_ms replay');
  const freshMsg = parseServerLine('MSG from=rene ts=1789999999000 text=hi user=7 id=42');
  check(freshMsg.kind === 'msg' && freshMsg.editedMs === undefined, 'MSG without edited_ms stays undefined');

  // --- typing indicators (typing-indicators_20261005): ephemeral, live-only
  const typingRelay = parseServerLine('TYPING room=general user=7 name=rene');
  check(typingRelay.kind === 'typing' && typingRelay.room === 'general' && typingRelay.user === 7
    && typingRelay.name === 'rene', 'parse TYPING relay (claimed)');
  const typingAnon = parseServerLine('TYPING room=general name=ghost');
  check(typingAnon.kind === 'typing' && typingAnon.user === undefined && typingAnon.name === 'ghost',
    'parse TYPING relay (anonymous — name only)');

  // --- golden control transcript (shared fixture with Qord.Sfu.Tests)
  const lines = golden['lines'] as Record<string, string>;
  const serverLines = golden['serverLines'] as Record<string, string>;
  const events = golden['events'] as unknown as Record<string, Record<string, string>>;
  let goldenOk = true;
  for (const [label, expected] of Object.entries(lines)) {
    if (buildLine(label) !== expected) {
      goldenOk = false;
      console.log(`FAIL  golden builder '${label}' → expected '${expected}', got '${buildLine(label)}'`);
    }
  }
  for (const [label, wire] of Object.entries(serverLines)) {
    const ev = parseServerLine(wire);
    const expected = events[label]!;
    const actual = ev as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(expected)) {
      const expectedValue = key === 'tsMs' ? Number(value) : value;
      const actualValue = actual[key];
      const equal =
        JSON.stringify(actualValue) === JSON.stringify(expectedValue) ||
        actualValue === expectedValue;
      if (!equal) {
        goldenOk = false;
        console.log(`FAIL  golden event '${label}' field '${key}': expected ${JSON.stringify(expectedValue)}, got ${JSON.stringify(actualValue)}`);
      }
    }
  }
  check(goldenOk, 'golden control transcript matches (tools/golden/control-transcript.json)');

  console.log(failures === 0 ? 'PROTOCOL TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

function buildLine(label: string): string {
  switch (label) {
    case 'join': return Verbs.join('general', 'alice');
    case 'auth': return Verbs.auth('tok_abc123');
    case 'publish': return Verbs.publish(3, 'video');
    case 'publishRung': return Verbs.publish(5, 'video', 1);
    // rung=3 lands with the third-rung wire work; the casts keep tsc green
    // while only the parse legs are red (types widen in the impl commit).
    case 'publishRung3': return Verbs.publish(8, 'video', 3 as unknown as 1 | 2);
    case 'publishScreen': return Verbs.publish(6, 'video', 1, 'screen');
    case 'unpublish': return Verbs.unpublish(3);
    case 'subscribeAuto': return Verbs.subscribe(7, 'auto');
    case 'subscribeRung2': return Verbs.subscribe(7, 2);
    case 'subscribeRung3': return Verbs.subscribe(7, 3 as unknown as 1 | 2);
    case 'unsubscribe': return Verbs.unsubscribe(7);
    case 'keyframe': return Verbs.keyframe(3, 42);
    case 'config': return Verbs.config(3, 'cXZvZg==');
    case 'msg': return Verbs.msg('hello world');
    case 'msgEdit': return Verbs.msgEdit('general', 41, 'edited words');
    case 'typing': return Verbs.typing('general');
    case 'history': return Verbs.history('general', 41, 2);
    case 'roster': return Verbs.roster();
    case 'rosterSet': return Verbs.rosterSet('away');
    case 'presence': return Verbs.presence(true, false);
    case 'speaking': return Verbs.speaking(true);
    case 'token': return Verbs.token('vc:general');
    case 'claim': return Verbs.claim('inv_abc123', 'rene', 'general', '1234');
    case 'inviteMint': return Verbs.inviteMint('gaming', 2, 9999999999999);
    case 'inviteList': return Verbs.inviteList();
    case 'inviteRevoke': return Verbs.inviteRevoke('inv_abc123');
    case 'botMint': return Verbs.botMint('musicbot', 'general');
    case 'botList': return Verbs.botList();
    case 'botRevoke': return Verbs.botRevoke(1);
    case 'sessionRevoke': return Verbs.sessionRevoke('ses_abc123def456');
    case 'recordStart': return Verbs.recordStart(3);
    case 'recordStop': return Verbs.recordStop(3);
    case 'watchStart': return Verbs.watchStart(1);
    case 'watchTs': return Verbs.watchTs(5000, true);
    case 'watchStopVerb': return Verbs.watchStop();
    case 'watchTake': return Verbs.watchTake('watcher');
    case 'channels': return Verbs.channels();
    case 'channelCreate': return Verbs.channelCreate('projects', 'text', { topic: 'ship stuff', category: 'Work' });
    case 'channelUpdate': return Verbs.channelUpdate('projects', { newName: 'dev', topic: '', anonymous: false, discoverable: true });
    case 'channelArchive': return Verbs.channelArchive('projects');
    case 'channelUnarchive': return Verbs.channelUnarchive('projects');
    case 'categoryCreate': return Verbs.categoryCreate('Work');
    case 'categoryUpdate': return Verbs.categoryUpdate('Work', { newName: 'Projects', pos: 2 });
    case 'categoryDelete': return Verbs.categoryDelete('Projects');
    case 'leaveVerb': return Verbs.leave();
    case 'sessionStart': return Verbs.sessionStart('general');
    case 'sessionStop': return Verbs.sessionStop('general');
    case 'sessions': return Verbs.sessions('general');
    case 'recordings': return Verbs.recordings('general');
    case 'search': return Verbs.search('general', 'hello world');
    case 'searchLimit': return Verbs.search('general', 'hello', 10);
    case 'settings': return Verbs.settings('general');
    case 'settingsSet': return Verbs.settingsSet('general', 'moderator', 'member', 5);
    case 'roomRole': return Verbs.roomRole('general', 2, 'moderator');
    case 'roomRoles': return Verbs.roomRoles('general');
    case 'kick': return Verbs.kick('general', '7');
    case 'kickName': return Verbs.kick('general', 'anon1');
    case 'ban': return Verbs.ban('general', '7', { expiresMs: 9999999999999, reason: 'spam' });
    case 'banPlain': return Verbs.ban('general', '7');
    case 'unban': return Verbs.unban('general', '7');
    case 'mute': return Verbs.mute('general', '7');
    case 'unmute': return Verbs.unmute('general', '7');
    case 'msgdel': return Verbs.msgDel(12);
    case 'banlist': return Verbs.banList('general');
    case 'roleSet': return Verbs.roleSet(7, 'moderator');
    case 'react': return Verbs.react('general', 41, '👍');
    case 'unreact': return Verbs.unreact('general', 41, '👍');
    case 'bye': return Verbs.bye();
    default: throw new Error(`unknown golden label '${label}'`);
  }
}

function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch (e) {
    return e instanceof ControlLineFormatError;
  }
}

// node exit code drives the gate (esbuild runs this under node)
declare const process: { exit(code?: number): never };
process.exit(main());
