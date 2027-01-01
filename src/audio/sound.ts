import type { PerspectiveCamera, Vector3 } from 'three';
import { clamp } from '../sim/math';
import type { HostId } from '../sim/types';

const VOWELS = [
  [730, 1090, 2440],
  [530, 1840, 2480],
  [390, 1990, 2550],
  [570, 840, 2410],
  [440, 1020, 2240],
  [640, 1190, 2390],
];

/** Synthesises all effects from tones and noise, and plays the recorded voices. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private room!: GainNode;
  private dull!: BiquadFilterNode;
  private wet!: GainNode;
  private noise!: AudioBuffer;
  private wings!: {
    a: OscillatorNode;
    b: OscillatorNode;
    c: OscillatorNode;
    gain: GainNode;
    tone: BiquadFilterNode;
    trem: OscillatorNode;
  };
  private zap!: { gain: GainNode; pan: PannerNode };
  private flow!: GainNode;
  private tension!: { gain: GainNode; osc: OscillatorNode };
  private readonly voices = new Map<string, AudioBuffer>();
  private readonly talking = new Map<
    HostId,
    { source: AudioBufferSourceNode; out: GainNode; pan: PannerNode; since: number }
  >();
  volume = 0.8;

  /** Must be called from a click or key press, as browsers require. */
  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const c = (this.ctx = new AudioContext());
    this.master = c.createGain();
    this.master.gain.value = this.volume;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 5;
    this.master.connect(comp).connect(c.destination);
    this.dull = c.createBiquadFilter();
    this.dull.type = 'lowpass';
    this.dull.frequency.value = 18000;
    this.room = c.createGain();
    this.room.connect(this.dull).connect(this.master);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const n = this.noise.getChannelData(0);
    for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
    // Room reverb.
    const len = Math.floor(c.sampleRate * 0.7),
      ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        lp += (Math.random() * 2 - 1 - lp) * 0.45;
        d[i] = lp * Math.exp(-i / (c.sampleRate * 0.13));
      }
    }
    const conv = c.createConvolver();
    conv.buffer = ir;
    this.wet = c.createGain();
    this.wet.gain.value = 0.35;
    this.wet.connect(conv).connect(this.room);
    // Wings: two slightly detuned tones that beat against each other.
    const gain = c.createGain();
    gain.gain.value = 0;
    const tone = c.createBiquadFilter();
    tone.type = 'bandpass';
    tone.frequency.value = 1100;
    tone.Q.value = 0.55;
    const mk = (type: OscillatorType, f: number, g: number) => {
      const o = c.createOscillator(),
        q = c.createGain();
      o.type = type;
      o.frequency.value = f;
      q.gain.value = g;
      o.connect(q).connect(tone);
      o.start();
      return o;
    };
    const a = mk('sawtooth', 430, 0.5),
      b = mk('sawtooth', 434, 0.5),
      d = mk('triangle', 860, 0.35),
      trem = c.createOscillator(),
      depth = c.createGain();
    trem.frequency.value = 27;
    depth.gain.value = 0.012;
    tone.connect(gain).connect(this.master);
    trem.connect(depth).connect(gain.gain);
    trem.start();
    this.wings = { a, b, c: d, gain, tone, trem };
    // Ambience: night outside, zapper hum, television.
    const zg = c.createGain(),
      zp = this.panner(0.4, 1.7);
    zg.gain.value = 0.05;
    for (const [f, g] of [
      [100, 0.6],
      [200, 0.35],
      [300, 0.25],
      [700, 0.05],
    ]) {
      const o = c.createOscillator(),
        q = c.createGain();
      o.type = f > 500 ? 'sawtooth' : 'sine';
      o.frequency.value = f;
      q.gain.value = g;
      o.connect(q).connect(zg);
      o.start();
    }
    zg.connect(zp).connect(this.room);
    this.zap = { gain: zg, pan: zp };
    this.flow = c.createGain();
    this.flow.gain.value = 0;
    const fs = c.createBufferSource(),
      ff = c.createBiquadFilter();
    fs.buffer = this.noise;
    fs.loop = true;
    ff.type = 'lowpass';
    ff.frequency.value = 210;
    ff.Q.value = 4;
    fs.connect(ff).connect(this.flow).connect(this.master);
    fs.start();
    const tg = c.createGain(),
      to = c.createOscillator();
    tg.gain.value = 0;
    to.type = 'sawtooth';
    to.frequency.value = 58;
    const tf = c.createBiquadFilter();
    tf.type = 'lowpass';
    tf.frequency.value = 260;
    to.connect(tf).connect(tg).connect(this.master);
    to.start();
    this.tension = { gain: tg, osc: to };
    const hiss = c.createBufferSource(),
      hf = c.createBiquadFilter(),
      hg = c.createGain();
    hiss.buffer = this.noise;
    hiss.loop = true;
    hf.type = 'lowpass';
    hf.frequency.value = 420;
    hg.gain.value = 0.012;
    hiss.connect(hf).connect(hg).connect(this.room);
    hiss.start();
    this.crickets = this.panner(0.7, 1.2);
    this.crickets.connect(this.room);
    this.tv = this.panner(0.6, 1.3);
    this.tv.connect(this.room);
    // Fan: a motor hum at the fan, and rushing air at the ears.
    const air = c.createBufferSource(),
      tone2 = c.createBiquadFilter(),
      rush = c.createGain();
    air.buffer = this.noise;
    air.loop = true;
    tone2.type = 'bandpass';
    tone2.Q.value = 0.5;
    rush.gain.value = 0;
    air.connect(tone2).connect(rush).connect(this.room);
    air.start();
    this.breeze = { gain: rush, tone: tone2 };
    const motor = c.createGain(),
      at = this.panner(0.5, 1.3),
      low = c.createBiquadFilter();
    motor.gain.value = 0;
    low.type = 'lowpass';
    low.frequency.value = 480;
    for (const f of [96, 193, 20]) {
      const o = c.createOscillator();
      o.type = f < 50 ? 'sine' : 'triangle';
      o.frequency.value = f;
      o.connect(low);
      o.start();
    }
    air.connect(low);
    low.connect(motor).connect(at).connect(this.room);
    this.motor = { gain: motor, pan: at };
  }
  private crickets!: PannerNode;
  private breeze!: { gain: GainNode; tone: BiquadFilterNode };
  private motor!: { gain: GainNode; pan: PannerNode };
  private tv!: PannerNode;
  private nextChirp = 0;
  private nextMutter = 0;
  private panner(ref = 0.5, roll = 1.2) {
    const p = this.ctx!.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = ref;
    p.rolloffFactor = roll;
    return p;
  }
  private put(p: PannerNode, v: Vector3) {
    p.positionX.value = v.x;
    p.positionY.value = v.y;
    p.positionZ.value = v.z;
  }
  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }
  places(zapper: Vector3, window: Vector3, tv: Vector3, fan: Vector3) {
    if (!this.ctx) return;
    this.put(this.zap.pan, zapper);
    this.put(this.crickets, window);
    this.put(this.tv, tv);
    this.put(this.motor.pan, fan);
  }
  suspend() {
    void this.ctx?.suspend();
  }

  /** Called once per frame. flying: 0 landed, 1 airborne. inside: strength of the blood view, 0 to 1. */
  update(
    cam: PerspectiveCamera,
    s: {
      flying: number;
      speed: number;
      load: number;
      turn: number;
      inside: number;
      danger: number;
      zap: number;
      slow: boolean;
      /** Strength of the wind here, 0 to 1, and whether the fan runs. */
      wind: number;
      fan: boolean;
      day: boolean;
    },
  ) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime,
      L = c.listener,
      e = cam.matrixWorld.elements,
      set = (p: AudioParam | undefined, v: number) => p?.setTargetAtTime(v, t, 0.02);
    if (L.positionX) {
      set(L.positionX, e[12]);
      set(L.positionY, e[13]);
      set(L.positionZ, e[14]);
      set(L.forwardX, -e[8]);
      set(L.forwardY, -e[9]);
      set(L.forwardZ, -e[10]);
      set(L.upX, e[4]);
      set(L.upY, e[5]);
      set(L.upZ, e[6]);
    }
    const f =
        (405 +
          105 * clamp(s.speed / 2, 0, 1.6) -
          70 * s.load +
          16 * Math.sin(t * 2.7) +
          26 * Math.abs(s.turn)) *
        (s.slow ? 0.45 : 1),
      w = this.wings;
    w.a.frequency.setTargetAtTime(f, t, 0.05);
    w.b.frequency.setTargetAtTime(f * 1.011 + 1.5, t, 0.05);
    w.c.frequency.setTargetAtTime(f * 2, t, 0.05);
    w.tone.frequency.setTargetAtTime(900 + f, t, 0.08);
    w.gain.gain.setTargetAtTime(
      s.flying * (0.045 + 0.03 * s.load + 0.02 * clamp(s.speed / 2, 0, 1)),
      t,
      0.05,
    );
    this.dull.frequency.setTargetAtTime(18000 * (1 - s.inside) + 380 * s.inside, t, 0.12);
    this.flow.gain.setTargetAtTime(0.16 * s.inside, t, 0.15);
    this.zap.gain.gain.setTargetAtTime(0.05 + 0.22 * s.zap, t, 0.08);
    this.tension.gain.gain.setTargetAtTime(0.1 * s.danger ** 2, t, 0.1);
    this.tension.osc.frequency.setTargetAtTime(52 + 24 * s.danger, t, 0.1);
    this.breeze.gain.gain.setTargetAtTime(0.34 * s.wind * (1 - 0.8 * s.inside), t, 0.12);
    this.breeze.tone.frequency.setTargetAtTime(420 + 500 * s.wind + 120 * Math.sin(t * 3.1), t, 0.1);
    this.motor.gain.gain.setTargetAtTime(s.fan ? 0.05 : 0, t, 0.3);
    if (t > this.nextChirp && s.day) this.birdsong(t);
    else if (t > this.nextChirp) {
      this.nextChirp = t + 0.9 + Math.random() * 1.3;
      const n = 3 + Math.floor(Math.random() * 3),
        base = 4100 + Math.random() * 500;
      for (let i = 0; i < n; i++) this.tone(base, t + i * 0.055, 0.035, 0.02, 'sine', this.crickets);
    }
    if (t > this.nextMutter) {
      this.nextMutter = t + 1.6 + Math.random() * 2.5;
      this.speak(130 + Math.random() * 60, 1, 0.13, 4 + Math.floor(Math.random() * 7), 0.035, this.tv, 900);
    }
  }

  private birdsong(t: number) {
    this.nextChirp = t + 1.2 + Math.random() * 2.6;
    const base = 2300 + Math.random() * 1500,
      n = 2 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++)
      this.tone(
        base * (1 + 0.18 * Math.sin(i * 2.1)),
        t + i * 0.13,
        0.1,
        0.035,
        'sine',
        this.crickets,
        i % 2 ? 1.3 : 0.75,
      );
  }

  private tone(
    f: number,
    at: number,
    len: number,
    vol: number,
    type: OscillatorType = 'sine',
    to: AudioNode = this.master,
    slide = 1,
  ) {
    const c = this.ctx!,
      o = c.createOscillator(),
      g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, at);
    if (slide !== 1) o.frequency.exponentialRampToValueAtTime(f * slide, at + len);
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol, at + Math.min(0.012, len * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    o.connect(g).connect(to);
    o.start(at);
    o.stop(at + len + 0.02);
  }
  private burst(
    at: number,
    len: number,
    vol: number,
    f0: number,
    f1: number,
    q: number,
    to: AudioNode,
    type: BiquadFilterType = 'bandpass',
    attack = 0.002,
  ) {
    const c = this.ctx!,
      s = c.createBufferSource(),
      f = c.createBiquadFilter(),
      g = c.createGain();
    s.buffer = this.noise;
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, at);
    f.frequency.exponentialRampToValueAtTime(f1, at + len);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(vol, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    s.connect(f).connect(g).connect(to);
    s.start(at, Math.random());
    s.stop(at + len + 0.02);
  }
  private at(p: Vector3, ref = 0.35, roll = 1) {
    const n = this.panner(ref, roll);
    this.put(n, p);
    n.connect(this.room);
    n.connect(this.wet);
    setTimeout(() => n.disconnect(), 5000);
    return n;
  }
  private get now() {
    return this.ctx?.currentTime ?? 0;
  }

  heartbeat(strength: number) {
    if (!this.ctx) return;
    const t = this.now;
    this.tone(62, t, 0.17, 0.5 * strength, 'sine', this.master, 0.6);
    this.tone(50, t + 0.17, 0.2, 0.34 * strength, 'sine', this.master, 0.6);
  }
  pierce() {
    if (!this.ctx) return;
    const t = this.now;
    this.burst(t, 0.09, 0.2, 2600, 700, 2, this.master);
    this.tone(190, t, 0.12, 0.16, 'triangle', this.master, 0.4);
  }
  land() {
    if (!this.ctx) return;
    const t = this.now;
    for (let i = 0; i < 4; i++) this.burst(t + i * 0.028, 0.03, 0.06, 1900 + i * 200, 900, 3, this.master);
  }
  whoosh(p: Vector3, len: number) {
    if (!this.ctx) return;
    const t = this.now;
    this.burst(t, len, 0.55, 220, 1500, 1.1, this.at(p, 0.5, 0.8), 'bandpass', len * 0.8);
  }
  slap(p: Vector3, hit: boolean) {
    if (!this.ctx) return;
    const t = this.now,
      n = this.at(p, 0.5, 0.8);
    this.burst(t, 0.13, 1.5, 3600, 700, 0.6, n);
    this.burst(t, 0.05, 1.1, 1500, 900, 0.8, n);
    this.tone(130, t, 0.18, 0.9, 'sine', n, 0.4);
    if (hit) this.tone(75, t, 0.6, 0.8, 'sine', this.master, 0.35);
  }
  dash() {
    if (!this.ctx) return;
    this.burst(this.now, 0.34, 0.28, 700, 3200, 0.8, this.master, 'bandpass', 0.05);
  }
  bump(speed: number) {
    if (!this.ctx) return;
    this.burst(this.now, 0.06, 0.07 * clamp(speed, 0, 3), 900, 300, 1, this.master);
  }
  zapped() {
    if (!this.ctx) return;
    const t = this.now;
    for (let i = 0; i < 11; i++)
      this.burst(t + i * 0.035 + Math.random() * 0.02, 0.05, 0.7, 5200, 1700, 0.7, this.master);
    this.tone(100, t, 0.5, 0.4, 'sawtooth', this.master, 0.7);
  }
  chime(notes: number[], vol = 0.09, gap = 0.085) {
    if (!this.ctx) return;
    const t = this.now;
    notes.forEach((n, i) => {
      const f = 261.63 * 2 ** (n / 12);
      this.tone(f, t + i * gap, 1.3, vol, 'sine', this.wet);
      this.tone(f, t + i * gap, 0.9, vol * 0.7, 'sine');
      this.tone(f * 2.01, t + i * gap, 0.4, vol * 0.25, 'sine');
    });
  }
  tick(good: boolean) {
    if (!this.ctx) return;
    this.tone(
      good ? 1046 : 220,
      this.now,
      good ? 0.25 : 0.12,
      good ? 0.09 : 0.07,
      good ? 'sine' : 'triangle',
    );
  }

  /** Loads the recorded voices. Decoding needs no click, so they are ready before the first line. */
  async loadVoices(urls: Map<string, string>) {
    const decoder = new OfflineAudioContext(1, 1, 24000);
    await Promise.all(
      [...urls].map(async ([id, url]) => {
        const data = await fetch(url).then(r => r.arrayBuffer());
        this.voices.set(id, await decoder.decodeAudioData(data));
      }),
    );
  }
  /** Says a recorded line at a position. Returns its length in seconds, or 0 if it cannot play. */
  say(id: string, who: HostId, p: Vector3) {
    const buffer = this.voices.get(id);
    if (!this.ctx || !buffer) return 0;
    this.hush(who);
    const source = this.ctx.createBufferSource(),
      out = this.ctx.createGain(),
      pan = this.panner(0.9, 0.8);
    source.buffer = buffer;
    this.put(pan, p);
    source.connect(out).connect(pan);
    pan.connect(this.room);
    pan.connect(this.wet);
    source.onended = () => {
      pan.disconnect();
      if (this.talking.get(who)?.source === source) this.talking.delete(who);
    };
    source.start();
    this.talking.set(who, { source, out, pan, since: this.now });
    return buffer.duration;
  }
  /** Moves a voice with its speaker. Returns how loud it is right now, 0 to 1. */
  voiceAt(who: HostId, p: Vector3) {
    const v = this.talking.get(who);
    if (!v) return 0;
    this.put(v.pan, p);
    const wave = v.source.buffer!,
      data = wave.getChannelData(0),
      from = Math.floor((this.now - v.since) * wave.sampleRate),
      to = Math.min(data.length, from + wave.sampleRate * 0.04);
    let sum = 0;
    for (let i = from; i < to; i += 4) sum += data[i] ** 2;
    return to > from ? clamp(Math.sqrt((sum * 4) / (to - from)) * 5, 0, 1) : 0;
  }
  /** Fades out one speaker, or everybody. */
  hush(who?: HostId) {
    for (const [id, v] of this.talking) {
      if (who && id !== who) continue;
      v.out.gain.setTargetAtTime(0, this.now, 0.03);
      v.source.stop(this.now + 0.15);
      this.talking.delete(id);
    }
  }
  /** Wordless, speech-like murmur of the television. */
  private speak(
    pitch: number,
    size: number,
    rate: number,
    count: number,
    vol: number,
    to: AudioNode,
    cut = 5000,
  ) {
    const c = this.ctx!;
    let t = this.now + 0.02;
    const o = c.createOscillator(),
      out = c.createGain(),
      lp = c.createBiquadFilter();
    o.type = 'sawtooth';
    lp.type = 'lowpass';
    lp.frequency.value = cut;
    out.gain.setValueAtTime(0, t);
    const F = [0, 1, 2].map(i => {
      const f = c.createBiquadFilter(),
        g = c.createGain();
      f.type = 'bandpass';
      f.Q.value = 7 + i * 3;
      g.gain.value = [1, 0.55, 0.22][i];
      o.connect(f).connect(g).connect(out);
      return f;
    });
    out.connect(lp).connect(to);
    o.start(t);
    for (let i = 0; i < count; i++) {
      const len = rate * (0.75 + Math.random() * 0.6),
        v = VOWELS[Math.floor(Math.random() * VOWELS.length)],
        end = i / count;
      o.frequency.setTargetAtTime(pitch * (1.12 - 0.25 * end + 0.14 * Math.random()), t, 0.03);
      F.forEach((f, k) => f.frequency.setTargetAtTime(v[k] * size, t, 0.025));
      out.gain.setTargetAtTime(vol * (0.7 + 0.3 * Math.random()), t, 0.018);
      out.gain.setTargetAtTime(vol * 0.12, t + len * 0.68, 0.02);
      if (Math.random() < 0.4) this.burst(t, 0.04, vol * 0.13, 4200, 3000, 1, lp);
      t += len;
    }
    out.gain.setTargetAtTime(0, t, 0.03);
    o.stop(t + 0.3);
  }
  sneeze(p: Vector3) {
    if (!this.ctx) return;
    const t = this.now,
      n = this.at(p, 0.6, 0.8);
    this.burst(t, 0.22, 0.3, 700, 1700, 1.2, n, 'bandpass', 0.18);
    this.burst(t + 0.27, 0.22, 1.5, 2600, 500, 0.6, n);
    this.tone(210, t + 0.27, 0.2, 0.4, 'sawtooth', n, 0.5);
  }
  /** Lamp switch. */
  click(p: Vector3) {
    if (!this.ctx) return;
    const t = this.now,
      n = this.at(p, 0.8, 0.7);
    this.burst(t, 0.02, 1.1, 2600, 1800, 1.5, n);
    this.burst(t + 0.05, 0.025, 0.7, 1900, 1200, 1.5, n);
  }
  snore(p: Vector3, deep: number) {
    if (!this.ctx) return;
    const t = this.now,
      n = this.at(p, 0.4, 1.3);
    for (let i = 0; i < 14; i++)
      this.burst(
        t + i * 0.07,
        0.07,
        0.34 * Math.sin(((i + 1) / 15) * Math.PI),
        210 * deep,
        150 * deep,
        3.5,
        n,
      );
    this.burst(t + 1.5, 0.9, 0.07, 900, 500, 0.8, n, 'bandpass', 0.4);
  }
  /** Warning of the bug spray machine. */
  beep(p: Vector3) {
    if (!this.ctx) return;
    const n = this.at(p, 0.9, 0.7);
    for (let i = 0; i < 3; i++) this.tone(1760, this.now + i * 0.3, 0.12, 0.2, 'square', n);
  }
  spray(p: Vector3) {
    if (!this.ctx) return;
    this.burst(this.now, 0.75, 0.8, 6800, 4200, 0.5, this.at(p, 0.8, 0.7), 'bandpass', 0.03);
  }
  /** A cat landing softly. */
  paws(p: Vector3) {
    if (!this.ctx) return;
    const t = this.now,
      n = this.at(p, 0.7, 0.8);
    for (const [d, v] of [
      [0, 0.8],
      [0.07, 0.55],
    ])
      this.tone(95, t + d, 0.11, v, 'sine', n, 0.5);
    this.burst(t, 0.06, 0.16, 800, 300, 1, n);
  }
  /** A drop of water. */
  drop() {
    if (!this.ctx) return;
    const t = this.now;
    for (let i = 0; i < 4; i++) this.tone(620 + i * 130, t + i * 0.09, 0.09, 0.16, 'sine', this.wet, 1.7);
  }
  hiss(p: Vector3) {
    if (!this.ctx) return;
    this.burst(this.now, 0.5, 0.45, 5200, 3600, 0.8, this.at(p, 0.5, 0.9), 'bandpass', 0.08);
  }
}
