// @qord/protocol auth-flow tests (users-invites_20260922 phase 3): the
// framework-free AuthFlow — claim exchange over a control socket, session
// persistence through an injected store, logout. Node harness, no DOM.
import {
  AuthError,
  AuthFlow,
  Verbs,
  type AuthStore,
  type ControlSocket,
  type SocketFactory,
} from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

interface ScriptedSocket extends ControlSocket {
  sent: string[];
  /** Server → client: emit one control line. */
  serverLine(line: string): void;
}

function memoryStore(): AuthStore & { dump(): Record<string, string> } {
  const map = new Map<string, string>();
  return {
    get: (k) => map.get(k) ?? null,
    set: (k, v) => void map.set(k, v),
    remove: (k) => void map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}

function scriptedFactory(linesPerSocket: string[][]): { factory: SocketFactory; sockets: ScriptedSocket[] } {
  const sockets: ScriptedSocket[] = [];
  const factory: SocketFactory = async () => {
    let lineHandler: ((line: string) => void) | null = null;
    const socket: ScriptedSocket = {
      sent: [],
      send(line) {
        socket.sent.push(line);
        const next = linesPerSocket[sockets.indexOf(socket)]?.shift();
        if (next !== undefined) lineHandler?.(next);
      },
      onLine(handler) {
        lineHandler = handler;
      },
      onError() {},
      close() {},
      serverLine(line) {
        lineHandler?.(line);
      },
    };
    sockets.push(socket);
    return Promise.resolve(socket);
  };
  return { factory, sockets };
}

async function main(): Promise<number> {
  console.log('@qord/protocol auth-flow tests');

  // --- claim happy path: CLAIMED → identity returned, session persisted.
  {
    const store = memoryStore();
    const { factory, sockets } = scriptedFactory([[
      'CLAIMED user=1 name=rene discrim=1234 role=member session=ses_abc',
    ]]);
    const flow = new AuthFlow(store, factory, 'ws://test/ws');
    const identity = await flow.claim('inv_abc', 'rene', 'general', '1234');

    check(identity.user === 1 && identity.name === 'rene' && identity.discrim === '1234'
      && identity.role === 'member' && identity.session === 'ses_abc', 'claim returns identity');
    check(store.dump()['qord.session'] === 'ses_abc', 'claim persists session token');
    check(store.dump()['qord.name'] === 'rene', 'claim persists display name');
    check(sockets[0]!.sent[0] === 'CLAIM invite=inv_abc name=rene room=general discrim=1234',
      'claim sends the exact wire line');
  }

  // --- name escaping on the wire.
  {
    const { factory, sockets } = scriptedFactory([[
      'CLAIMED user=2 name=rene%20jr discrim=4321 role=member session=ses_x',
    ]]);
    const flow = new AuthFlow(memoryStore(), factory, 'ws://test/ws');
    const identity = await flow.claim('inv_x', 'rene jr', 'gaming');
    check(identity.name === 'rene jr'
      && sockets[0]!.sent[0] === 'CLAIM invite=inv_x name=rene%20jr room=gaming',
      'claim escapes the display name, omitted discrim allowed');
  }

  // --- ERR path: reason surfaced, nothing persisted (invite not burned).
  {
    const store = memoryStore();
    const { factory } = scriptedFactory([['ERR reason=discriminator%20taken']]);
    const flow = new AuthFlow(store, factory, 'ws://test/ws');
    let error: AuthError | null = null;
    try {
      await flow.claim('inv_x', 'rene', 'general', '0001');
    } catch (e) {
      error = e as AuthError;
    }
    check(error instanceof AuthError && error.message === 'discriminator taken',
      'claim ERR surfaces the server reason');
    check(Object.keys(store.dump()).length === 0, 'failed claim persists nothing');
  }

  // --- stored session round trip + logout.
  {
    const store = memoryStore();
    const flow = new AuthFlow(store, scriptedFactory([]).factory, 'ws://test/ws');
    check(flow.storedSession() === null, 'no session initially');
    store.set('qord.session', 'ses_keep');
    check(flow.storedSession() === 'ses_keep', 'stored session visible');
    flow.logout();
    check(flow.storedSession() === null, 'logout clears the session');
  }

  // --- claim reuses the shared claim verb grammar.
  check(Verbs.claim('inv_a', 'b', 'c', '0002').startsWith('CLAIM invite=inv_a '),
    'claim verb grammar shared with the protocol builders');

  console.log(failures === 0 ? 'AUTH-FLOW TESTS GREEN' : `${failures} FAILURES`);
  return failures === 0 ? 0 : 1;
}

declare const process: { exit(code?: number): never };
void main().then((code) => process.exit(code));
