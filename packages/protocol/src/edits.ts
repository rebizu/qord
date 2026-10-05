/**
 * Message-edit client state (message-editing_20261005): the live
 * MSGEDITED broadcasts keyed by wire message id. Framework-free plain TS —
 * the Svelte pane reads it through a version counter (reactions
 * precedent). History replay carries the stamp on the MSG line itself
 * (`edited_ms`), so this map only holds LIVE edits; the render path
 * prefers an entry here over the replayed row.
 */

export interface EditedMessage {
  msg: number;
  user: number;
  name: string;
  text: string;
  editedMs: number;
}

export class EditState {
  private readonly byMsg = new Map<number, EditedMessage>();

  /** Applies a MSGEDITED broadcast. Last write wins — duplicate or late
   * relays converge, and an id the local list has never seen (fresh
   * backfill ordering) records harmlessly. */
  apply(edit: EditedMessage): void {
    this.byMsg.set(edit.msg, { ...edit });
  }

  /** The live edit for a message id, or undefined when never edited
   * in-session (history rows carry their own edited_ms). */
  entry(msg: number): EditedMessage | undefined {
    return this.byMsg.get(msg);
  }
}
