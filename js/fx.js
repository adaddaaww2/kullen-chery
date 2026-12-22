// Effect definitions. Each effect: params (for UI + defaults) and build(ctx, p, env) -> unit.
// A unit is { inp, out, set(p, env), lat (seconds), port? }.

export const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const SCALES = {
  'Minor': [0, 2, 3, 5, 7, 8, 10],
  'Major': [0, 2, 4, 5, 7, 9, 11],
  'Harmonic minor': [0, 2, 3, 5, 7, 8, 11],
  'Phrygian': [0, 1, 3, 5, 7, 8, 10],
  'Dorian': [0, 2, 3, 5, 7, 9, 10],
  'Minor pentatonic': [0, 3, 5, 7, 10],
  'Major pentatonic': [0, 2, 4, 7, 9],
  'Blues': [0, 3, 5, 6, 7, 10],
  'Chromatic': [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};
export function scaleMask(key, scale) {
  const m = new Array(12).fill(0);
  for (const s of (SCALES[scale] || SCALES.Minor)) m[(key + s) % 12] = 1;
  return m;
}

const dbl = (v) => Math.pow(10, v / 20);
const SYNC = { '1/2': 2, '1/4': 1, '1/4.': 1.5, '1/4T': 2 / 3, '1/8': 0.5, '1/8.': 0.75, '1/8T': 1 / 3, '1/16': 0.25 };

// Dry/wet wrapper: inp -> dry -> out, inp -> [fxIn..fxOut] -> wet -> out
function wetDry(ctx) {
  const inp = ctx.createGain(), out = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  inp.connect(dry); dry.connect(out); wet.connect(out);
  return { inp, out, dry, wet, mix(m) { wet.gain.value = m; dry.gain.value = 1 - m; } };
}

function curve(fn, n = 2048) {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = fn(x); }
  return c;
}

const irCache = new Map();
function makeIR(ctx, secs, damp, width) {
  const key = ctx.sampleRate + ':' + secs.toFixed(2) + ':' + damp.toFixed(2) + ':' + width.toFixed(2);
  if (irCache.has(key) && irCache.get(key).ctx === ctx) return irCache.get(key).buf;
  const sr = ctx.sampleRate, len = Math.max(1, Math.floor(sr * Math.min(secs, 10)));
  const buf = ctx.createBuffer(2, len, sr);
  let seed = 1234567;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  let zl = 0, zr = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sr, env = Math.pow(1 - i / len, 2) * Math.exp(-3 * t / secs);
    const a = Math.min(0.97, damp * (t / secs) * 0.95 + 0.05 * damp);
    const nl = rnd(), nr = rnd(), common = (nl + nr) * 0.5;
    const l = common + (nl - common) * width, r = common + (nr - common) * width;
    zl = a * zl + (1 - a) * l; zr = a * zr + (1 - a) * r;
    const fade = i < sr * 0.004 ? i / (sr * 0.004) : 1;
    L[i] = zl * env * fade; R[i] = zr * env * fade;
  }
  irCache.set(key, { ctx, buf });
  return buf;
}

function lfo(ctx, rate, depth, type = 'sine') {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = rate; g.gain.value = depth; o.connect(g); o.start();
  return { o, g };
}

function worklet(ctx, name, opts, chans = 2) {
  return new AudioWorkletNode(ctx, name, {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [chans],
    channelCount: chans, channelCountMode: 'explicit', channelInterpretation: 'speakers',
    processorOptions: opts,
  });
}

function tuneOpts(p, env, correct) {
  const key = p.key == null || p.key < 0 ? env.key : p.key;
  const scale = p.scale === 'Project' || !p.scale ? env.scale : p.scale;
  return {
    correct, mask: scaleMask(key, scale), speed: p.speed ?? 0, hum: (p.hum ?? 0) / 100,
    amount: (p.amount ?? 100) / 100, shift: p.shift ?? 0, formant: p.formant ?? 0, mix: (p.mix ?? 100) / 100,
  };
}

export const FX = {
  tune: {
    name: 'Auto-Tune', cat: 'Pitch', desc: 'Snaps your voice to the key. 0 ms = robot, 40+ ms = natural.',
    params: [
      { k: 'key', n: 'Key', type: 'key', def: -1 },
      { k: 'scale', n: 'Scale', type: 'select', opts: ['Project', ...Object.keys(SCALES)], def: 'Project' },
      { k: 'speed', n: 'Retune speed', min: 0, max: 200, step: 1, def: 0, unit: 'ms' },
      { k: 'hum', n: 'Humanize', min: 0, max: 100, step: 1, def: 0, unit: '%' },
      { k: 'amount', n: 'Amount', min: 0, max: 100, step: 1, def: 100, unit: '%' },
      { k: 'shift', n: 'Pitch', min: -12, max: 12, step: 1, def: 0, unit: 'st' },
      { k: 'formant', n: 'Formant', min: -6, max: 6, step: 0.5, def: 0, unit: 'st' },
      { k: 'mix', n: 'Mix', min: 0, max: 100, step: 1, def: 100, unit: '%' },
    ],
    build(ctx, p, env) {
      const n = worklet(ctx, 'kc-tune', tuneOpts(p, env, true), 1);
      const L = Math.ceil(1.5 * ctx.sampleRate / 80) + 2;
      return { inp: n, out: n, port: n.port, lat: (2 * L + 8) / ctx.sampleRate, set(p, env) { n.port.postMessage(tuneOpts(p, env, true)); } };
    },
  },
  pitch: {
    name: 'Pitch & Formant', cat: 'Pitch', desc: 'Shift pitch and voice character. Baby voice, demon voice.',
    params: [
      { k: 'shift', n: 'Pitch', min: -12, max: 12, step: 1, def: 0, unit: 'st' },
      { k: 'formant', n: 'Formant', min: -6, max: 6, step: 0.5, def: 0, unit: 'st' },
      { k: 'mix', n: 'Mix', min: 0, max: 100, step: 1, def: 100, unit: '%' },
    ],
    build(ctx, p, env) {
      const n = worklet(ctx, 'kc-tune', tuneOpts(p, env, false), 1);
      const L = Math.ceil(1.5 * ctx.sampleRate / 80) + 2;
      return { inp: n, out: n, lat: (2 * L + 8) / ctx.sampleRate, set(p, env) { n.port.postMessage(tuneOpts(p, env, false)); } };
    },
  },
  harmony: {
    name: 'Harmony', cat: 'Pitch', desc: 'Adds pitched copies of your voice left and right.',
    params: [
      { k: 'a', n: 'Voice 1', min: -12, max: 12, step: 1, def: -12, unit: 'st' },
      { k: 'al', n: 'Voice 1 level', min: 0, max: 100, step: 1, def: 45, unit: '%' },
      { k: 'b', n: 'Voice 2', min: -12, max: 12, step: 1, def: 12, unit: 'st' },
      { k: 'bl', n: 'Voice 2 level', min: 0, max: 100, step: 1, def: 0, unit: '%' },
      { k: 'spread', n: 'Spread', min: 0, max: 100, step: 1, def: 60, unit: '%' },
    ],
    build(ctx, p, env) {
      const inp = ctx.createGain(), out = ctx.createGain(), dry = ctx.createDelay(0.2);
      const L = Math.ceil(1.5 * ctx.sampleRate / 80) + 2, lat = (2 * L + 8) / ctx.sampleRate;
      dry.delayTime.value = lat; inp.connect(dry); dry.connect(out);
      const mk = (shift) => {
        const n = worklet(ctx, 'kc-tune', { correct: false, shift, mix: 1 }, 1);
        const g = ctx.createGain(), pan = ctx.createStereoPanner();
        inp.connect(n); n.connect(g); g.connect(pan); pan.connect(out);
        return { n, g, pan };
      };
      const v1 = mk(p.a), v2 = mk(p.b);
      const set = (p) => {
        v1.n.port.postMessage({ shift: p.a }); v2.n.port.postMessage({ shift: p.b });
        v1.g.gain.value = p.al / 100; v2.g.gain.value = p.bl / 100;
        v1.pan.pan.value = -p.spread / 100; v2.pan.pan.value = p.spread / 100;
      };
      set(p);
      return { inp, out, lat, set };
    },
  },
  clean: {
    name: 'Voice Cleaner', cat: 'Dynamics', desc: 'Learns your room noise and removes it. Put it first.',
    params: [{ k: 'amount', n: 'Amount', min: 0, max: 100, step: 1, def: 60, unit: '%' }],
    build(ctx, p) {
      const n = worklet(ctx, 'kc-clean', { amount: p.amount }, 1);
      return { inp: n, out: n, lat: 1024 / ctx.sampleRate, set(p) { n.port.postMessage({ amount: p.amount }); } };
    },
  },
  gate: {
    name: 'Noise Gate', cat: 'Dynamics', desc: 'Silences room noise between your lines.',
    params: [
      { k: 'thr', n: 'Threshold', min: -80, max: -10, step: 1, def: -50, unit: 'dB' },
      { k: 'rel', n: 'Release', min: 20, max: 800, step: 5, def: 150, unit: 'ms' },
      { k: 'range', n: 'Range', min: 0, max: 80, step: 1, def: 40, unit: 'dB' },
    ],
    build(ctx, p) {
      const n = worklet(ctx, 'kc-gate', p);
      return { inp: n, out: n, set(p) { n.port.postMessage(p); } };
    },
  },
  eq: {
    name: 'EQ', cat: 'Tone', desc: 'Cut mud, add presence and air.',
    params: [
      { k: 'hp', n: 'Low cut', min: 20, max: 500, step: 1, def: 90, unit: 'Hz', log: true },
      { k: 'low', n: 'Low', min: -12, max: 12, step: 0.5, def: 0, unit: 'dB' },
      { k: 'midf', n: 'Mid freq', min: 200, max: 5000, step: 10, def: 450, unit: 'Hz', log: true },
      { k: 'mid', n: 'Mid', min: -12, max: 12, step: 0.5, def: -2, unit: 'dB' },
      { k: 'pres', n: 'Presence', min: -12, max: 12, step: 0.5, def: 2, unit: 'dB' },
      { k: 'air', n: 'Air', min: -12, max: 12, step: 0.5, def: 2, unit: 'dB' },
      { k: 'lp', n: 'High cut', min: 2000, max: 20000, step: 100, def: 20000, unit: 'Hz', log: true },
    ],
    build(ctx, p) {
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.Q.value = 0.7;
      const lo = ctx.createBiquadFilter(); lo.type = 'lowshelf'; lo.frequency.value = 150;
      const md = ctx.createBiquadFilter(); md.type = 'peaking'; md.Q.value = 1.1;
      const pr = ctx.createBiquadFilter(); pr.type = 'peaking'; pr.frequency.value = 3800; pr.Q.value = 0.9;
      const ai = ctx.createBiquadFilter(); ai.type = 'highshelf'; ai.frequency.value = 11000;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.7;
      hp.connect(lo); lo.connect(md); md.connect(pr); pr.connect(ai); ai.connect(lp);
      const set = (p) => {
        hp.frequency.value = p.hp; lo.gain.value = p.low; md.frequency.value = p.midf; md.gain.value = p.mid;
        pr.gain.value = p.pres; ai.gain.value = p.air; lp.frequency.value = Math.min(p.lp, ctx.sampleRate / 2 - 100);
      };
      set(p);
      return { inp: hp, out: lp, set };
    },
  },
  comp: {
    name: 'Compressor', cat: 'Dynamics', desc: 'Evens out your volume so every word hits.',
    params: [
      { k: 'thr', n: 'Threshold', min: -60, max: 0, step: 1, def: -22, unit: 'dB' },
      { k: 'ratio', n: 'Ratio', min: 1, max: 20, step: 0.5, def: 4, unit: ':1' },
      { k: 'att', n: 'Attack', min: 0, max: 100, step: 0.5, def: 5, unit: 'ms' },
      { k: 'rel', n: 'Release', min: 10, max: 1000, step: 5, def: 120, unit: 'ms' },
      { k: 'gain', n: 'Makeup', min: 0, max: 24, step: 0.5, def: 6, unit: 'dB' },
    ],
    build(ctx, p) {
      const c = ctx.createDynamicsCompressor(), g = ctx.createGain();
      c.knee.value = 6; c.connect(g);
      const set = (p) => {
        c.threshold.value = p.thr; c.ratio.value = p.ratio; c.attack.value = p.att / 1000;
        c.release.value = p.rel / 1000; g.gain.value = dbl(p.gain);
      };
      set(p);
      return { inp: c, out: g, set };
    },
  },
  deess: {
    name: 'De-Esser', cat: 'Dynamics', desc: 'Tames harsh S and SH sounds.',
    params: [
      { k: 'freq', n: 'Frequency', min: 3000, max: 11000, step: 100, def: 6500, unit: 'Hz' },
      { k: 'thr', n: 'Threshold', min: -50, max: 0, step: 1, def: -28, unit: 'dB' },
      { k: 'range', n: 'Max cut', min: 0, max: 24, step: 1, def: 10, unit: 'dB' },
    ],
    build(ctx, p) {
      const n = worklet(ctx, 'kc-deess', p);
      return { inp: n, out: n, set(p) { n.port.postMessage(p); } };
    },
  },
  sat: {
    name: 'Saturation', cat: 'Drive', desc: 'Warm analog grit. Makes vocals thick and loud.',
    params: [
      { k: 'drive', n: 'Drive', min: 0, max: 100, step: 1, def: 30, unit: '%' },
      { k: 'tone', n: 'Tone', min: 1000, max: 20000, step: 100, def: 12000, unit: 'Hz', log: true },
      { k: 'mix', n: 'Mix', min: 0, max: 100, step: 1, def: 100, unit: '%' },
    ],
    build(ctx, p) {
      const w = wetDry(ctx), pre = ctx.createGain(), ws = ctx.createWaveShaper(), post = ctx.createGain(), lp = ctx.createBiquadFilter();
      ws.oversample = '4x'; lp.type = 'lowpass';
      w.inp.connect(pre); pre.connect(ws); ws.connect(lp); lp.connect(post); post.connect(w.wet);
      let last = -1;
      const set = (p) => {
        const d = 1 + p.drive / 100 * 9;
        if (d !== last) { ws.curve = curve((x) => Math.tanh(x * d) / Math.tanh(d) * 0.9 + 0.1 * x); last = d; }
        pre.gain.value = 1; post.gain.value = 1 / (1 + p.drive / 100 * 0.5);
        lp.frequency.value = Math.min(p.tone, ctx.sampleRate / 2 - 100); w.mix(p.mix / 100);
      };
      set(p);
      return { inp: w.inp, out: w.out, set };
    },
  },
  dist: {
    name: 'Distortion', cat: 'Drive', desc: 'Blown-out rage vocals. Turn it up, it gets nasty.',
    params: [
      { k: 'drive', n: 'Drive', min: 0, max: 100, step: 1, def: 45, unit: '%' },
      { k: 'tone', n: 'Tone', min: 800, max: 16000, step: 100, def: 7000, unit: 'Hz', log: true },
      { k: 'level', n: 'Level', min: -24, max: 6, step: 0.5, def: -6, unit: 'dB' },
      { k: 'mix', n: 'Mix', min: 0, max: 100, step: 1, def: 60, unit: '%' },
    ],
    build(ctx, p) {
      const w = wetDry(ctx), pre = ctx.createGain(), hp = ctx.createBiquadFilter(), ws = ctx.createWaveShaper(), lp = ctx.createBiquadFilter(), post = ctx.createGain();
      hp.type = 'highpass'; hp.frequency.value = 180; lp.type = 'lowpass'; ws.oversample = '4x';
      w.inp.connect(hp); hp.connect(pre); pre.connect(ws); ws.connect(lp); lp.connect(post); post.connect(w.wet);
      let last = -1;
      const set = (p) => {
        const d = 1 + (p.drive / 100) ** 1.5 * 60;
        if (d !== last) { ws.curve = curve((x) => { const y = x * d; return Math.max(-1, Math.min(1, y < 0 ? Math.tanh(y * 1.2) : Math.min(1, y * 0.9))); }); last = d; }
        lp.frequency.value = Math.min(p.tone, ctx.sampleRate / 2 - 100); post.gain.value = dbl(p.level); w.mix(p.mix / 100);
      };
      set(p);
      return { inp: w.inp, out: w.out, set };
    },
  },
  crush: {
    name: 'Bitcrusher', cat: 'Drive', desc: 'Digital crunch, low bit, video-game grit.',
    params: [
      { k: 'bits', n: 'Bits', min: 2, max: 16, step: 1, def: 8, unit: 'bit' },
      { k: 'down', n: 'Downsample', min: 1, max: 32, step: 1, def: 3, unit: 'x' },
      { k: 'mix', n: 'Mix', min: 0, max: 100, step: 1, def: 50, unit: '%' },
    ],
    build(ctx, p) {
      const n = worklet(ctx, 'kc-crush', { bits: p.bits, down: p.down, mix: p.mix / 100 });
      return { inp: n, out: n, set(p) { n.port.postMessage({ bits: p.bits, down: p.down, mix: p.mix / 100 }); } };
    },
  },
  lofi: {
    name: 'Phone / Radio', cat: 'Tone', desc: 'Telephone, walkie-talkie or old-radio filter.',
    params: [
      { k: 'lo', n: 'Low cut', min: 100, max: 1500, step: 10, def: 450, unit: 'Hz', log: true },
      { k: 'hi', n: 'High cut', min: 1500, max: 8000, step: 50, def: 3200, unit: 'Hz', log: true },
      { k: 'drive', n: 'Crunch', min: 0, max: 100, step: 1, def: 25, unit: '%' },
      { k: 'mix', n: 'Mix', min: 0, max: 100, step: 1, def: 100, unit: '%' },
    ],
    build(ctx, p) {
      const w = wetDry(ctx), h = ctx.createBiquadFilter(), h2 = ctx.createBiquadFilter(), l = ctx.createBiquadFilter(), l2 = ctx.createBiquadFilter(), ws = ctx.createWaveShaper(), g = ctx.createGain();
      h.type = h2.type = 'highpass'; l.type = l2.type = 'lowpass'; h.Q.value = l.Q.value = 1.2;
      w.inp.connect(h); h.connect(h2); h2.connect(ws); ws.connect(l); l.connect(l2); l2.connect(g); g.connect(w.wet);
      const set = (p) => {
        h.frequency.value = h2.frequency.value = p.lo; l.frequency.value = l2.frequency.value = p.hi;
        const d = 1 + p.drive / 100 * 8; ws.curve = curve((x) => Math.tanh(x * d) / Math.tanh(d));
        g.gain.value = 1.6; w.mix(p.mix / 100);
      };
      set(p);
      return { inp: w.inp, out: w.out, set };
    },
  },
  reverb: {
    name: 'Reverb', cat: 'Space', desc: 'Room, plate or huge hall.',
    params: [
      { k: 'size', n: 'Decay', min: 0.2, max: 8, step: 0.1, def: 1.6, unit: 's' },
      { k: 'pre', n: 'Pre-delay', min: 0, max: 150, step: 1, def: 20, unit: 'ms' },
      { k: 'damp', n: 'Darkness', min: 0, max: 100, step: 1, def: 45, unit: '%' },
      { k: 'width', n: 'Width', min: 0, max: 100, step: 1, def: 100, unit: '%' },
      { k: 'lowcut', n: 'Low cut', min: 20, max: 1000, step: 10, def: 250, unit: 'Hz', log: true },
      { k: 'mix', n: 'Mix', min: 0, max: 100, step: 1, def: 18, unit: '%' },
    ],
    build(ctx, p) {
      const w = wetDry(ctx), pd = ctx.createDelay(0.5), hp = ctx.createBiquadFilter(), cv = ctx.createConvolver();
      hp.type = 'highpass'; cv.normalize = true;
      w.inp.connect(pd); pd.connect(hp); hp.connect(cv); cv.connect(w.wet);
      let key = '';
      const set = (p) => {
        const k = p.size + '|' + p.damp + '|' + p.width;
        if (k !== key) { cv.buffer = makeIR(ctx, p.size, p.damp / 100, p.width / 100); key = k; }
        pd.delayTime.value = p.pre / 1000; hp.frequency.value = p.lowcut;
        w.mix(p.mix / 100); w.dry.gain.value = 1; w.wet.gain.value = p.mix / 100 * 1.4;
      };
      set(p);
      return { inp: w.inp, out: w.out, set };
    },
  },
  delay: {
    name: 'Delay', cat: 'Space', desc: 'Echoes locked to the beat tempo.',
    params: [
      { k: 'time', n: 'Time', type: 'select', opts: [...Object.keys(SYNC), 'Free'], def: '1/8.' },
      { k: 'ms', n: 'Free time', min: 20, max: 1500, step: 5, def: 300, unit: 'ms' },
      { k: 'fb', n: 'Feedback', min: 0, max: 90, step: 1, def: 35, unit: '%' },
      { k: 'tone', n: 'Tone', min: 500, max: 16000, step: 100, def: 4500, unit: 'Hz', log: true },
      { k: 'pp', n: 'Ping-pong', type: 'toggle', def: true },
      { k: 'mix', n: 'Mix', min: 0, max: 100, step: 1, def: 18, unit: '%' },
    ],
    build(ctx, p, env) {
      const w = wetDry(ctx), dl = ctx.createDelay(4), dr = ctx.createDelay(4), fb = ctx.createGain(), lp = ctx.createBiquadFilter(), hp = ctx.createBiquadFilter();
      const merge = ctx.createChannelMerger(2), mono = ctx.createGain(), cross = ctx.createGain(), straight = ctx.createGain();
      lp.type = 'lowpass'; hp.type = 'highpass'; hp.frequency.value = 200;
      mono.channelCount = 1; mono.channelCountMode = 'explicit';
      w.inp.connect(mono); mono.connect(hp); hp.connect(dl);
      dl.connect(lp); lp.connect(dr); dr.connect(fb);
      dl.connect(merge, 0, 0); dr.connect(merge, 0, 1);
      fb.connect(dl);
      merge.connect(w.wet);
      const set = (p, env) => {
        const beat = 60 / ((env && env.bpm) || 140);
        const t = p.time === 'Free' ? p.ms / 1000 : SYNC[p.time] * beat;
        dl.delayTime.value = Math.min(3.9, t); dr.delayTime.value = p.pp ? Math.min(3.9, t) : 0.0001;
        fb.gain.value = p.fb / 100 * (p.pp ? 1 : 1); lp.frequency.value = Math.min(p.tone, ctx.sampleRate / 2 - 100);
        w.dry.gain.value = 1; w.wet.gain.value = p.mix / 100 * 1.2;
      };
      set(p, env);
      return { inp: w.inp, out: w.out, set };
    },
  },
  chorus: {
    name: 'Chorus', cat: 'Mod', desc: 'Wide shimmering double. Classic melodic sound.',
    params: [
      { k: 'rate', n: 'Rate', min: 0.05, max: 5, step: 0.05, def: 0.8, unit: 'Hz' },
      { k: 'depth', n: 'Depth', min: 0, max: 100, step: 1, def: 40, unit: '%' },
      { k: 'mix', n: 'Mix', min: 0, max: 100, step: 1, def: 35, unit: '%' },
    ],
    build(ctx, p) {
      const w = wetDry(ctx), merge = ctx.createChannelMerger(2);
      const dL = ctx.createDelay(0.1), dR = ctx.createDelay(0.1);
      dL.delayTime.value = 0.018; dR.delayTime.value = 0.022;
      const mL = lfo(ctx, p.rate, 0.004), mR = lfo(ctx, p.rate * 1.13, 0.004);
      mL.g.connect(dL.delayTime); mR.g.connect(dR.delayTime);
      w.inp.connect(dL); w.inp.connect(dR); dL.connect(merge, 0, 0); dR.connect(merge, 0, 1); merge.connect(w.wet);
      const set = (p) => {
        mL.o.frequency.value = p.rate; mR.o.frequency.value = p.rate * 1.13;
        mL.g.gain.value = mR.g.gain.value = 0.0002 + p.depth / 100 * 0.006; w.mix(p.mix / 100);
      };
      set(p);
      return { inp: w.inp, out: w.out, set };
    },
  },
  flanger: {
    name: 'Flanger', cat: 'Mod', desc: 'Jet-plane swoosh.',
    params: [
      { k: 'rate', n: 'Rate', min: 0.05, max: 4, step: 0.05, def: 0.25, unit: 'Hz' },
      { k: 'depth', n: 'Depth', min: 0, max: 100, step: 1, def: 60, unit: '%' },
      { k: 'fb', n: 'Feedback', min: 0, max: 90, step: 1, def: 50, unit: '%' },
      { k: 'mix', n: 'Mix', min: 0, max: 100, step: 1, def: 50, unit: '%' },
    ],
    build(ctx, p) {
      const w = wetDry(ctx), d = ctx.createDelay(0.05), fb = ctx.createGain();
      d.delayTime.value = 0.004;
      const m = lfo(ctx, p.rate, 0.003, 'triangle'); m.g.connect(d.delayTime);
      w.inp.connect(d); d.connect(fb); fb.connect(d); d.connect(w.wet);
      const set = (p) => { m.o.frequency.value = p.rate; m.g.gain.value = 0.0001 + p.depth / 100 * 0.0035; fb.gain.value = p.fb / 100; w.mix(p.mix / 100); };
      set(p);
      return { inp: w.inp, out: w.out, set };
    },
  },
  phaser: {
    name: 'Phaser', cat: 'Mod', desc: 'Swirling, spacey movement.',
    params: [
      { k: 'rate', n: 'Rate', min: 0.05, max: 5, step: 0.05, def: 0.4, unit: 'Hz' },
      { k: 'depth', n: 'Depth', min: 0, max: 100, step: 1, def: 70, unit: '%' },
      { k: 'fb', n: 'Feedback', min: 0, max: 85, step: 1, def: 40, unit: '%' },
      { k: 'mix', n: 'Mix', min: 0, max: 100, step: 1, def: 50, unit: '%' },
    ],
    build(ctx, p) {
      const w = wetDry(ctx), stages = [], fb = ctx.createGain();
      for (let i = 0; i < 6; i++) { const a = ctx.createBiquadFilter(); a.type = 'allpass'; a.frequency.value = 800; a.Q.value = 0.6; stages.push(a); }
      for (let i = 0; i < 5; i++) stages[i].connect(stages[i + 1]);
      const m = lfo(ctx, p.rate, 600);
      stages.forEach((s) => m.g.connect(s.frequency));
      w.inp.connect(stages[0]); stages[5].connect(fb); fb.connect(stages[0]); stages[5].connect(w.wet);
      const set = (p) => { m.o.frequency.value = p.rate; m.g.gain.value = 50 + p.depth / 100 * 700; fb.gain.value = p.fb / 100; w.mix(p.mix / 100); };
      set(p);
      return { inp: w.inp, out: w.out, set };
    },
  },
  doubler: {
    name: 'Doubler', cat: 'Mod', desc: 'Sounds like you recorded it twice. Instant thickness.',
    params: [
      { k: 'spread', n: 'Spread', min: 5, max: 45, step: 1, def: 18, unit: 'ms' },
      { k: 'detune', n: 'Detune', min: 0, max: 100, step: 1, def: 35, unit: '%' },
      { k: 'width', n: 'Width', min: 0, max: 100, step: 1, def: 100, unit: '%' },
      { k: 'mix', n: 'Mix', min: 0, max: 100, step: 1, def: 40, unit: '%' },
    ],
    build(ctx, p) {
      const w = wetDry(ctx), dL = ctx.createDelay(0.1), dR = ctx.createDelay(0.1), pL = ctx.createStereoPanner(), pR = ctx.createStereoPanner();
      const mL = lfo(ctx, 0.37, 0.001), mR = lfo(ctx, 0.29, 0.001);
      mL.g.connect(dL.delayTime); mR.g.connect(dR.delayTime);
      w.inp.connect(dL); w.inp.connect(dR); dL.connect(pL); dR.connect(pR); pL.connect(w.wet); pR.connect(w.wet);
      const set = (p) => {
        dL.delayTime.value = p.spread / 1000; dR.delayTime.value = p.spread * 1.37 / 1000;
        mL.g.gain.value = mR.g.gain.value = p.detune / 100 * 0.0018;
        pL.pan.value = -p.width / 100; pR.pan.value = p.width / 100;
        w.dry.gain.value = 1; w.wet.gain.value = p.mix / 100 * 0.8;
      };
      set(p);
      return { inp: w.inp, out: w.out, set };
    },
  },
  width: {
    name: 'Stereo Width', cat: 'Mod', desc: 'Narrow or super-wide stereo.',
    params: [{ k: 'w', n: 'Width', min: 0, max: 200, step: 1, def: 130, unit: '%' }],
    build(ctx, p) {
      const inp = ctx.createGain(), sp = ctx.createChannelSplitter(2), mg = ctx.createChannelMerger(2);
      inp.channelCount = 2; inp.channelCountMode = 'explicit';
      const LL = ctx.createGain(), LR = ctx.createGain(), RL = ctx.createGain(), RR = ctx.createGain();
      inp.connect(sp); sp.connect(LL, 0); sp.connect(LR, 0); sp.connect(RL, 1); sp.connect(RR, 1);
      LL.connect(mg, 0, 0); RL.connect(mg, 0, 0); LR.connect(mg, 0, 1); RR.connect(mg, 0, 1);
      const set = (p) => { const w = p.w / 100; LL.gain.value = RR.gain.value = (1 + w) / 2; LR.gain.value = RL.gain.value = (1 - w) / 2; };
      set(p);
      return { inp, out: mg, set };
    },
  },
  tremolo: {
    name: 'Tremolo', cat: 'Mod', desc: 'Volume chop / stutter wobble.',
    params: [
      { k: 'rate', n: 'Rate', min: 0.5, max: 20, step: 0.1, def: 6, unit: 'Hz' },
      { k: 'depth', n: 'Depth', min: 0, max: 100, step: 1, def: 50, unit: '%' },
      { k: 'shape', n: 'Shape', type: 'select', opts: ['sine', 'square', 'triangle'], def: 'sine' },
    ],
    build(ctx, p) {
      const g = ctx.createGain(), m = lfo(ctx, p.rate, 0.25, p.shape);
      m.g.connect(g.gain);
      const set = (p) => { m.o.type = p.shape; m.o.frequency.value = p.rate; const d = p.depth / 100 / 2; g.gain.value = 1 - d; m.g.gain.value = d; };
      set(p);
      return { inp: g, out: g, set };
    },
  },
  autopan: {
    name: 'Auto-Pan', cat: 'Mod', desc: 'Moves your voice left to right.',
    params: [
      { k: 'rate', n: 'Rate', min: 0.05, max: 8, step: 0.05, def: 0.5, unit: 'Hz' },
      { k: 'depth', n: 'Depth', min: 0, max: 100, step: 1, def: 60, unit: '%' },
    ],
    build(ctx, p) {
      const pan = ctx.createStereoPanner(), m = lfo(ctx, p.rate, 0.5);
      m.g.connect(pan.pan);
      const set = (p) => { m.o.frequency.value = p.rate; m.g.gain.value = p.depth / 100; };
      set(p);
      return { inp: pan, out: pan, set };
    },
  },
  filter: {
    name: 'Filter', cat: 'Tone', desc: 'Sweepable low-pass / high-pass filter with wobble.',
    params: [
      { k: 'type', n: 'Type', type: 'select', opts: ['lowpass', 'highpass', 'bandpass'], def: 'lowpass' },
      { k: 'freq', n: 'Cutoff', min: 60, max: 18000, step: 10, def: 2500, unit: 'Hz', log: true },
      { k: 'q', n: 'Resonance', min: 0.5, max: 15, step: 0.1, def: 1, unit: '' },
      { k: 'rate', n: 'Wobble rate', min: 0, max: 8, step: 0.05, def: 0, unit: 'Hz' },
      { k: 'depth', n: 'Wobble depth', min: 0, max: 100, step: 1, def: 0, unit: '%' },
    ],
    build(ctx, p) {
      const f = ctx.createBiquadFilter(), m = lfo(ctx, Math.max(0.01, p.rate), 0);
      m.g.connect(f.detune);
      const set = (p) => { f.type = p.type; f.frequency.value = p.freq; f.Q.value = p.q; m.o.frequency.value = Math.max(0.01, p.rate); m.g.gain.value = p.rate > 0 ? p.depth / 100 * 2400 : 0; };
      set(p);
      return { inp: f, out: f, set };
    },
  },
  tape: {
    name: 'Tape', cat: 'Drive', desc: 'Old cassette: wobble, warmth, rolled-off highs.',
    params: [
      { k: 'wow', n: 'Wow', min: 0, max: 100, step: 1, def: 30, unit: '%' },
      { k: 'flutter', n: 'Flutter', min: 0, max: 100, step: 1, def: 20, unit: '%' },
      { k: 'warmth', n: 'Warmth', min: 0, max: 100, step: 1, def: 40, unit: '%' },
      { k: 'tone', n: 'Tone', min: 2000, max: 18000, step: 100, def: 9000, unit: 'Hz', log: true },
    ],
    build(ctx, p) {
      const d = ctx.createDelay(0.1), ws = ctx.createWaveShaper(), lp = ctx.createBiquadFilter();
      d.delayTime.value = 0.012; lp.type = 'lowpass'; ws.oversample = '2x';
      const w1 = lfo(ctx, 0.6, 0), w2 = lfo(ctx, 7.3, 0);
      w1.g.connect(d.delayTime); w2.g.connect(d.delayTime);
      d.connect(ws); ws.connect(lp);
      const set = (p) => {
        w1.g.gain.value = p.wow / 100 * 0.0025; w2.g.gain.value = p.flutter / 100 * 0.00025;
        const k = 1 + p.warmth / 100 * 3; ws.curve = curve((x) => Math.tanh(x * k) / Math.tanh(k));
        lp.frequency.value = Math.min(p.tone, ctx.sampleRate / 2 - 100);
      };
      set(p);
      return { inp: d, out: lp, lat: 0.012, set };
    },
  },
  exciter: {
    name: 'Exciter', cat: 'Tone', desc: 'Adds sparkle and crispness up top.',
    params: [
      { k: 'freq', n: 'Frequency', min: 1500, max: 12000, step: 100, def: 4000, unit: 'Hz', log: true },
      { k: 'amount', n: 'Amount', min: 0, max: 100, step: 1, def: 30, unit: '%' },
    ],
    build(ctx, p) {
      const inp = ctx.createGain(), out = ctx.createGain(), hp = ctx.createBiquadFilter(), ws = ctx.createWaveShaper(), g = ctx.createGain();
      hp.type = 'highpass'; ws.curve = curve((x) => Math.tanh(x * 4)); ws.oversample = '4x';
      inp.connect(out); inp.connect(hp); hp.connect(ws); ws.connect(g); g.connect(out);
      const set = (p) => { hp.frequency.value = p.freq; g.gain.value = p.amount / 100 * 0.5; };
      set(p);
      return { inp, out, set };
    },
  },
  limiter: {
    name: 'Limiter', cat: 'Dynamics', desc: 'Loud without clipping. Use last in the chain.',
    params: [
      { k: 'gain', n: 'Input gain', min: 0, max: 18, step: 0.5, def: 3, unit: 'dB' },
      { k: 'ceil', n: 'Ceiling', min: -12, max: 0, step: 0.1, def: -1, unit: 'dB' },
      { k: 'rel', n: 'Release', min: 10, max: 500, step: 5, def: 80, unit: 'ms' },
    ],
    build(ctx, p) {
      const pre = ctx.createGain(), c = ctx.createDynamicsCompressor(), post = ctx.createGain();
      c.knee.value = 0; c.ratio.value = 20; c.attack.value = 0.001;
      pre.connect(c); c.connect(post);
      const set = (p) => { pre.gain.value = dbl(p.gain); c.threshold.value = p.ceil - 1; c.release.value = p.rel / 1000; post.gain.value = dbl(0.6); };
      set(p);
      return { inp: pre, out: post, set };
    },
  },
  gain: {
    name: 'Gain', cat: 'Tone', desc: 'Simple volume trim.',
    params: [{ k: 'db', n: 'Gain', min: -24, max: 24, step: 0.5, def: 0, unit: 'dB' }],
    build(ctx, p) {
      const g = ctx.createGain();
      const set = (p) => { g.gain.value = dbl(p.db); };
      set(p);
      return { inp: g, out: g, set };
    },
  },
};

export const CATS = ['Pitch', 'Dynamics', 'Tone', 'Drive', 'Space', 'Mod'];

export function defaults(type) {
  const p = {};
  for (const q of FX[type].params) p[q.k] = q.def;
  return p;
}
export function withDefaults(type, p) { return Object.assign(defaults(type), p || {}); }
