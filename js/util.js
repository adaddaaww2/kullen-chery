// Storage (IndexedDB), WAV encoding, key + tempo detection.

// ---------- IndexedDB ----------
let dbp = null;
function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open('kullen-chery', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('audio')) d.createObjectStore('audio');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode), s = t.objectStore(store);
    let out;
    const r = fn(s);
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
export const store = {
  putProject: (p) => tx('projects', 'readwrite', (s) => s.put(p)),
  getProject: (id) => tx('projects', 'readonly', (s) => s.get(id)),
  listProjects: () => tx('projects', 'readonly', (s) => s.getAll()),
  delProject: (id) => tx('projects', 'readwrite', (s) => s.delete(id)),
  putAudio: (id, blob) => tx('audio', 'readwrite', (s) => s.put(blob, id)),
  getAudio: (id) => tx('audio', 'readonly', (s) => s.get(id)),
  delAudio: (id) => tx('audio', 'readwrite', (s) => s.delete(id)),
};

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

// ---------- WAV ----------
export function wavBlob(channels, sr, bits = 16) {
  const nch = channels.length, len = channels[0].length, bps = bits / 8;
  const buf = new ArrayBuffer(44 + len * nch * bps), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + len * nch * bps, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nch, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * nch * bps, true); v.setUint16(32, nch * bps, true); v.setUint16(34, bits, true);
  w(36, 'data'); v.setUint32(40, len * nch * bps, true);
  let o = 44;
  if (bits === 16) {
    for (let i = 0; i < len; i++) for (let c = 0; c < nch; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i])); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2;
    }
  } else {
    for (let i = 0; i < len; i++) for (let c = 0; c < nch; c++) {
      let s = Math.max(-1, Math.min(1, channels[c][i])); s = Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff);
      v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255); o += 3;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// ---------- FFT (radix-2, in place) ----------
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j], ui = im[i + j];
        const vr = re[i + j + len / 2] * cr - im[i + j + len / 2] * ci;
        const vi = re[i + j + len / 2] * ci + im[i + j + len / 2] * cr;
        re[i + j] = ur + vr; im[i + j] = ui + vi;
        re[i + j + len / 2] = ur - vr; im[i + j + len / 2] = ui - vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

function monoDown(buf, target = 11025) {
  const sr = buf.sampleRate, step = Math.max(1, Math.floor(sr / target));
  const n = Math.floor(buf.length / step), out = new Float32Array(n);
  const chs = []; for (let c = 0; c < buf.numberOfChannels; c++) chs.push(buf.getChannelData(c));
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < step; k++) for (const ch of chs) s += ch[i * step + k];
    out[i] = s / (step * chs.length);
  }
  return { x: out, sr: sr / step };
}

// Krumhansl-Kessler key profiles
const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
function corr(a, b) {
  const ma = a.reduce((s, v) => s + v, 0) / 12, mb = b.reduce((s, v) => s + v, 0) / 12;
  let n = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return n / Math.sqrt(da * db || 1);
}

// Returns { key: 0-11, scale: 'Minor'|'Major', bpm, conf }
export function analyseBeat(buf) {
  const { x, sr } = monoDown(buf);
  const N = 4096, hop = 2048, chroma = new Float64Array(12), bass = new Float64Array(12);
  const re = new Float32Array(N), im = new Float32Array(N), win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
  const binPc = new Int8Array(N / 2).fill(-1), binW = new Float32Array(N / 2);
  for (let b = 1; b < N / 2; b++) {
    const f = b * sr / N;
    if (f < 55 || f > 2000) continue;
    const midi = 69 + 12 * Math.log2(f / 440), r = Math.round(midi);
    if (Math.abs(midi - r) > 0.35) continue;
    binPc[b] = ((r % 12) + 12) % 12;
    binW[b] = f < 300 ? 1.2 : 1;
  }
  const maxFrames = 1600, total = Math.floor((x.length - N) / hop);
  const stride = Math.max(1, Math.floor(total / maxFrames));
  // onset envelope for tempo
  const envHop = 512, envLen = Math.floor(x.length / envHop), env = new Float32Array(envLen);
  let prev = 0;
  for (let i = 0; i < envLen; i++) {
    let e = 0; for (let k = 0; k < envHop; k++) { const v = x[i * envHop + k]; e += v * v; }
    e = Math.log(1e-6 + e);
    env[i] = Math.max(0, e - prev); prev = e;
  }
  for (let fi = 0; fi < total; fi += stride) {
    const o = fi * hop;
    for (let i = 0; i < N; i++) { re[i] = x[o + i] * win[i]; im[i] = 0; }
    fft(re, im);
    const frame = new Float64Array(12), bf = new Float64Array(12);
    for (let b = 1; b < N / 2; b++) if (binPc[b] >= 0) {
      const m = Math.sqrt(re[b] * re[b] + im[b] * im[b]);
      frame[binPc[b]] += m * binW[b];
      if (b * sr / N < 200) bf[binPc[b]] += m;
    }
    const s = frame.reduce((a, v) => a + v, 0) || 1, sb = bf.reduce((a, v) => a + v, 0) || 1;
    for (let k = 0; k < 12; k++) { chroma[k] += frame[k] / s; bass[k] += bf[k] / sb; }
  }
  let best = { r: -2, key: 9, scale: 'Minor' }, second = -2;
  const bmax = Math.max(...bass) || 1;
  for (let k = 0; k < 12; k++) {
    const rot = (p) => p.map((_, i) => p[(i - k + 12) % 12]);
    // bass on the tonic decides between relative major/minor; trap leans minor
    const tb = 0.12 * bass[k] / bmax;
    const rm = corr(Array.from(chroma), rot(MAJ)) + tb, rn = corr(Array.from(chroma), rot(MIN)) + tb + 0.04;
    for (const [r, scale] of [[rm, 'Major'], [rn, 'Minor']]) {
      if (r > best.r) { second = best.r; best = { r, key: k, scale }; } else if (r > second) second = r;
    }
  }
  // tempo: autocorrelation of onset envelope, 60-200 bpm
  const esr = sr / envHop;
  let bestLag = 0, bestV = -1;
  const mean = env.reduce((a, v) => a + v, 0) / (env.length || 1);
  for (let i = 0; i < env.length; i++) env[i] -= mean;
  const lagMin = Math.floor(esr * 60 / 200), lagMax = Math.ceil(esr * 60 / 60);
  const scores = [];
  for (let lag = lagMin; lag <= lagMax; lag++) {
    let s = 0; for (let i = 0; i + lag < env.length; i++) s += env[i] * env[i + lag];
    const bpm = 60 * esr / lag;
    const pref = Math.exp(-0.5 * (Math.log2(bpm / 140) / 0.9) ** 2); // trap-ish prior
    scores.push([lag, s * pref]);
    if (s * pref > bestV) { bestV = s * pref; bestLag = lag; }
  }
  // parabolic refine
  let lag = bestLag;
  const ix = scores.findIndex((v) => v[0] === bestLag);
  if (ix > 0 && ix < scores.length - 1) {
    const a = scores[ix - 1][1], b = scores[ix][1], c = scores[ix + 1][1], d = a - 2 * b + c;
    if (d < 0) lag += 0.5 * (a - c) / d;
  }
  let bpm = bestLag ? 60 * esr / lag : 140;
  bpm = Math.round(bpm);
  return { key: best.key, scale: best.scale, bpm, conf: best.r - second };
}

export function fmtTime(s) {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60), r = s - m * 60;
  return m + ':' + (r < 10 ? '0' : '') + r.toFixed(1);
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Peaks for waveform drawing
export function peaks(buf, perSec = 200) {
  const sr = buf.sampleRate, step = Math.max(1, Math.floor(sr / perSec)), n = Math.ceil(buf.length / step);
  const out = new Float32Array(n);
  const chs = []; for (let c = 0; c < buf.numberOfChannels; c++) chs.push(buf.getChannelData(c));
  for (let i = 0; i < n; i++) {
    let m = 0;
    const e = Math.min(buf.length, (i + 1) * step);
    for (let k = i * step; k < e; k++) for (const ch of chs) { const a = Math.abs(ch[k]); if (a > m) m = a; }
    out[i] = m;
  }
  return { data: out, perSec: sr / step };
}
