/**
 * The PcmSource contract (bot-file-playback_20260925): the ONE seam between
 * any audio decoder and the bot QOA encode path. A source delivers
 * pull-based frames of 16 kHz mono float samples — exactly what
 * QovEncoder.encodeAudio (QOA) and MULTIRATE expect — so the sender loop
 * never knows where the audio came from.
 *
 * Third-party decoders (MP3, Ogg, …) implement this interface; nothing in
 * qord imports a decoder the repo does not ship.
 */

/** Output rate of every PcmSource — matches @qord/voice MULTIRATE. */
export const PCM_SOURCE_RATE = 16000;

/** Samples per pulled frame: 100 ms at 16 kHz (example-bot cadence). */
export const FRAME_SAMPLES = 1600;

export interface PcmSource {
  /** Total frames readFrame() will yield, or -1 when unknown. */
  readonly frames: number;
  /**
   * Pull the next frame: exactly FRAME_SAMPLES samples, or a shorter final
   * frame at end of stream. Returns null once exhausted (stably).
   * Sync by design — WASM/async decoders buffer internally.
   */
  readFrame(): Float32Array | null;
  /** Release underlying resources; safe to call more than once. */
  close(): void;
}
