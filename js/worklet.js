// Kullen and Chery Electronics - audio worklet processors.
// kc-tune  : pitch detection (decimated YIN + full-rate refine) + TD-PSOLA resynthesis.
//            Pitch correction (auto-tune), pitch shift and formant shift in one engine.
// kc-crush : bit / sample-rate reducer
// kc-deess : split-band de-esser
// kc-gate  : noise gate
// kc-rec   : microphone capture + input meter

const PI = Math.PI;

function lowpassCoefs(fc, q, sr) {
  const w = 2 * PI * fc / sr, c = Math.cos(w), s = Math.sin(w), a = s / (2 * q);
  const a0 = 1 + a;
  return { b0: (1 - c) / 2 / a0, b1: (1 - c) / a0, b2: (1 - c) / 2 / a0, a1: -2 * c / a0, a2: (1 - a) / a0 };
}
function bandpassCoefs(fc, q, sr) {
  const w = 2 * PI * fc / sr, c = Math.cos(w), s = Math.sin(w), a = s / (2 * q);
  const a0 = 1 + a;
  return { b0: a / a0, b1: 0, b2: -a / a0, a1: -2 * c / a0, a2: (1 - a) / a0 };
}
class Biquad {
  constructor(k) { this.k = k; this.x1 = this.x2 = this.y1 = this.y2 = 0; }
  run(x) {
    const k = this.k;
    const y = k.b0 * x + k.b1 * this.x1 + k.b2 * this.x2 - k.a1 * this.y1 - k.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

class KCTune extends AudioWorkletProcessor {
  constructor(opt) {
    super();
    const sr = sampleRate;
    this.sr = sr;
    this.SZ = 16384; this.M = this.SZ - 1;
    this.inb = new Float32Array(this.SZ);
    this.acc = new Float32Array(this.SZ);
    this.wacc = new Float32Array(this.SZ);
    this.minF = 80; this.maxF = 1100;
    this.Tmax = sr / this.minF;
    this.ready = Math.ceil(1.5 * this.Tmax) + 2;     // input needed past a grain centre
    this.L = 2 * this.ready + 8;                      // fixed latency in samples
    this.defT = sr / 160;                             // grain period when unvoiced

    // decimated analysis path
    this.D = Math.max(1, Math.round(sr / 16000));
    this.dsr = sr / this.D;
    const lc = lowpassCoefs(Math.min(3000, this.dsr * 0.4), 0.7071, sr);
    this.lp1 = new Biquad(lc); this.lp2 = new Biquad(lc);
    this.dec = new Float32Array(4096); this.dn = 0; this.dph = 0;
    this.W = Math.round(this.dsr * 0.024);
    this.maxLag = Math.ceil(this.dsr / this.minF) + 2;
    this.minLag = Math.max(2, Math.floor(this.dsr / this.maxF));
    this.tmp = new Float32Array(this.W + this.maxLag + 2);
    this.cm = new Float32Array(this.maxLag + 2);
    this.Wf = this.W * this.D;
    this.H = 256;

    // per-frame analysis results (ring of 64)
    this.fT = new Float32Array(64).fill(this.defT);
    this.fR = new Float32Array(64).fill(1);
    this.fV = new Uint8Array(64);
    this.frame = 0;

    this.n = 0;          // absolute index of next input sample
    this.cs = 0;         // next synthesis grain centre (output time)
    this.aMark = 0;      // current analysis pitch mark (input time)

    // correction state
    this.target = -1; this.corr = 0; this.held = 0; this.uv = 99;
    this.hist = [0, 0, 0]; this.hn = 0; this.lastT = this.defT; this.lastF = 0;
    this.repCount = 0;

    // params
    this.correct = true; this.mask = [1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0];
    this.speed = 0; this.hum = 0; this.amount = 1; this.shift = 0; this.fr = 1; this.mix = 1;
    this.report = false; this.dryOnly = false;

    this.set((opt && opt.processorOptions) || {});
    this.port.onmessage = (e) => this.set(e.data);
    this.port.postMessage({ t: 'lat', L: this.L });
  }

  set(p) {
    if (p.correct !== undefined) this.correct = !!p.correct;
    if (p.mask) this.mask = p.mask.slice();
    if (p.speed !== undefined) this.speed = Math.max(0, +p.speed);
    if (p.hum !== undefined) this.hum = Math.max(0, Math.min(1, +p.hum));
    if (p.amount !== undefined) this.amount = Math.max(0, Math.min(1, +p.amount));
    if (p.shift !== undefined) this.shift = Math.max(-24, Math.min(24, +p.shift));
    if (p.formant !== undefined) this.fr = Math.pow(2, Math.max(-7, Math.min(7, +p.formant)) / 12);
    if (p.mix !== undefined) this.mix = Math.max(0, Math.min(1, +p.mix));
    if (p.report !== undefined) this.report = !!p.report;
    if (p.dryOnly !== undefined) this.dryOnly = !!p.dryOnly;
  }

  nearest(midi) {
    const r = Math.round(midi), mask = this.mask;
    let best = r, bd = 1e9;
    for (let k = 0; k <= 6; k++) {
      for (const c of [r - k, r + k]) {
        if (mask[((c % 12) + 12) % 12]) {
          const d = Math.abs(c - midi);
          if (d < bd) { bd = d; best = c; }
        }
      }
      if (bd < 1e9 && k >= 1) break;
    }
    return best;
  }

  // Returns period in full-rate samples, or 0 if unvoiced.
  detect(endIdx) {
    const W = this.W, maxLag = this.maxLag, need = W + maxLag;
    if (this.dn < need) return 0;
    const dec = this.dec, tmp = this.tmp, start = this.dn - need;
    let e = 0;
    for (let j = 0; j < need; j++) tmp[j] = dec[(start + j) & 4095];
    for (let j = 0; j < W; j++) e += tmp[j] * tmp[j];
    if (Math.sqrt(e / W) < 0.0035) return 0;
    const cm = this.cm, thr = 0.13;
    let run = 0, found = -1, gmin = 1e9, gtau = -1;
    cm[0] = 1;
    for (let tau = 1; tau <= maxLag; tau++) {
      let s = 0;
      for (let j = 0; j < W; j++) { const d = tmp[j] - tmp[j + tau]; s += d * d; }
      run += s;
      const cv = run > 0 ? s * tau / run : 1;
      cm[tau] = cv;
      if (tau >= this.minLag) {
        if (found < 0) {
          if (cv < thr) found = tau;
          else if (cv < gmin) { gmin = cv; gtau = tau; }
        } else {
          if (cv < cm[found]) found = tau; else break;
        }
      }
    }
    if (found < 0) {
      if (gmin < 0.32 && gtau > 0) found = gtau; else return 0;
    }
    let tauD = found;
    if (found > 1 && found < maxLag) {
      const a = cm[found - 1], b = cm[found], c = cm[found + 1];
      const den = a - 2 * b + c;
      if (den > 1e-9) tauD += Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den));
    }
    // refine at full rate around D * tauD
    const D = this.D;
    if (D === 1) return tauD;
    const Tc = tauD * D, lo = Math.max(2, Math.floor(Tc - D - 1)), hi = Math.ceil(Tc + D + 1);
    const Wf = this.Wf, inb = this.inb, M = this.M;
    const s0 = endIdx + 1 - Wf - hi;
    let bestL = lo, bestV = 1e30;
    const vals = [];
    for (let lag = lo; lag <= hi; lag++) {
      let s = 0;
      for (let j = 0; j < Wf; j += 1) {
        const d = inb[(s0 + j) & M] - inb[(s0 + j + lag) & M];
        s += d * d;
      }
      vals.push(s);
      if (s < bestV) { bestV = s; bestL = lag; }
    }
    let T = bestL;
    const i = bestL - lo;
    if (i > 0 && i < vals.length - 1) {
      const a = vals[i - 1], b = vals[i], c = vals[i + 1], den = a - 2 * b + c;
      if (den > 1e-12) T += Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den));
    }
    return T;
  }

  analyse(endIdx) {
    const hop = this.H / this.sr;
    let T = this.detect(endIdx);
    let voiced = T > 0;
    if (!voiced) {
      this.uv++;
      if (this.uv <= 2 && this.lastF > 0) { T = this.lastT; voiced = true; } // bridge tiny dropouts
    } else {
      // octave-jump guard via median of 3
      const midiRaw = 69 + 12 * Math.log2(this.sr / T / 440);
      this.hist[this.hn++ % 3] = midiRaw;
      if (this.uv > 2) { this.hist[0] = this.hist[1] = this.hist[2] = midiRaw; }
      this.uv = 0;
      const h = this.hist.slice().sort((a, b) => a - b);
      const med = h[1];
      if (Math.abs(midiRaw - med) > 9) T = this.sr / (440 * Math.pow(2, (med - 69) / 12));
    }
    let ratio = 1, f = 0, midi = 0;
    if (voiced) {
      f = this.sr / T; midi = 69 + 12 * Math.log2(f / 440);
      this.lastT = T; this.lastF = f;
      if (this.correct) {
        let tg = this.target;
        if (tg < 0 || Math.abs(midi - tg) > 0.62 || !this.mask[((tg % 12) + 12) % 12]) tg = this.nearest(midi);
        if (tg !== this.target) { this.target = tg; this.held = 0; } else this.held += hop;
        const want = (tg - midi) * this.amount;
        let tau = this.speed / 1000;
        if (this.hum > 0) tau += this.hum * Math.min(this.held / 0.35, 1) * 0.3;
        const a = tau <= 0.0005 ? 0 : Math.exp(-hop / tau);
        this.corr = a * this.corr + (1 - a) * want;
      } else this.corr = 0;
      ratio = Math.pow(2, (this.corr + this.shift) / 12);
    } else {
      if (this.uv > 16) { this.target = -1; this.lastF = 0; }
      T = this.defT;
    }
    const k = this.frame & 63;
    this.fT[k] = T; this.fR[k] = ratio; this.fV[k] = voiced ? 1 : 0;
    this.frame++;
    if (this.report && ++this.repCount >= 4) {
      this.repCount = 0;
      this.port.postMessage({ t: 'p', f, m: midi, tg: voiced && this.correct ? this.target : -1, c: this.corr, o: voiced ? midi + this.corr + this.shift : 0 });
    }
  }

  place() {
    const cs = this.cs, H = this.H;
    let k = Math.round((cs + this.Wf / 2) / H) - 1;
    if (k > this.frame - 1) k = this.frame - 1;
    if (k < 0 || k < this.frame - 60) k = Math.max(0, this.frame - 60);
    const T0 = this.frame > 0 ? this.fT[k & 63] : this.defT;
    const ratio = this.frame > 0 ? this.fR[k & 63] : 1;
    const fr = this.fr, Tout = T0 / ratio;
    if (Math.abs(ratio - 1) < 0.0005 && fr === 1) this.aMark = cs; // nothing to shift: identity, phase-aligned with dry
    else {
      while (this.aMark + T0 <= cs) this.aMark += T0;
      if (this.aMark > cs) this.aMark = cs; // never read ahead of the grain centre
    }
    let h = Math.max(T0 / fr, Tout);
    if (h > 1.5 * T0) h = 1.5 * T0;
    if (h * fr > 1.5 * T0) h = 1.5 * T0 / fr;
    const inb = this.inb, acc = this.acc, wacc = this.wacc, M = this.M, am = this.aMark;
    const o0 = Math.ceil(cs - h), o1 = Math.floor(cs + h), invH = PI / h;
    for (let o = o0; o <= o1; o++) {
      const d = o - cs;
      const w = 0.5 + 0.5 * Math.cos(d * invH);
      const sp = am + d * fr, i0 = Math.floor(sp), t = sp - i0;
      const s = inb[i0 & M] * (1 - t) + inb[(i0 + 1) & M] * t;
      acc[o & M] += w * s;
      wacc[o & M] += w;
    }
    this.cs = cs + Tout;
  }

  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0][0];
    if (!out) return true;
    const x = inp && inp[0] ? inp[0] : null;
    const N = out.length, M = this.M, inb = this.inb, acc = this.acc, wacc = this.wacc, L = this.L;
    const mix = this.mix, D = this.D;
    for (let i = 0; i < N; i++) {
      const idx = this.n;
      const v = x ? x[i] : 0;
      inb[idx & M] = v;
      // decimated analysis feed
      const y = this.lp2.run(this.lp1.run(v));
      if (++this.dph >= D) { this.dph = 0; this.dec[this.dn & 4095] = y; this.dn++; }
      if (((idx + 1) % this.H) === 0) this.analyse(idx);
      while (this.cs <= idx - this.ready) this.place();
      const r = idx - L, ri = r & M;
      const wv = wacc[ri];
      let wet = acc[ri] / (wv > 0.25 ? wv : 0.25);
      acc[ri] = 0; wacc[ri] = 0;
      const dry = inb[ri];
      if (this.dryOnly) wet = dry;
      out[i] = dry + (wet - dry) * mix;
      this.n = idx + 1;
    }
    return true;
  }
}
registerProcessor('kc-tune', KCTune);

class KCCrush extends AudioWorkletProcessor {
  constructor(o) {
    super();
    const p = (o && o.processorOptions) || {};
    this.bits = 8; this.down = 4; this.mix = 1; this.ph = 0; this.hold = [0, 0];
    this.set(p);
    this.port.onmessage = (e) => this.set(e.data);
  }
  set(p) {
    if (p.bits !== undefined) this.bits = Math.max(1, Math.min(16, +p.bits));
    if (p.down !== undefined) this.down = Math.max(1, Math.min(64, +p.down));
    if (p.mix !== undefined) this.mix = Math.max(0, Math.min(1, +p.mix));
  }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0];
    const q = Math.pow(2, this.bits - 1), mix = this.mix;
    const n = out[0].length;
    for (let i = 0; i < n; i++) {
      if (++this.ph >= this.down) this.ph = 0;
      for (let c = 0; c < out.length; c++) {
        const x = inp[c] ? inp[c][i] : (inp[0] ? inp[0][i] : 0);
        if (this.ph === 0) this.hold[c] = Math.round(x * q) / q;
        out[c][i] = x + (this.hold[c] - x) * mix;
      }
    }
    return true;
  }
}
registerProcessor('kc-crush', KCCrush);

class KCDeess extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.freq = 6500; this.thr = 0.05; this.range = 0.25; this.env = 0; this.g = 1;
    this.lpz = [0, 0];
    this.set((o && o.processorOptions) || {});
    this.port.onmessage = (e) => this.set(e.data);
  }
  set(p) {
    if (p.freq !== undefined) this.freq = +p.freq;
    if (p.thr !== undefined) this.thr = Math.pow(10, +p.thr / 20);
    if (p.range !== undefined) this.range = Math.pow(10, -Math.abs(+p.range) / 20);
    this.bp = new Biquad(bandpassCoefs(this.freq, 1.3, sampleRate));
    this.lpa = Math.exp(-2 * PI * this.freq * 0.8 / sampleRate);
  }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0], n = out[0].length;
    const at = Math.exp(-1 / (0.0008 * sampleRate)), rl = Math.exp(-1 / (0.06 * sampleRate));
    const gs = Math.exp(-1 / (0.002 * sampleRate));
    for (let i = 0; i < n; i++) {
      const l = inp[0] ? inp[0][i] : 0, r = inp[1] ? inp[1][i] : l;
      const s = Math.abs(this.bp.run((l + r) * 0.5));
      this.env = s > this.env ? at * this.env + (1 - at) * s : rl * this.env + (1 - rl) * s;
      let tg = 1;
      if (this.env > this.thr) tg = Math.max(this.range, this.thr / this.env);
      this.g = gs * this.g + (1 - gs) * tg;
      for (let c = 0; c < out.length; c++) {
        const x = c === 0 ? l : r;
        this.lpz[c] = this.lpa * this.lpz[c] + (1 - this.lpa) * x;
        const low = this.lpz[c], high = x - low;
        out[c][i] = low + high * this.g;
      }
    }
    return true;
  }
}
registerProcessor('kc-deess', KCDeess);

class KCGate extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.thr = 0.01; this.rel = 0.12; this.range = 0.0; this.env = 0; this.g = 0; this.hold = 0;
    this.set((o && o.processorOptions) || {});
    this.port.onmessage = (e) => this.set(e.data);
  }
  set(p) {
    if (p.thr !== undefined) this.thr = Math.pow(10, +p.thr / 20);
    if (p.rel !== undefined) this.rel = Math.max(0.01, +p.rel / 1000);
    if (p.range !== undefined) this.range = Math.pow(10, -Math.abs(+p.range) / 20);
  }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0], n = out[0].length;
    const ea = Math.exp(-1 / (0.002 * sampleRate)), er = Math.exp(-1 / (0.03 * sampleRate));
    const ga = Math.exp(-1 / (0.002 * sampleRate)), gr = Math.exp(-1 / (this.rel * sampleRate));
    const holdN = 0.04 * sampleRate;
    for (let i = 0; i < n; i++) {
      let m = 0;
      for (let c = 0; c < inp.length; c++) m = Math.max(m, Math.abs(inp[c][i]));
      this.env = m > this.env ? ea * this.env + (1 - ea) * m : er * this.env + (1 - er) * m;
      let tg;
      if (this.env > this.thr) { tg = 1; this.hold = holdN; }
      else if (this.hold > 0) { tg = 1; this.hold--; }
      else tg = this.range;
      this.g = tg > this.g ? ga * this.g + (1 - ga) * tg : gr * this.g + (1 - gr) * tg;
      for (let c = 0; c < out.length; c++) {
        const x = inp[c] ? inp[c][i] : (inp[0] ? inp[0][i] : 0);
        out[c][i] = x * this.g;
      }
    }
    return true;
  }
}
registerProcessor('kc-gate', KCGate);

class KCRec extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false; this.buf = new Float32Array(4096); this.bi = 0; this.peak = 0; this.mc = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d === 'start') { this.on = true; this.bi = 0; this.first = true; }
      else if (d === 'stop') {
        if (this.bi > 0) this.port.postMessage({ t: 'd', d: this.buf.slice(0, this.bi) });
        this.bi = 0; this.on = false; this.port.postMessage({ t: 'end' });
      }
    };
  }
  process(inputs) {
    const x = inputs[0] && inputs[0][0];
    if (!x) return true;
    for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > this.peak) this.peak = a; }
    if (++this.mc >= 12) { this.port.postMessage({ t: 'm', p: this.peak }); this.peak = 0; this.mc = 0; }
    if (this.on) {
      if (this.first) { this.first = false; this.port.postMessage({ t: 't0', t0: currentTime }); }
      for (let i = 0; i < x.length; i++) {
        this.buf[this.bi++] = x[i];
        if (this.bi === this.buf.length) { this.port.postMessage({ t: 'd', d: this.buf }); this.buf = new Float32Array(4096); this.bi = 0; }
      }
    }
    return true;
  }
}
registerProcessor('kc-rec', KCRec);

// Voice Cleaner: STFT spectral noise reduction (1024 / hop 256, sqrt-Hann), noise floor tracked per bin.
class KCClean extends AudioWorkletProcessor {
  constructor(o) {
    super();
    const N = 1024; this.N = N; this.H = 256; this.M = 4095;
    this.inb = new Float32Array(4096); this.out = new Float32Array(4096); this.n = 0;
    this.win = new Float32Array(N); for (let i = 0; i < N; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    this.re = new Float32Array(N); this.im = new Float32Array(N);
    const B = N / 2 + 1;
    this.P = new Float32Array(B); this.Q = new Float32Array(B); this.Nz = new Float32Array(B).fill(1e9); this.G = new Float32Array(B).fill(1);
    this.rev = new Uint32Array(N); const bits = Math.log2(N);
    for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); this.rev[i] = r; }
    this.cs = new Float32Array(N / 2); this.sn = new Float32Array(N / 2);
    for (let i = 0; i < N / 2; i++) { this.cs[i] = Math.cos(2 * Math.PI * i / N); this.sn[i] = -Math.sin(2 * Math.PI * i / N); }
    this.amount = 0.6; this.frames = 0;
    this.set((o && o.processorOptions) || {});
    this.port.onmessage = (e) => this.set(e.data);
  }
  set(p) { if (p.amount !== undefined) this.amount = Math.max(0, Math.min(1, +p.amount / 100)); }
  fft(re, im, inv) {
    const N = this.N, rev = this.rev;
    for (let i = 0; i < N; i++) { const j = rev[i]; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= N; len <<= 1) {
      const half = len >> 1, step = N / len;
      for (let i = 0; i < N; i += len) {
        for (let j = 0; j < half; j++) {
          const wr = this.cs[j * step], wi = inv ? -this.sn[j * step] : this.sn[j * step];
          const a = i + j, b = a + half;
          const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        }
      }
    }
  }
  frame(end) {
    const N = this.N, M = this.M, re = this.re, im = this.im, w = this.win;
    for (let i = 0; i < N; i++) { re[i] = this.inb[(end - N + i) & M] * w[i]; im[i] = 0; }
    this.fft(re, im, false);
    const B = N / 2 + 1, amt = this.amount, over = 1 + amt * 2.5, gmin = Math.pow(10, -(4 + amt * 26) / 20);
    const P = this.P, Nz = this.Nz, G = this.G;
    this.frames++;
    for (let k = 0; k < B; k++) {
      const pw = re[k] * re[k] + im[k] * im[k];
      P[k] = 0.5 * P[k] + 0.5 * pw;
      const Q = this.Q; Q[k] = this.frames < 3 ? pw : 0.9 * Q[k] + 0.1 * pw; // heavily smoothed for noise tracking
      if (this.frames < 24 || Q[k] < Nz[k]) Nz[k] = Q[k]; else Nz[k] *= 1.006;
      const noise = Nz[k] * 1.8; // minimum tracking sits below the average noise power
      let g = 1 - over * noise / (P[k] + 1e-12);
      if (g < gmin) g = gmin;
      G[k] = g > G[k] ? 0.6 * g + 0.4 * G[k] : 0.5 * G[k] + 0.5 * g;
      const gg = this.frames < 8 ? 1 : G[k];
      re[k] *= gg; im[k] *= gg;
      if (k > 0 && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; }
    }
    this.fft(re, im, true);
    const sc = 0.5 / N; // 1/N for the inverse FFT; sqrt-Hann squared at 75% overlap sums to 2
    for (let i = 0; i < N; i++) this.out[(end - N + i) & M] += re[i] * w[i] * sc;
  }
  process(inputs, outputs) {
    const x = inputs[0] && inputs[0][0], o = outputs[0][0];
    if (!o) return true;
    const M = this.M, N = this.N;
    for (let i = 0; i < o.length; i++) {
      const idx = this.n;
      this.inb[idx & M] = x ? x[i] : 0;
      if (((idx + 1) % this.H) === 0) this.frame(idx + 1);
      const r = (idx - N) & M;
      o[i] = this.out[r]; this.out[r] = 0;
      this.n = idx + 1;
    }
    return true;
  }
}
registerProcessor('kc-clean', KCClean);
