/**
 * Microphone capture — ported from qov-sp call.ts startMic (handoff §6):
 * 16 kHz mono AudioContext cut from the browser's processing chain
 * (echoCancellation / noiseSuppression / autoGainControl via getUserMedia
 * constraints — the AEC gate requirement). ScriptProcessor routes through a
 * zero-gain sink so the callback fires while nothing is monitored.
 *
 * Browser-only module: the pure logic it feeds lives in @qord/voice.
 */

import { MULTIRATE } from '@qord/voice';

export interface MicCapture {
  readonly sampleRate: number;
  /** Subscribe to raw capture blocks (~1024 samples). Returns an unsubscriber. */
  onSamples(handler: (samples: Float32Array) => void): () => void;
  stop(): Promise<void>;
}

export interface MicCaptureOptions {
  /** Force-enable the gate externally (push-to-talk). */
  pttHeld?: () => boolean;
}

export async function openMic(deviceId?: string | null): Promise<MicCapture> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      // Settings device pick (settings-screen_20261005): absent → the
      // browser default; present → exact so an unplugged-then-changed
      // default label never silently reroutes capture.
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
  });
  const ctx = new AudioContext({ sampleRate: MULTIRATE.sampleRate });
  await ctx.resume();
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(1024, 1, 1);
  const sink = ctx.createGain();
  sink.gain.value = 0; // ScriptProcessor only fires when routed to a destination

  const handlers = new Set<(samples: Float32Array) => void>();
  processor.onaudioprocess = (event) => {
    const samples = event.inputBuffer.getChannelData(0);
    for (const handler of handlers) handler(samples);
  };

  source.connect(processor);
  processor.connect(sink);
  sink.connect(ctx.destination);

  return {
    sampleRate: ctx.sampleRate,
    onSamples(handler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    async stop() {
      processor.onaudioprocess = null;
      processor.disconnect();
      source.disconnect();
      for (const track of stream.getTracks()) track.stop();
      await ctx.close();
    },
  };
}
