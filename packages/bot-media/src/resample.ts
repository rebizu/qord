/**
 * Streaming linear resampler (bot-file-playback_20260925 phase 2): pushes
 * native-rate mono samples in, emits toRate samples out. Continuity across
 * pushes is guaranteed by holding the boundary sample — DC inputs map to
 * the exact same DC output, and tone frequency is preserved to well under
 * a cycle per second. Chosen over windowed-sinc: bot playback quality at
 * a fraction of the code and test surface (owner decision, spec phase 2).
 */
export class LinearResampler {
  private readonly step: number;
  private last: number | null = null;
  /** Fractional position between last and next input sample, in input samples. */
  private pos = 0;

  constructor(readonly fromRate: number, readonly toRate: number) {
    if (!(fromRate > 0) || !(toRate > 0)) throw new Error('resampler rates must be positive');
    this.step = fromRate / toRate;
  }

  /** Feed native-rate samples; emissions go to the callback. */
  push(samples: Float32Array | number[], emit: (s: number) => void): void {
    for (let i = 0; i < samples.length; i++) {
      const cur = samples[i]!;
      if (this.last === null) {
        // first sample ever: emit it verbatim, start interpolating from it
        this.last = cur;
        emit(cur);
        this.pos = this.step;
        continue;
      }
      while (this.pos <= 1) {
        emit(this.last + (cur - this.last) * this.pos);
        this.pos += this.step;
      }
      this.last = cur;
      this.pos -= 1;
    }
  }

  /** End of input: hold the final sample for any remaining sub-step. */
  flush(emit: (s: number) => void): void {
    if (this.last !== null && this.pos <= 1) {
      emit(this.last);
      this.pos += this.step;
    }
    this.last = null;
  }
}
