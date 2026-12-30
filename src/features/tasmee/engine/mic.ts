/**
 * Microphone capture as 16 kHz mono PCM, kept in memory only.
 *
 * - The browser's own noise suppression and gain control are asked for, and an 80 Hz high-pass
 *   filter removes hum, rumble and handling noise before anything else sees the signal.
 * - When the device allows it the audio graph itself runs at 16 kHz, so the browser does a proper
 *   (anti-aliased) resampling; otherwise a box-filtered resampler is used.
 * - The capture worklet batches ~64 ms of audio per message instead of posting every 8 ms block,
 *   and stop() flushes what it still holds, so the very last word is never cut off.
 * - 20 ms frame energies are kept for voice-activity detection (see listen.ts).
 */
export const SR = 16000;
export const FRAME = 320; // 20 ms at 16 kHz

const WORKLET = `
class SanadCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(1024);
    this.n = 0;
    this.port.onmessage = (e) => {
      if (e.data === 'flush') { this.send(); this.port.postMessage('flushed'); }
    };
  }
  send() {
    if (this.n > 0) { this.port.postMessage(this.buf.slice(0, this.n)); this.n = 0; }
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      if (this.n + ch.length > this.buf.length) this.send();
      this.buf.set(ch, this.n);
      this.n += ch.length;
      if (this.n >= this.buf.length) this.send();
    }
    return true;
  }
}
registerProcessor('sanad-capture', SanadCapture);
`;

/** Ask for the mic with the platform's speech processing (noise suppression, gain). */
export function micConstraints(): MediaTrackConstraints {
  return {
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: true,
    autoGainControl: true,
    // Chrome / Android WebView names; ignored elsewhere
    ...({ googNoiseSuppression: true, googHighpassFilter: true } as object),
  };
}

export class MicCapture {
  private chunks: Float32Array[] = [];
  private length = 0;
  /** samples already released from the start (positions stay absolute) */
  private dropped = 0;
  /** RMS of each complete 20 ms frame */
  readonly energies: number[] = [];
  private frameAcc = 0;
  private frameN = 0;
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private stopped = false;
  // streaming resampler state
  private ratio = 1;
  private pos = 0;
  private carry: Float32Array = new Float32Array(0);
  onLevel?: (rms: number) => void;

  get samples() {
    return this.length;
  }

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() });
    try {
      await this.buildGraph(true);
    } catch {
      // some engines cannot connect a mic to a context running at another rate
      await this.ctx?.close().catch(() => {});
      await this.buildGraph(false);
    }
  }

  private async buildGraph(at16k: boolean) {
    const ctx = at16k ? new AudioContext({ sampleRate: SR, latencyHint: 'interactive' }) : new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this.ratio = ctx.sampleRate / SR;
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    try {
      await ctx.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const src = ctx.createMediaStreamSource(this.stream!);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 80;
    hp.Q.value = 0.7;
    this.node = new AudioWorkletNode(ctx, 'sanad-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
    this.node.port.onmessage = (e: MessageEvent<Float32Array | string>) => { if (typeof e.data !== 'string' && !this.stopped) this.push(e.data); };
    src.connect(hp).connect(this.node);
    // keep the graph pulling without making sound
    const mute = ctx.createGain();
    mute.gain.value = 0;
    this.node.connect(mute).connect(ctx.destination);
    if (ctx.state === 'suspended') await ctx.resume();
  }

  /** Box-filtered linear resampling to 16 kHz (only when the graph could not run at 16 kHz). */
  private push(input: Float32Array) {
    if (this.ratio === 1) { this.append(input); return; }
    const buf = new Float32Array(this.carry.length + input.length);
    buf.set(this.carry);
    buf.set(input, this.carry.length);
    const r = this.ratio;
    const outLen = Math.max(0, Math.floor((buf.length - this.pos - r) / r));
    const out = new Float32Array(outLen);
    let p = this.pos;
    for (let i = 0; i < outLen; i++) {
      const a = Math.floor(p);
      const b = Math.min(buf.length - 1, Math.floor(p + r));
      let s = 0;
      for (let k = a; k <= b; k++) s += buf[k];
      out[i] = s / (b - a + 1);
      p += r;
    }
    const used = Math.floor(p);
    this.carry = buf.slice(used);
    this.pos = p - used;
    if (out.length) this.append(out);
  }

  private append(out: Float32Array) {
    this.chunks.push(out);
    this.length += out.length;
    let peak = -1;
    for (let i = 0; i < out.length; i++) {
      this.frameAcc += out[i] * out[i];
      if (++this.frameN === FRAME) {
        const rms = Math.sqrt(this.frameAcc / FRAME);
        this.energies.push(rms);
        peak = Math.max(peak, rms);
        this.frameAcc = 0;
        this.frameN = 0;
      }
    }
    // one level update per message (~15 per second), not one per frame
    if (peak >= 0) this.onLevel?.(peak);
  }

  /** Release the audio before `before` (a take can last as long as the reciter wants). */
  trim(before: number) {
    let n = 0;
    let end = this.dropped;
    while (n < this.chunks.length - 1 && end + this.chunks[n].length <= before) end += this.chunks[n++].length;
    if (n > 0) { this.chunks.splice(0, n); this.dropped = end; }
  }

  /** Copy of samples [from, to). */
  slice(from: number, to = this.length): Float32Array {
    to = Math.min(to, this.length);
    from = Math.max(this.dropped, from);
    const out = new Float32Array(Math.max(0, to - from));
    let offset = this.dropped;
    for (const c of this.chunks) {
      const start = offset;
      const end = offset + c.length;
      offset = end;
      if (end <= from) continue;
      if (start >= to) break;
      const a = Math.max(from, start) - start;
      const b = Math.min(to, end) - start;
      out.set(c.subarray(a, b), start + a - from);
    }
    return out;
  }

  /** Stop at once; the audio still inside the worklet (≤ 64 ms) is kept. */
  async stop(): Promise<void> {
    const node = this.node;
    if (node && !this.stopped) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 150);
        node.port.addEventListener('message', (e) => { if (e.data === 'flushed') { clearTimeout(t); resolve(); } });
        node.port.postMessage('flush');
      });
    }
    this.stopped = true;
    this.stream?.getTracks().forEach((t) => t.stop());
    node?.port.close();
    node?.disconnect();
    await this.ctx?.close().catch(() => {});
    this.node = null;
    this.stream = null;
    this.ctx = null;
  }

  /** The take (its last minutes, when it was long) as a 16-bit WAV, for playback. */
  toWav(): Blob {
    const pcm = this.slice(0);
    const view = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const str = (o: number, s: string) => [...s].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF');
    view.setUint32(4, 36 + pcm.length * 2, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, SR, true);
    view.setUint32(28, SR * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    str(36, 'data');
    view.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
    return new Blob([view], { type: 'audio/wav' });
  }
}
