// @qord/protocol OIDC popup handoff + foreign-join decision
// (federation-client_20260928 phase 3). The popup side never speaks without
// an explicit consent click and never posts to anything but the exact
// opener origin; the home side accepts only well-formed handoffs from the
// exact origin it is waiting on. All node-tested with structural
// {origin, data} stand-ins for MessageEvent.
import {
  POPUP_SESSION_KIND,
  PopupConsent,
  acceptPopupMessage,
  decideJoin,
  popupSessionMessage,
} from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

async function main(): Promise<number> {
  console.log('popup session message:');
  const message = popupSessionMessage('ses_abc');
  check(message !== null && message.kind === POPUP_SESSION_KIND && message!.session === 'ses_abc',
    'well-formed session payload');
  check(popupSessionMessage('inv_notasession') === null, 'non-ses_ tokens never ride the handoff');
  check(popupSessionMessage('') === null, 'empty token refused');

  console.log('popup consent (the click is the gate):');
  const consent = new PopupConsent();
  check(consent.handoff('ses_abc', 'https://app.example') === null,
    'no postMessage payload before the consent click');
  consent.grant();
  const handoff = consent.handoff('ses_abc', 'https://app.example');
  check(handoff !== null && handoff.targetOrigin === 'https://app.example',
    'after the click the payload targets the exact opener origin');
  check(handoff !== null && handoff.message.kind === POPUP_SESSION_KIND && handoff.message.session === 'ses_abc',
    'post-click payload carries the session');
  check(consent.handoff('garbage', 'https://app.example') === null,
    'consent never legitimizes a non-ses_ token');

  console.log('popup handoff acceptance (home side):');
  const expected = 'https://hub.example';
  const good = acceptPopupMessage(
    { origin: 'https://hub.example', data: { kind: POPUP_SESSION_KIND, session: 'ses_xyz' } }, expected);
  check(good === 'ses_xyz', 'exact-origin well-formed handoff accepted');
  check(acceptPopupMessage(
    { origin: 'https://evil.example', data: { kind: POPUP_SESSION_KIND, session: 'ses_xyz' } },
    expected) === null, 'wrong-origin handoff rejected');
  check(acceptPopupMessage(
    { origin: 'https://hub.example:8443', data: { kind: POPUP_SESSION_KIND, session: 'ses_xyz' } },
    expected) === null, 'port-differing origin rejected (exact match only)');
  check(acceptPopupMessage({ origin: expected, data: 'ses_xyz' }, expected) === null,
    'bare-string payload rejected');
  check(acceptPopupMessage({ origin: expected, data: { session: 'ses_xyz' } }, expected) === null,
    'payload without the kind marker rejected');
  check(acceptPopupMessage(
    { origin: expected, data: { kind: 'other', session: 'ses_xyz' } }, expected) === null,
    'foreign kind marker rejected');
  check(acceptPopupMessage(
    { origin: expected, data: { kind: POPUP_SESSION_KIND, session: 'inv_x' } }, expected) === null,
    'non-ses_ payloads rejected');

  console.log('join-flow decision:');
  const methods = [{ id: 'oidc', label: 'Google', url: '/auth/oidc/login' }];
  const same = decideJoin({
    inviteOrigin: 'https://hub.example',
    currentOrigin: 'https://hub.example',
    methods,
    displayName: 'rene',
  });
  check(same.sameOrigin && same.prefillName === 'rene' && same.oidc?.label === 'Google',
    'same-origin join stays in the normal flow with OIDC offered');
  const bare = decideJoin({ inviteOrigin: null, currentOrigin: 'https://hub.example', methods, displayName: null });
  check(bare.sameOrigin && bare.prefillName === null, 'bare token joins the current server, nothing prefilled');
  const foreign = decideJoin({
    inviteOrigin: 'https://other.example',
    currentOrigin: 'https://hub.example',
    methods,
    displayName: 'rene',
  });
  check(!foreign.sameOrigin && foreign.prefillName === 'rene' && foreign.oidc?.id === 'oidc',
    'foreign origin with an advertised provider offers the OIDC popup');
  const foreignPlain = decideJoin({
    inviteOrigin: 'https://other.example',
    currentOrigin: 'https://hub.example',
    methods: [],
    displayName: 'rene',
  });
  check(!foreignPlain.sameOrigin && foreignPlain.oidc === null,
    'foreign origin without providers offers claim only');

  console.log(failures === 0 ? 'POPUP TESTS GREEN' : `${failures} FAILURES`);
  return failures;
}

main().then((code) => process.exit(code === 0 ? 0 : 1));
