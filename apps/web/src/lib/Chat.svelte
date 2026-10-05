<script lang="ts">
  import { tick } from 'svelte';
  import {
    SfuConnection,
    AuthFlow,
    browserStore,
    webSocketFactory,
    Verbs,
    canDeleteMessage,
    ChannelListState,
    ReactionState,
    REACTION_PALETTE,
    canModerate,
    moderationTarget,
    KeybindStore,
    chordFromEvent,
    EditState,
    TypingThrottle,
    TypingState,
    type Identity,
  } from '@qord/protocol';
  import Invites from './Invites.svelte';
  import BanList from './BanList.svelte';
  import ChannelSidebar from './ChannelSidebar.svelte';
  import ChannelSettings from './ChannelSettings.svelte';
  import MemberActions from './MemberActions.svelte';
  import AuditPanel from './AuditPanel.svelte';
  import VoicePanel from './VoicePanel.svelte';
  import Recordings from './Recordings.svelte';
  import { VoiceSession, type VoiceState } from './voice/voiceSession';
  import { parseClipLinks } from '@qord/clip-player';
  import ClipCard from './ClipCard.svelte';
  import { activeSessionToken } from './servers';
  import { parseUploadLinks, isImageName, renderMarkdown, RosterState } from '@qord/protocol';
  import { uploadAttachment } from './uploads';
  import { activeOrigin } from './servers';
  import {
    feedChatMessage,
    setActiveChannel,
    setNotificationIdentity,
    setNotificationOpener,
    onNotificationsChange,
    notificationsEnabled,
    toggleNotifications,
    unreadEntry,
  } from './notifications';
  import WatchStage from './WatchStage.svelte';
  import Settings from './Settings.svelte';
  import QuickSwitcher from './QuickSwitcher.svelte';
  import type { ServerEvent, WatchRelayState } from '@qord/protocol';

  let {
    connection,
    identity,
    room,
    onSwitchRoom,
    onLeave,
  }: {
    connection: SfuConnection;
    identity: Identity | null;
    room: string;
    onSwitchRoom: (room: string) => void;
    onLeave: () => void;
  } = $props();

  const isAdmin = identity !== null && (identity.role === 'owner' || identity.role === 'admin');
  const me = identity?.name ?? 'anon';
  const myTag = identity ? `${identity.name}#${identity.discrim}` : null;

  const authFlow = new AuthFlow(browserStore, webSocketFactory, wsUrl());

  function wsUrl(): string {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${location.host}/ws`;
  }

  /** Leave AND revoke the session server-side + forget it locally (leave
   * alone keeps the session). */
  async function logout() {
    await authFlow.logoutEverywhere();
    onLeave();
  }

  interface ChatEntry {
    id: number;
    from: string;
    tsMs: number;
    text: string;
    /** The stored row id — the MSGDEL handle (absent on nothing yet). */
    wireId?: number;
    deleted?: boolean;
    /** The claiming author's account id; 0/absent = anonymous. */
    senderUid?: number;
    /** Server-stamped last-edit time from the replay row (message-editing
     * _20261005); live edits live in the EditState map. */
    editedMs?: number;
  }

  // Moderation actions show for account-level moderators and up
  // (owner/admin/moderator); per-room room_roles admins are server-gated
  // but keep a simpler v1 UI. The server re-checks every verb.
  const isModerator = identity !== null && canModerate(identity.role, 'member');
  const isOwner = identity?.role === 'owner';

  const voiceSession = new VoiceSession();
  let voice: VoiceState | null = $state(null);
  $effect(() => voiceSession.subscribe((state) => (voice = state)));

  // Recording badge (m4-vod-selfhost_20260922): RECORDING broadcasts toggle
  // the live indicator in the header.
  let recordingSids = $state<number[]>([]);

  // Per-room search (message-search_20260923): SEARCHED count=N then N
  // ranked SEARCH_ROWs — collect rows until the count is satisfied.
  let searchQuery = $state('');
  let searchResults = $state<{ msg: number; from: string; tsMs: number; text: string }[]>([]);
  let searchExpected = -1;
  let searchOpen = $state(false);

  function runSearch(event: SubmitEvent) {
    event.preventDefault();
    const q = searchQuery.trim();
    if (q.length === 0) return;
    searchResults = [];
    searchExpected = -1;
    searchOpen = true;
    connection.send(Verbs.search(room, q));
  }

  function clearSearch() {
    searchOpen = false;
    searchResults = [];
    searchQuery = '';
    searchExpected = -1;
  }

  // Switching rooms invalidates the results (searches are per-room) and
  // the paging state (a fresh connection replays a fresh backfill).
  $effect(() => {
    void room;
    clearSearch();
    historyRemaining = false;
    historyLoading = false;
    replayWindow = false;
    stagedPage = [];
    typingState.clearAll(); // a fresh connection replays nothing ephemeral
  });

  function toggleVoice() {
    if (voice && (voice.status === 'joined' || voice.status === 'connecting')) {
      void voiceSession.leave();
    } else {
      void voiceSession.join(connection, room, me, activeSessionToken());
    }
  }

  /** React/unreact toggle from a chip or palette button (the reducer's
   * `mine` flag is the source of truth for which verb to send). */
  function toggleReaction(wireId: number, emoji: string, mine: boolean): void {
    connection.send(mine ? Verbs.unreact(room, wireId, emoji) : Verbs.react(room, wireId, emoji));
  }

  // Keybinds (settings-screen_20261005): mute/deafen/survival chords are
  // user-rebindable, stored per origin. `binds` is the handler's snapshot —
  // Settings calls onRebind() and this refreshes it.
  const keybinds = new KeybindStore(browserStore, activeOrigin());
  let binds = $state(keybinds.all());
  function refreshBinds() {
    binds = keybinds.all();
  }
  let settingsOpen = $state(false);
  let switcherOpen = $state(false);

  /** True while focus sits in a text surface — app chords must not fight
   * typing (the existing guard pattern: INPUT/TEXTAREA/contentEditable). */
  function composing(event: KeyboardEvent): boolean {
    const target = event.target as HTMLElement | null;
    return (
      target !== null &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    );
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      if (switcherOpen) {
        switcherOpen = false;
        return;
      }
      if (settingsOpen) {
        settingsOpen = false;
        return;
      }
      if (searchOpen) {
        clearSearch();
        return;
      }
    }
    if (settingsOpen) return; // the modal owns the keyboard while up
    const chord = chordFromEvent(event);
    if (chord !== null && !composing(event)) {
      if (chord === 'ctrl+k') {
        event.preventDefault();
        switcherOpen = true;
        return;
      }
      if (chord === binds.mute && voice?.status === 'joined') {
        event.preventDefault();
        const me = voice.participants.find((p) => p.self);
        voiceSession.setMuted(!(me?.muted ?? false));
        return;
      }
      if (chord === binds.deafen && voice?.status === 'joined') {
        event.preventDefault();
        const me = voice.participants.find((p) => p.self);
        voiceSession.setDeafened(!(me?.deafened ?? false));
        return;
      }
      if (chord === binds.survival) {
        event.preventDefault();
        if (voice) voiceSession.setSurvival(!voice.survival);
        return;
      }
    }
    if (!voice || voice.status !== 'joined') return;
    if (!event.repeat && event.code === voice.settings.pttKey && !composing(event)) {
      voiceSession.setPttHeld(true);
    }
  }

  function handleKeyup(event: KeyboardEvent) {
    if (event.code === (voice?.settings.pttKey ?? 'Space')) voiceSession.setPttHeld(false);
  }

  let messages = $state<ChatEntry[]>([]);
  // Members keyed by account user id when known, else display name — the
  // same name can appear twice on the wire, and a LEFT for another socket of
  // MY account must never remove me. `bot` marks bot accounts (JOINED rode
  // bot=1); backfill names carry no flags (same hole as user ids).
  let members = $state<{ key: string; name: string; bot?: boolean; user?: number }[]>([
    { key: `u:${identity?.user ?? 0}`, name: me, user: identity?.user },
  ]);
  // Member-list mutations (push/reassign mixes) can leave the keyed each
  // stale — the version counter forces the block to re-render, same trick
  // as the reaction chips.
  let membersVersion = $state(0);
  // Reaction aggregates (reactions_20260929): the reducer is plain TS —
  // this version counter makes Svelte re-render the chips when events land.
  const reactionState = new ReactionState(identity?.user ?? null, identity?.name ?? null);
  let reactionsVersion = $state(0);
  // Message editing (message-editing_20261005): live MSGEDITED broadcasts
  // land in the reducer (node-tested in @qord/protocol); the version
  // counter re-renders the affected rows (reactions precedent).
  const editState = new EditState();
  let editsVersion = $state(0);
  // Typing indicators (typing-indicators_20261005): the throttle bounds
  // our announces to ≈1/2s; the reducer holds the room's typers with a
  // 4-second lazy expiry. The version counter re-renders the indicator —
  // a 500 ms tick makes expiry visible without any traffic.
  const typingThrottle = new TypingThrottle();
  const typingState = new TypingState();
  let typingVersion = $state(0);

  function composerInput(): void {
    const now = Date.now();
    if (typingThrottle.due(now)) {
      typingThrottle.mark(now);
      connection.send(Verbs.typing(room));
    }
  }

  /** The composer grows with its content, up to ~6 lines. */
  function autogrow(el: HTMLTextAreaElement): void {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }
  let editingId = $state<number | null>(null);
  let editText = $state('');

  /** The rendered text: a live edit wins over the replayed row. */
  function currentText(m: ChatEntry): string {
    const live = m.wireId !== undefined ? editState.entry(m.wireId) : undefined;
    return live?.text ?? m.text;
  }

  /** The edited stamp from either surface (0/undefined = never). */
  function editedStamp(m: ChatEntry): number | undefined {
    const live = m.wireId !== undefined ? editState.entry(m.wireId) : undefined;
    return live?.editedMs ?? m.editedMs;
  }

  /** Author-only editing (the wire refuses anyone else; the UI just
   * never offers it). Anonymous rows are never editable. */
  function isOwn(m: ChatEntry): boolean {
    return identity !== null && m.senderUid !== undefined && m.senderUid === identity.user;
  }

  function startEdit(m: ChatEntry): void {
    editingId = m.id;
    editText = currentText(m);
  }

  function cancelEdit(): void {
    editingId = null;
    editText = '';
  }

  function saveEdit(): void {
    const m = messages.find((e) => e.id === editingId);
    const text = editText.trim();
    if (m === undefined || m.wireId === undefined || text.length === 0) return;
    connection.send(Verbs.msgEdit(room, m.wireId, text));
    // The row re-renders on the relayed MSGEDITED copy (clients render
    // only what the server feeds back).
    cancelEdit();
  }

  function editKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (editText.trim().length > 0) saveEdit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancelEdit();
    }
  }
  // Channel sidebar state (channel-lifecycle_20260929): reducer in
  // @qord/protocol; the version counter drives Svelte re-renders.
  const channelState = new ChannelListState();
  let channelsVersion = $state(0);
  // Server-wide roster (presence-status_20261005): the reducer is plain TS —
  // the version counter drives re-renders. Idle: hidden >5 min → away,
  // visible → online (client-owned; the server never guesses).
  const rosterState = new RosterState();
  let rosterVersion = $state(0);
  let rosterAway = $state(false);
  let idleTimer: ReturnType<typeof setTimeout> | undefined = $state(undefined);
  let mountedAt = $state(Date.now());
  // Unread + mentions (chat-notifications_20261005): the tracker lives in
  // the notifications glue (module singleton, persists per origin); the
  // version counter re-renders the sidebar badges. Everything before the
  // MEMBERS backfill lands is the AUTH replay — the past never counts.
  // AUTH-burst tracking (history-pagination_20261005): the burst orders
  // MEMBERS/PRESENCE/PUBS before the history replay and ends with a
  // HISTORY_DONE terminator — replayWindow is the between-state, and the
  // DONE's remaining flag is the honest "load older" signal.
  let replayWindow = $state(false);
  let bellOn = $state(notificationsEnabled());
  // History pagination (history-pagination_20261005): the AUTH backfill is
  // capped at 50 — "load older" pages strictly-older history through the
  // HISTORY verb. Paged MSG lines stage until HISTORY_DONE (they must not
  // append, and must never count as unread), then PREPEND with the viewport
  // pinned to the previously-oldest message.
  let historyRemaining = $state(false);
  let historyLoading = $state(false);
  let stagedPage: ChatEntry[] = [];

  let pageBoundary = 0;

  function loadOlder() {
    const oldest = messages.find((m) => m.wireId !== undefined);
    if (historyLoading || oldest === undefined) return;
    historyLoading = true;
    pageBoundary = oldest.wireId!; // live traffic during the page rides ABOVE this
    stagedPage = [];
    connection.send(Verbs.history(room, oldest.wireId!));
  }
  $effect(() => onNotificationsChange(() => channelsVersion++));
  $effect(() => {
    // Typing expiry is lazy in the reducer — this tick makes it visible.
    const timer = setInterval(() => typingVersion++, 500);
    return () => clearInterval(timer);
  });
  $effect(() => {
    // Idle detection (client-owned): hidden ≥ 5 min → away; visible again →
    // online. The 5-min timer only RUNS while hidden (visibilitychange arms
    // it; visibility also clears it).
    const conn = connection;
    const goAway = () => {
      if (rosterAway) return;
      rosterAway = true;
      conn.send(Verbs.rosterSet('away'));
    };
    const goOnline = () => {
      if (!rosterAway) return;
      rosterAway = false;
      conn.send(Verbs.rosterSet('online'));
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (idleTimer !== undefined) {
          clearTimeout(idleTimer);
          idleTimer = undefined;
        }
        goOnline();
      } else if (Date.now() - mountedAt > 60_000) {
        // Long-lived tab hidden: arm the idle timer (in THIS hidden tab the
        // timer may throttle — the drift direction is honest undercounting).
        idleTimer = setTimeout(goAway, 5 * 60_000);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (idleTimer !== undefined) clearTimeout(idleTimer);
    };
  });
  $effect(() => {
    setNotificationIdentity(me);
    setNotificationOpener(onSwitchRoom);
    // Marks the channel seen on switch (clearing its badge); the disposer
    // only clears while this channel is still active (a switch mounts the
    // next Chat before this one unmounts). Badge refresh rides the glue's
    // DEFERRED listener — a signal write inside this effect would loop the
    // scheduler (captured live by the gate's loop log).
    setActiveChannel(room);
  });

  async function onBell() {
    bellOn = await toggleNotifications();
  }
  // A self-addressed LEFT we did not ask for = an archive kick: the room
  // view is dead, the sidebar is the way out.
  let channelArchivedUnderUs = $state(false);
  let status = $state('joined');
  let composer = $state('');
  let listEl: HTMLUListElement | undefined = $state();
  let nextId = 1;

  function memberKey(name: string, user?: number): string {
    return user !== undefined ? `u:${user}` : `n:${name}`;
  }

  function upsertMember(name: string, user?: number, bot?: boolean) {
    const key = memberKey(name, user);
    if (!members.some((m) => m.key === key)) members.push({ key, name, bot, user });
    else members = members.map((m) => (m.key === key && user !== undefined ? { ...m, user } : m));
    members = members;
    membersVersion++;
  }

  function removeMember(name: string, user?: number) {
    // My own ACCOUNT entry never drops via a relay. A self-named LEFT
    // without user= is something else: the identity-correction placeholder
    // (another of my sockets attaching its account) or a namesake guest —
    // both remove their own entry.
    if (identity && user === identity.user) return;
    const key = memberKey(name, user);
    members = members.filter((m) => m.key !== key);
    membersVersion++;
  }

  let watchRelay = $state<WatchRelayState | null>(null);

  // Event subscription rides an EFFECT keyed on the connection prop: a
  // channel switch passes a NEW SfuConnection (App-level reconnect) and the
  // old init-time-only subscription left the client DEAF in the new channel
  // — found live by the notifications gate (the switch-rendered channel
  // looked fine because it was empty).
  function handleEvent(ev: ServerEvent) {
    switch (ev.kind) {
      case 'channels':
        // Header first: clear pending rows; the CHANNEL_ROW events that
        // follow rebuild the map in server-sorted order.
        channelState.replace([]);
        channelsVersion++;
        break;
      case 'channelRow':
        channelState.upsert({
          name: ev.name, kind: ev.chanKind, topic: ev.topic, pos: ev.pos,
          category: ev.category, catPos: ev.catPos, archived: ev.archived,
        });
        channelsVersion++;
        break;
      case 'channel':
        channelState.upsert({
          name: ev.name, kind: ev.chanKind, topic: ev.topic, pos: ev.pos,
          category: ev.category, catPos: ev.catPos, archived: ev.archived,
        });
        if (ev.name === room && ev.archived) channelArchivedUnderUs = true;
        channelsVersion++;
        break;
      case 'left':
        // A self-addressed LEFT we did not ask for = archive kick → banner.
        // NOT every self-named LEFT: the identity correction (another of my
        // sockets attaching its account — two-device login) emits
        // `LEFT <placeholder>` without user= under my display name, and
        // that is not an archive kick.
        if (ev.name === me && ev.user !== undefined && ev.user === identity?.user) {
          channelArchivedUnderUs = true;
        }
        removeMember(ev.name, ev.user);
        break;
      case 'watch':
        watchRelay = { rec: ev.rec, posMs: ev.posMs, playing: ev.state === 'playing', by: ev.by, atMs: ev.atMs };
        break;
      case 'watchTaken':
        if (watchRelay) watchRelay = { ...watchRelay, by: ev.by, atMs: ev.atMs };
        break;
      case 'watchStop':
        watchRelay = null;
        break;
      case 'msg':
        if (historyLoading) {
          // A HISTORY page in flight: stage (never appends, never counts).
          stagedPage = [...stagedPage, {
            id: nextId++,
            from: ev.from,
            tsMs: ev.tsMs,
            text: ev.text,
            wireId: ev.id,
            deleted: ev.deleted === true,
            senderUid: ev.user ?? 0,
            editedMs: ev.editedMs,
          }];
          break;
        }
        // Unread/mentions (chat-notifications_20261005): the AUTH replay
        // burst (after PUBS, until its HISTORY_DONE) never counts; a
        // mention in it still flags so a hidden window can notify.
        feedChatMessage(room, { from: ev.from, text: ev.text, wireId: ev.id, replay: replayWindow });
        channelsVersion++;
        messages.push({
          id: nextId++,
          from: ev.from,
          tsMs: ev.tsMs,
          text: ev.text,
          wireId: ev.id,
          deleted: ev.deleted === true,
          senderUid: ev.user ?? 0,
          editedMs: ev.editedMs,
        });
        messages = messages;
        typingState.clearBy(ev.from); // their indicator served its purpose
        typingVersion++;
        queueMicrotask(scrollToBottom);
        break;
      case 'historyDone':
        if (ev.room !== room) break;
        if (!historyLoading) {
          // The AUTH burst terminator: the replay window closes and the
          // honest remaining flag takes over the load-older control.
          replayWindow = false;
          historyRemaining = ev.remaining;
          break;
        }
        // Terminator of a HISTORY page: prepend the staged burst with the
        // viewport pinned (scroll-anchor preservation).
        {
          historyLoading = false;
          historyRemaining = ev.remaining;
          // Live messages that raced the in-flight page have ids above the
          // boundary — they append in kind instead of prepending.
          const older = stagedPage.filter((m) => (m.wireId ?? Number.MAX_SAFE_INTEGER) < pageBoundary);
          const raced = stagedPage.filter((m) => (m.wireId ?? Number.MAX_SAFE_INTEGER) >= pageBoundary);
          stagedPage = [];
          if (older.length > 0) {
            // Viewport pin, element-relative: remember the topmost rendered
            // message, prepend, then compensate whatever the flush (DOM
            // growth, the control unmounting) did to the scroll position —
            // the anchor message must sit at the same viewport top after.
            const el = listEl;
            const anchor = el?.querySelector('li .text') ?? null;
            const anchorTop = anchor ? anchor.getBoundingClientRect().top : null;
            messages = [...older, ...messages];
            // rAF, not tick: the adjustment must land AFTER the browser's
            // layout+anchoring pass. The scroller is whichever one actually
            // moved — the list when it overflows, else the document (the
            // pane layout lets the list grow unbounded).
            requestAnimationFrame(() => {
              const now = anchor ? anchor.getBoundingClientRect().top : null;
              const drift = now !== null && anchorTop !== null ? now - anchorTop : null;
              if (drift !== null && drift !== 0) {
                if (el && el.scrollHeight > el.clientHeight) el.scrollTop += drift;
                else window.scrollBy(0, drift);
              }
            });
          }
          for (const entry of raced) {
            messages = [...messages, entry];
          }
        }
        break;
      case 'msgdel':
        // Moderation tombstone (moderation-core_20260929): the row keeps
        // its place in history with a placeholder; the cascade clears any
        // reactions.
        messages = messages.map((m) =>
          m.wireId === ev.msg ? { ...m, deleted: true, text: '' } : m);
        reactionState.clear(ev.msg);
        reactionsVersion++;
        break;
      case 'typing':
        // Ephemeral composition signal: ignore our own relay copy (by
        // account id; anonymous sessions fall back to the name), refresh
        // everyone else.
        if (ev.user !== undefined && ev.user === identity?.user) break;
        if (identity === null && ev.name === me) break;
        if (ev.room !== room) break;
        typingState.apply({ name: ev.name, user: ev.user }, Date.now());
        typingVersion++;
        break;
      case 'msgEdited':
        // Live edit (message-editing_20261005): the reducer holds the
        // authoritative text; the version counter re-renders the row. A
        // tombstone never re-appears — the server refuses those edits.
        editState.apply(ev);
        editsVersion++;
        messages = messages.map((m) =>
          m.wireId === ev.msg ? { ...m, text: ev.text, editedMs: ev.editedMs } : m);
        break;
      case 'reactions':
        reactionState.backfill(ev.msg, ev.emoji, ev.count, ev.names);
        reactionsVersion++;
        break;
      case 'reacted':
        reactionState.reacted(ev.msg, ev.user, ev.name, ev.emoji, ev.count);
        reactionsVersion++;
        break;
      case 'unreacted':
        reactionState.unreacted(ev.msg, ev.user, ev.name, ev.emoji, ev.count);
        reactionsVersion++;
        break;
      case 'rosterCount':
        // The ROSTER request doubles as the live-transition subscription.
        rosterState.replace([]);
        rosterVersion++;
        break;
      case 'rosterRow':
        rosterState.apply({ user: ev.user, name: ev.name, state: ev.state, bot: ev.bot });
        rosterVersion++;
        break;
      case 'activity':
        // Cross-channel unread (chat-notifications_20261005): a content-free
        // pointer from a room this account holds membership in — the server
        // already decided the mention flag; there is no text to scan.
        feedChatMessage(ev.room, { from: ev.name, text: '', mentioned: ev.mentioned });
        channelsVersion++;
        break;
      case 'pubs':
        // The AUTH burst orders MEMBERS/PRESENCE/PUBS BEFORE the chat
        // history replay — the replay window opens here and closes at the
        // burst's HISTORY_DONE terminator.
        replayWindow = true;
        break;
      case 'members': {
        // Post-AUTH backfill replaces the provisional list. Backfill names
        // carry no user ids — skip our own name, the user-keyed entry exists.
        const self = members.filter((m) => m.name === me);
        members = self.length > 0 ? self : [{ key: memberKey(me, identity?.user), name: me }];
        for (const name of ev.names) {
          if (name !== me) upsertMember(name);
        }
        membersVersion++;
        break;
      }
      case 'joined':
        upsertMember(ev.name, ev.user, ev.bot);
        break;
      case 'recording':
        if (ev.state === 'started') {
          if (!recordingSids.includes(ev.sid)) recordingSids = [...recordingSids, ev.sid];
        } else {
          recordingSids = recordingSids.filter((sid) => sid !== ev.sid);
        }
        break;
      case 'searched':
        searchResults = [];
        searchExpected = ev.count;
        break;
      case 'searchRow':
        if (searchExpected >= 0 && searchResults.length < searchExpected) {
          searchResults = [...searchResults, { msg: ev.msg, from: ev.from, tsMs: ev.tsMs, text: ev.text }];
          if (searchResults.length >= searchExpected) searchExpected = -1;
        }
        break;
      case 'err':
        status = `error: ${ev.reason}`;
        break;
      case 'ok':
        break;
    }
  }

  $effect(() => {
    const conn = connection;
    conn.send(Verbs.channels());
    conn.send(Verbs.roster());
    const offEvents = conn.events.add(handleEvent);
    const offStatus = conn.status.add((s) => {
      if (s === 'closed') status = 'closed';
    });
    return () => {
      offEvents();
      offStatus();
    };
  });

  function scrollToBottom() {
    listEl?.scrollTo({ top: listEl.scrollHeight });
  }

  function send(event: SubmitEvent) {
    event.preventDefault();
    const text = composer.trim();
    if (text.length === 0) return;
    try {
      connection.sendMessage(text);
      composer = '';
    } catch {
      status = 'closed';
    }
  }

  // Attachments (chat-uploads_20261005): the file uploads to the active
  // origin's member-gated endpoint and the /u link posts as a NORMAL
  // message — zero wire change, embeds ride the same parse as clip links.
  let uploading = $state(false);
  let attachInput: HTMLInputElement | undefined = $state();

  async function attach(files: FileList | File[] | null | undefined) {
    if (!files || uploading) return;
    const session = activeSessionToken();
    if (!session) return;
    uploading = true;
    try {
      for (const file of files) {
        status = `uploading ${file.name}…`;
        const link = await uploadAttachment(activeOrigin(), room, file, session);
        connection.sendMessage(link);
      }
      status = 'joined';
    } catch {
      status = 'error: upload failed';
    } finally {
      uploading = false;
      if (attachInput) attachInput.value = '';
    }
  }

  function onPaste(event: ClipboardEvent) {
    const files = event.clipboardData?.files;
    if (files && files.length > 0) {
      event.preventDefault();
      void attach(files);
    }
  }

  function onDrop(event: DragEvent) {
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      event.preventDefault();
      void attach(files);
    }
  }

  function clockTime(tsMs: number): string {
    const d = new Date(tsMs);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
</script>

<svelte:window onkeydown={handleKeydown} onkeyup={handleKeyup} />

<div class="shell">
  <aside class="rail" title="qord">
    <span class="mark">q</span>
  </aside>

  <nav class="channels">
    <h2>{room}</h2>
    {#if channelArchivedUnderUs}
      <p class="archived-note">this channel was archived — pick another one</p>
    {/if}
    {#key channelsVersion}
      <ChannelSidebar
        {connection}
        channels={channelState}
        unread={unreadEntry}
        activeRoom={room}
        {isAdmin}
        onSwitch={onSwitchRoom}
        onOpenSwitcher={() => (switcherOpen = true)}
      />
    {/key}
    <ul class="channel-list">
      <li
        class="voice-channel"
        class:live={voice?.status === 'joined'}
        role="button"
        tabindex="0"
        onclick={toggleVoice}
        onkeydown={(e) => e.key === 'Enter' && toggleVoice()}
      >
        {voice?.status === 'joined' ? '● voice (live)' : '🔊 voice — join'}
      </li>
    </ul>
    <div class="roster">
      <h3>online — {(rosterVersion, rosterState.entries().length)}</h3>
      <ul>
        {#each (rosterVersion, rosterState.entries()) as entry (entry.user)}
          <li class:away={entry.state === 'away'}>
            <span class="dot" class:away={entry.state === 'away'}></span>
            {entry.name}{entry.bot ? ' [bot]' : ''}{entry.name === me ? ' (you)' : ''}
          </li>
        {/each}
      </ul>
    </div>
    <div class="members">
      <h3>in this room — {members.length}</h3>
      <ul>
        {#each members as member (member.key + ':' + membersVersion)}
          <li>
            {member.name}{member.bot ? ' [bot]' : ''}{member.name === me ? ' (you)' : ''}
            {#if isModerator && member.name !== me}
              <MemberActions
                connection={connection}
                room={room}
                member={member}
                myId={identity?.user}
                myRole={identity?.role ?? 'member'}
                isOwner={isOwner}
              />
            {/if}
          </li>
        {/each}
      </ul>
    </div>
    <ChannelSettings {connection} {room} {members} />
    {#if isModerator}
      <BanList {connection} {room} />
    {/if}
    {#if isAdmin}
      <Invites {connection} {room} />
      <AuditPanel {connection} />
    {/if}
    <Recordings {connection} {identity} {room} {recordingSids} />
    <div class="me">
      <span title={myTag ?? undefined}>{me}{myTag ? '' : ' (guest)'}</span>
      <button type="button" onclick={onLeave}>leave</button>
      {#if identity}
        <button type="button" onclick={logout}>log out</button>
      {/if}
    </div>
  </nav>

  <main class="pane">
    <header>
      <span># {room}{recordingSids.length > 0 ? ' ● REC' : ''}</span>
      <form class="search" onsubmit={runSearch}>
        <input
          bind:value={searchQuery}
          placeholder="search # {room}"
          aria-label="search"
          maxlength="200"
        />
      </form>
      <button
        type="button"
        class="bell"
        onclick={onBell}
        title={bellOn ? 'mentions notify while the window is hidden — click to disable' : 'notify on mentions while the window is hidden — click to enable'}
      >{bellOn ? '🔔' : '🔕'}</button>
      <button
        type="button"
        class="bell"
        onclick={() => (settingsOpen = true)}
        title="settings"
      >⚙</button>
      <span class="status" class:closed={status !== 'joined'}>carrier: ws relay · {status}</span>
    </header>

    {#if searchOpen}
      <div class="search-panel">
        <div class="search-head">
          <span>{searchResults.length} result{searchResults.length === 1 ? '' : 's'} — newest matches ranked first</span>
          <button type="button" onclick={clearSearch}>close</button>
        </div>
        <ul class="search-results">
          {#each searchResults as row (row.msg)}
            <li>
              <span class="who">{row.from}</span>
              <span class="when">{clockTime(row.tsMs)}</span>
              <span class="text">{row.text}</span>
            </li>
          {:else}
            <li class="empty">no matches</li>
          {/each}
        </ul>
      </div>
    {/if}

    {#if voice && (voice.status === 'joined' || voice.status === 'connecting' || voice.status === 'error')}
      <VoicePanel session={voiceSession} voice={voice} keybinds={binds} onLeave={() => voiceSession.leave()} />
    {/if}

    {#if watchRelay}
      <WatchStage {connection} {identity} watch={watchRelay} onLeave={() => (watchRelay = null)} />
    {/if}

    {#if historyRemaining && !historyLoading}
      <button type="button" class="load-older" onclick={loadOlder}>load older</button>
    {:else if historyLoading}
      <span class="load-older loading">loading older messages…</span>
    {/if}

    <ul class="messages" bind:this={listEl}>
      {#each messages as message (message.id)}
        <li>
          <span class="who">{message.from}</span>
          <span class="when">{clockTime(message.tsMs)}</span>
          {#if message.deleted}
            <span class="text tombstone">message deleted</span>
          {:else if editingId === message.id}
            <!-- inline edit (message-editing_20261005): Enter saves,
                 Esc cancels, empty text disables save. Removal is the ✕
                 affordance's job (MSGDEL), not an empty edit. -->
            <form class="edit-box" onsubmit={(e) => { e.preventDefault(); saveEdit(); }}>
              <textarea
                bind:value={editText}
                onkeydown={editKeydown}
                maxlength="2000"
                rows="2"
                aria-label="edit message"
              ></textarea>
              <button type="submit" disabled={editText.trim().length === 0}>save</button>
              <button type="button" onclick={cancelEdit}>cancel</button>
            </form>
          {:else}
            <!-- markdown-lite (markdown-lite_20261005): the ONLY {@html}
                 path in the chat — escape-first renderer. Embed cards below
                 parse the RAW text; search results and tombstones stay
                 plain. Live edits re-render through currentText(). -->
            <span class="text">{@html renderMarkdown((editsVersion, currentText(message)))}</span>
            {#if editedStamp(message) !== undefined}
              <span class="edited" title="edited {new Date(editedStamp(message)!).toLocaleTimeString()}">(edited)</span>
            {/if}
            {#if isOwn(message) && message.wireId !== undefined && editingId === null}
              <button
                type="button"
                class="edit"
                title="edit message"
                onclick={() => startEdit(message)}
              >✎</button>
            {/if}
            {#each parseClipLinks(currentText(message)) as clipId (clipId)}
              <ClipCard shareId={clipId} />
            {/each}
            {#each parseUploadLinks(currentText(message)) as upload (upload.shareId)}
              {#if isImageName(upload.name)}
                <a class="upload-image" href={upload.url} target="_blank" rel="noopener">
                  <img src={upload.url} alt={upload.name} loading="lazy" />
                </a>
              {:else}
                <a class="upload-file" href={upload.url} download={upload.name}>📄 {upload.name}</a>
              {/if}
            {/each}
            {#if message.wireId !== undefined && identity
              && canDeleteMessage({
                myId: identity.user,
                myRole: identity.role,
                effectiveRoomRole: 'member',
                senderUid: message.senderUid ?? 0,
              })}
              <button
                type="button"
                class="del"
                title="delete message"
                onclick={() => connection.send(Verbs.msgDel(message.wireId!))}
              >✕</button>
            {/if}
            {#if message.wireId !== undefined && identity}
              {@const chips = (reactionsVersion, reactionState.chips(message.wireId))}
              <span class="quick-reactions" aria-label="react">
                {#each REACTION_PALETTE as paletteEmoji (paletteEmoji)}
                  <button
                    type="button"
                    title="react {paletteEmoji}"
                    onclick={() => toggleReaction(message.wireId!, paletteEmoji, chips.some((c) => c.emoji === paletteEmoji && c.mine))}
                  >{paletteEmoji}</button>
                {/each}
              </span>
              {#if chips.length > 0}
                <span class="reaction-chips">
                  {#each chips as chip (chip.emoji)}
                    <button
                      type="button"
                      class:mine={chip.mine}
                      title={chip.names.join(', ') + (chip.count > chip.names.length ? ` +${chip.count - chip.names.length}` : '')}
                      onclick={() => toggleReaction(message.wireId!, chip.emoji, chip.mine)}
                    >{chip.emoji} {chip.count}</button>
                  {/each}
                </span>
              {/if}
            {/if}
          {/if}
        </li>
      {:else}
        <li class="empty">no messages yet — say hi</li>
      {/each}
    </ul>

    <div class="typing" aria-live="polite">
      {(typingVersion, typingState.label(Date.now(), identity?.user ?? undefined))}
    </div>
    <form
      class="composer"
      onsubmit={send}
      onpaste={onPaste}
      ondrop={onDrop}
      ondragover={(e) => e.preventDefault()}
    >
      <input
        type="file"
        multiple
        bind:this={attachInput}
        onchange={(e) => void attach((e.currentTarget as HTMLInputElement).files)}
        class="attach-input"
        aria-label="attach files"
        title="attach files"
      />
      <button
        type="button"
        class="attach"
        disabled={uploading}
        title="attach files"
        onclick={() => attachInput?.click()}
      >📎</button>
      <textarea
        bind:value={composer}
        oninput={(e) => { composerInput(); autogrow(e.currentTarget); }}
        onkeydown={(e) => {
          // Enter sends; Shift+Enter is a newline (the multiline compose).
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (composer.trim().length > 0) (e.currentTarget.form as HTMLFormElement).requestSubmit();
          }
        }}
        placeholder="message # {room}"
        aria-label="message"
        maxlength="2000"
        rows="1"
      ></textarea>
      <button class="primary" type="submit" disabled={composer.trim().length === 0}>send</button>
    </form>
  </main>

  {#if settingsOpen && voice}
    <Settings
      {voice}
      session={voiceSession}
      {identity}
      origin={activeOrigin()}
      {keybinds}
      {bellOn}
      onToggleBell={onBell}
      onLogout={logout}
      onLeave={onLeave}
      onClose={() => (settingsOpen = false)}
      onRebind={refreshBinds}
    />
  {/if}

  {#if switcherOpen}
    <QuickSwitcher
      channels={channelState}
      activeRoom={room}
      onSwitch={(name) => {
        switcherOpen = false;
        onSwitchRoom(name);
      }}
      onClose={() => (switcherOpen = false)}
    />
  {/if}
</div>

<style>
  .shell {
    height: 100%;
    display: grid;
    grid-template-columns: 64px 220px 1fr;
  }
  .rail {
    background: var(--bg-0);
    border-right: 1px solid var(--line);
    display: grid;
    place-items: start center;
    padding-top: 18px;
  }
  .mark {
    color: var(--accent);
    font-size: 22px;
    font-weight: 700;
  }
  .archived-note {
    margin: 0 0 0.4rem;
    padding: 0.35rem 0.5rem;
    border-radius: 6px;
    background: rgba(255, 170, 80, 0.15);
    font-size: 0.75rem;
  }
  .channels {
    background: var(--bg-1);
    border-right: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    padding: 12px 0;
  }
  h2 {
    margin: 0 14px 10px;
    font-size: 15px;
  }
  .channel-list,
  .members ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .channel-list li {
    padding: 6px 14px;
    color: var(--fg-1);
    cursor: default;
  }
  .channel-list li.active {
    background: var(--bg-3);
    color: var(--fg-0);
    border-radius: 6px;
    margin: 0 8px;
    padding: 6px;
  }
  .channel-list li.muted {
    color: var(--fg-2);
  }
  .channel-list li.voice-channel {
    cursor: pointer;
  }
  .channel-list li.voice-channel:hover {
    color: var(--fg-0);
  }
  .channel-list li.voice-channel.live {
    color: var(--accent);
  }
  .roster {
    margin-top: 8px;
    padding: 8px 14px 0;
  }
  .roster h3 {
    margin: 0 0 4px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--fg-2);
  }
  .roster ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .roster li {
    color: var(--fg-1);
    font-size: 13px;
    padding: 1px 0;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .roster li.away {
    color: var(--fg-2);
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
    flex: none;
  }
  .dot.away {
    background: transparent;
    border: 1px solid var(--fg-2);
  }
  .members {
    margin-top: auto;
    border-top: 1px solid var(--line);
    padding: 10px 14px 0;
  }
  .members h3 {
    margin: 0 0 6px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--fg-2);
  }
  .members li {
    color: var(--fg-1);
    font-size: 13px;
    padding: 2px 0;
  }
  .me {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
  }
  .me span {
    font-size: 13px;
    color: var(--fg-0);
  }
  .me button {
    font-size: 12px;
    padding: 4px 10px;
  }
  .pane {
    /* Flex column, not a 4-row grid: with no voice session mounted there are
       only header/messages/composer and the composer would land in the 1fr
       row, swallowing the pane (pre-existing, surfaced by the identity live
       check). messages takes the free space in both layouts. */
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .pane > .messages {
    flex: 1;
    min-height: 0;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 18px;
    border-bottom: 1px solid var(--line);
    font-size: 14px;
  }
  .status {
    color: var(--fg-2);
    font-size: 12px;
  }
  .status.closed {
    color: var(--danger);
  }
  .bell {
    background: none;
    border: none;
    cursor: pointer;
    font-size: 14px;
    padding: 2px 6px;
    opacity: 0.8;
  }
  .bell:hover {
    opacity: 1;
  }
  .search input {
    width: 180px;
    font-size: 12px;
    padding: 4px 8px;
  }
  .search-panel {
    border-bottom: 1px solid var(--line);
    background: var(--bg-1);
    padding: 8px 18px;
    font-size: 13px;
  }
  .search-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    color: var(--fg-2);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-bottom: 6px;
  }
  .search-head button {
    font-size: 11px;
    padding: 2px 8px;
  }
  .search-results {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 180px;
    overflow-y: auto;
  }
  .search-results li {
    display: flex;
    gap: 8px;
    align-items: baseline;
  }
  .search-results .who {
    color: var(--accent);
    font-weight: 600;
  }
  .search-results .when {
    color: var(--fg-2);
    font-size: 11px;
  }
  .search-results .text {
    color: var(--fg-0);
    word-break: break-word;
  }
  .search-results .empty {
    color: var(--fg-2);
  }
  .load-older {
    align-self: center;
    background: none;
    border: 1px solid var(--line);
    border-radius: 6px;
    color: var(--fg-1);
    cursor: pointer;
    font-size: 12px;
    padding: 4px 14px;
  }
  .load-older:hover {
    color: var(--fg-0);
    border-color: var(--fg-2);
  }
  .load-older.loading {
    border: none;
    color: var(--fg-2);
    cursor: default;
    font-size: 11px;
  }
  .messages {
    list-style: none;
    margin: 0;
    padding: 14px 18px;
    overflow-y: auto;
    overflow-anchor: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .messages li {
    display: flex;
    gap: 8px;
    align-items: baseline;
    font-size: 14px;
    flex-wrap: wrap;
    position: relative;
  }
  /* Quick palette reveals on row hover; chips always show once present. */
  .quick-reactions {
    display: none;
    gap: 2px;
    margin-left: auto;
  }
  .messages li:hover .quick-reactions,
  .quick-reactions:focus-within {
    display: inline-flex;
  }
  .quick-reactions button {
    border: none;
    background: transparent;
    cursor: pointer;
    font-size: 13px;
    padding: 0 2px;
    opacity: 0.75;
  }
  .quick-reactions button:hover {
    opacity: 1;
    transform: scale(1.15);
  }
  .reaction-chips {
    display: inline-flex;
    gap: 4px;
    flex-basis: 100%;
    padding-left: 2px;
  }
  .reaction-chips button {
    border: 1px solid var(--line);
    background: transparent;
    color: var(--fg-1);
    border-radius: 10px;
    font-size: 12px;
    padding: 0 7px;
    cursor: pointer;
  }
  .reaction-chips button.mine {
    border-color: var(--accent);
    color: var(--accent);
  }
  .messages .who {
    color: var(--accent);
    font-weight: 600;
    min-width: 0;
  }
  .messages .when {
    color: var(--fg-2);
    font-size: 11px;
  }
  .messages .text {
    color: var(--fg-0);
    word-break: break-word;
    white-space: pre-wrap;
  }
  .messages .empty {
    color: var(--fg-2);
    justify-content: center;
  }
  .composer {
    display: flex;
    gap: 10px;
    padding: 14px 18px;
    border-top: 1px solid var(--line);
  }
  .composer textarea {
    flex: 1;
    background: var(--bg-2);
    border: 1px solid var(--line);
    border-radius: 8px;
    color: var(--fg-0);
    padding: 8px 12px;
    font-size: 13px;
    font-family: inherit;
    resize: none;
    overflow-y: hidden;
    line-height: 1.4;
  }
  .composer textarea:focus {
    outline: none;
    border-color: var(--accent);
  }
  .attach {
    background: none;
    border: 1px solid var(--line);
    border-radius: 6px;
    cursor: pointer;
    font-size: 14px;
    padding: 4px 8px;
    opacity: 0.8;
  }
  .attach:hover {
    opacity: 1;
  }
  .attach:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .attach-input {
    display: none;
  }
  .upload-image {
    flex-basis: 100%;
    max-width: min(360px, 100%);
  }
  .upload-image img {
    display: block;
    max-width: 100%;
    max-height: 240px;
    border-radius: 8px;
    border: 1px solid var(--line);
  }
  .upload-file {
    flex-basis: 100%;
    color: var(--accent);
    font-size: 13px;
  }
  .edited {
    color: var(--fg-2);
    font-size: 10px;
  }
  .edit {
    background: none;
    border: none;
    cursor: pointer;
    opacity: 0;
    padding: 0 0.15rem;
  }
  li:hover .edit {
    opacity: 0.6;
  }
  .edit-box {
    display: flex;
    flex: 1;
    gap: 6px;
    align-items: flex-start;
  }
  .edit-box textarea {
    flex: 1;
    background: var(--bg-2);
    border: 1px solid var(--accent);
    border-radius: 6px;
    color: var(--fg-0);
    padding: 5px 8px;
    font-size: 13px;
    font-family: inherit;
    resize: vertical;
  }
  .edit-box textarea:focus {
    outline: none;
  }
  .edit-box button {
    font-size: 11px;
  }
  .typing {
    min-height: 16px;
    font-size: 11px;
    color: var(--fg-2);
    padding: 0 2px;
  }
  .text.tombstone {
    font-style: italic;
    color: var(--fg-2);
  }
</style>
