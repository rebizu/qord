/**
 * Undo/redo history (editor-tools_20260924 phase 2): a bounded stack of
 * serialized EDL states. The page commits after each completed mutation and
 * loads the state this stack returns — pure string handling, exactly
 * testable.
 */

export class HistoryStack {
  private stack: string[];
  private index: number;

  constructor(initial: string, private cap = 100) {
    if (cap < 1) throw new Error('history cap must be ≥ 1');
    this.stack = [initial];
    this.index = 0;
  }

  get canUndo(): boolean {
    return this.index > 0;
  }

  get canRedo(): boolean {
    return this.index < this.stack.length - 1;
  }

  get current(): string {
    return this.stack[this.index]!;
  }

  /** Call after a completed mutation with the new state. Anything after the
   * current position (a redo branch) is discarded; the oldest state drops
   * when the cap is reached. */
  commit(next: string): void {
    if (next === this.stack[this.index]) return;
    this.stack.splice(this.index + 1);
    this.stack.push(next);
    while (this.stack.length > this.cap) this.stack.shift();
    this.index = this.stack.length - 1;
  }

  /** Steps back and returns that state, or null at the oldest end. */
  undo(): string | null {
    if (!this.canUndo) return null;
    this.index--;
    return this.stack[this.index]!;
  }

  /** Steps forward and returns that state, or null at the newest end. */
  redo(): string | null {
    if (!this.canRedo) return null;
    this.index++;
    return this.stack[this.index]!;
  }
}
