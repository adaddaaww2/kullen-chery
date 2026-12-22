// Audio engine: track graphs, transport, recording, monitoring, offline render.
import { FX, withDefaults } from './fx.js';
import { store, wavBlob } from './util.js';
import { lookFx } from './looks.js';

const dbl = (v) => Math.pow(10, v / 20);
const WORKLET = new URL('./worklet.js', import.meta.url).href;

// Full processing order for a track: Vocal Look first, then the track's own chain.
// When the look does its own pitch work, the chain's Auto-Tune steps aside.
export function chainOf(t) {
  const look = lookFx(t.look);
  const pitchy = look.some((u) => u.type === 'tune' || u.type === 'pitch');
  return [...look, ...t.fx.map((u) => (pitchy && u.type === 'tune' ? { ...u, on: false, byLook: true } : u))];
}
export function chainSig(t) { return chainOf(t).map((u) => u.type + (u.on ? '1' : '0') + ':' + (u.id || '')).join('|'); }

// Build one track's processing graph inside any context.
function buildTrack(ctx, t, env, dest) {
  const inp = ctx.createGain(), post = ctx.createGain(), pan = ctx.createStereoPanner(), vol = ctx.createGain();
  post.connect(pan); pan.connect(vol); vol.connect(dest);
  const g = { id: t.id, inp, post, pan, vol, units: [], sig: '', lat: 0, an: null };
  wireChain(ctx, g, t, env);
  return g;
}

function wireChain(ctx, g, t, env) {
  try { g.inp.disconnect(); } catch (e) { }
  for (const u of g.units) { try { u.unit && u.unit.out.disconnect(); } catch (e) { } }
  g.units = [];
  let node = g.inp, lat = 0;
  chainOf(t).forEach((fx, i) => {
    if (!fx.on || !FX[fx.type]) { g.units.push({ fx, unit: null }); return; }
    let unit;
    try { unit = FX[fx.type].build(ctx, withDefaults(fx.type, fx.p), env); }
    catch (e) { console.warn('fx build failed', fx.type, e); g.units.push({ fx, unit: null }); return; }
    node.connect(unit.inp);
    node = unit.out;
    lat += unit.lat || 0;
    g.units.push({ fx, unit });
  });
  node.connect(g.post);
  g.lat = lat;
  g.sig = chainSig(t);
}

function trackGain(t, anySolo) {
  if (t.mute || (anySolo && !t.solo)) return 0;
  return dbl(t.vol ?? 0);
}

function buildMaster(ctx, m) {
  const inp = ctx.createGain(), lim = ctx.createDynamicsCompressor(), vol = ctx.createGain();
  lim.threshold.value = -1.5; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12;
  const g = { inp, lim, vol, limOn: null };
  g.set = (m) => {
    vol.gain.value = dbl(m.vol ?? 0);
    const on = m.limiter !== false;
    if (on !== g.limOn) {
      try { inp.disconnect(); lim.disconnect(); } catch (e) { }
      if (on) { inp.connect(lim); lim.connect(vol); } else inp.connect(vol);
      g.limOn = on;
    }
  };
  g.set(m || {});
  return g;
}

function envOf(p) { return { bpm: p.bpm || 140, key: p.key ?? 9, scale: p.scale || 'Minor' }; }

// Schedule a timeline segment [p0, p1) at context time `when`.
function scheduleSegment(ctx, project, graphs, bufs, when, p0, p1, out) {
  for (const t of project.tracks) {
    const g = graphs.get(t.id);
    if (!g) continue;
    const lat = g.lat || 0;
    for (const c of t.clips) {
      const b = bufs.get(c.buf);
      if (!b) continue;
      const s = c.start - lat, e = s + c.dur;
      const from = Math.max(s, p0), to = Math.min(e, p1);
      if (to <= from + 0.001) continue;
      const src = ctx.createBufferSource(); src.buffer = b;
      const cg = ctx.createGain();
      src.connect(cg); cg.connect(g.inp);
      const t0 = when + (from - p0), off = c.offset + (from - s), dur = to - from;
      const gain = c.gain ?? 1, fade = Math.min(0.006, dur / 4);
      cg.gain.setValueAtTime(0, t0);
      cg.gain.linearRampToValueAtTime(gain, t0 + fade);
      cg.gain.setValueAtTime(gain, t0 + dur - fade);
      cg.gain.linearRampToValueAtTime(0, t0 + dur);
      src.start(t0, Math.max(0, off), dur);
      src.stop(t0 + dur + 0.01);
      out && out.push(src);
    }
  }
}

export function projectLength(p) {
  let end = 0;
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, c.start + c.dur);
  return end;
}

export class Engine {
  constructor() {
    this.ctx = null; this.graphs = new Map(); this.bufs = new Map(); this.sources = [];
    this.playing = false; this.seg = null; this.next = null; this.timer = 0; this.project = null;
    this.mic = null; this.micSrc = null; this.rec = null; this.recording = false; this.monitorOn = false;
    this.onMeter = null; this.onTune = null; this.tuneWatch = null; this.clicks = [];
  }

  async init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'interactive' });
    await this.ctx.audioWorklet.addModule(WORKLET);
    this.master = buildMaster(this.ctx, {});
    this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 1024;
    this.master.vol.connect(this.analyser); this.analyser.connect(this.ctx.destination);
  }
  async resume() { await this.init(); if (this.ctx.state !== 'running') await this.ctx.resume(); }

  async loadBuffer(id) {
    if (this.bufs.has(id)) return this.bufs.get(id);
    const blob = await store.getAudio(id);
    if (!blob) return null;
    const ab = await blob.arrayBuffer();
    const b = await this.decode(ab);
    this.bufs.set(id, b);
    return b;
  }
  decode(ab) {
    return new Promise((res, rej) => {
      const p = this.ctx.decodeAudioData(ab, res, rej);
      if (p && p.then) p.then(res, rej);
    });
  }

  sync(project) {
    this.project = project;
    const ctx = this.ctx; if (!ctx) return;
    const env = envOf(project);
    const ids = new Set(project.tracks.map((t) => t.id));
    for (const [id, g] of this.graphs) if (!ids.has(id)) { try { g.vol.disconnect(); } catch (e) { } this.graphs.delete(id); }
    const anySolo = project.tracks.some((t) => t.solo);
    for (const t of project.tracks) {
      let g = this.graphs.get(t.id);
      if (!g) {
        g = buildTrack(ctx, t, env, this.master.inp);
        g.an = ctx.createAnalyser(); g.an.fftSize = 512; g.vol.connect(g.an);
        this.graphs.set(t.id, g);
      } else if (g.sig !== chainSig(t)) {
        wireChain(ctx, g, t, env);
        if (this.monitorOn && this.monitorTrack === t.id) this.monitor(true, t.id);
      } else {
        const list = chainOf(t);
        g.units.forEach((u, i) => { u.fx = list[i] || u.fx; if (u.unit) u.unit.set(withDefaults(u.fx.type, u.fx.p), env); });
      }
      g.pan.pan.value = t.pan || 0;
      g.vol.gain.value = trackGain(t, anySolo);
    }
    this.master.set(project.master || {});
    this.applyTuneWatch();
  }

  mixOnly(project) {
    const anySolo = project.tracks.some((t) => t.solo);
    for (const t of project.tracks) {
      const g = this.graphs.get(t.id); if (!g) continue;
      g.pan.pan.value = t.pan || 0; g.vol.gain.value = trackGain(t, anySolo);
    }
    this.master.set(project.master || {});
  }

  setLook(project, trackId) {
    const g = this.graphs.get(trackId), t = project.tracks.find((x) => x.id === trackId);
    if (!g || !t) return;
    if (g.sig !== chainSig(t)) { wireChain(this.ctx, g, t, envOf(project)); this.applyTuneWatch(); return; }
    const list = chainOf(t), env = envOf(project);
    g.units.forEach((u, i) => { u.fx = list[i]; if (u.unit) u.unit.set(withDefaults(u.fx.type, u.fx.p), env); });
  }

  setParam(project, trackId, idx) {
    const g = this.graphs.get(trackId), t = project.tracks.find((x) => x.id === trackId);
    if (!g || !t) return;
    const fx = t.fx[idx]; if (!fx) return;
    const u = g.units.find((x) => x.fx.id === fx.id);
    if (u && u.unit) { u.fx = fx; u.unit.set(withDefaults(fx.type, fx.p), envOf(project)); }
  }

  watchTune(trackId, cb) { this.tuneWatch = trackId ? { trackId, cb } : null; this.applyTuneWatch(); }
  applyTuneWatch() {
    for (const [id, g] of this.graphs) {
      for (const u of g.units) {
        if (!u.unit || !u.unit.port) continue;
        const on = !!(this.tuneWatch && this.tuneWatch.trackId === id);
        u.unit.port.postMessage({ report: on });
        u.unit.port.onmessage = on ? (e) => { if (e.data.t === 'p' && this.tuneWatch) this.tuneWatch.cb(e.data); } : null;
      }
    }
  }

  position() {
    if (!this.playing || !this.seg) return this.pos || 0;
    const now = this.ctx.currentTime;
    let s = this.seg;
    if (this.next && now >= this.next.when) { this.seg = this.next; this.next = null; s = this.seg; }
    return s.p0 + Math.max(0, now - s.when);
  }

  play(project, pos, opts = {}) {
    this.stop(true);
    this.project = project;
    const ctx = this.ctx, when = ctx.currentTime + 0.08;
    const loop = project.loop && project.loop.on && !opts.noLoop && project.loop.b > project.loop.a + 0.05 ? project.loop : null;
    let p0 = pos;
    if (loop && (pos < loop.a || pos >= loop.b)) p0 = loop.a;
    const end = loop ? loop.b : Math.max(projectLength(project) + 1, p0 + (opts.minLen || 0));
    this.sources = [];
    const p1 = opts.open ? p0 + 3600 : end;
    scheduleSegment(ctx, project, this.graphs, this.bufs, when, p0, p1, this.sources);
    this.scheduleClicks(project, when, p0, p1, opts.countFrom);
    this.seg = { when, p0, p1 }; this.next = null;
    this.playing = true; this.loop = loop; this.open = !!opts.open;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 50);
    return when;
  }

  tick() {
    if (!this.playing) return;
    const ctx = this.ctx, s = this.next || this.seg;
    const segEnd = s.when + (s.p1 - s.p0);
    if (this.loop) {
      if (!this.next && ctx.currentTime > segEnd - 0.35) {
        const l = this.loop;
        scheduleSegment(ctx, this.project, this.graphs, this.bufs, segEnd, l.a, l.b, this.sources);
        this.scheduleClicks(this.project, segEnd, l.a, l.b);
        this.next = { when: segEnd, p0: l.a, p1: l.b };
        if (this.sources.length > 400) this.sources = this.sources.slice(-200);
      }
      this.position();
    } else if (!this.open && ctx.currentTime > segEnd + 0.05) {
      this.pos = s.p1; this.stop(true); this.onEnd && this.onEnd();
    }
  }

  scheduleClicks(project, when, p0, p1, countFrom) {
    const beat = 60 / (project.bpm || 140);
    const metro = project.metro;
    const first = Math.ceil(p0 / beat - 1e-6);
    for (let k = first; k * beat < Math.min(p1, p0 + 600); k++) {
      const p = k * beat;
      const inCount = countFrom != null && p < countFrom;
      if (!metro && !inCount) continue;
      const t = when + (p - p0);
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.frequency.value = (k % 4 === 0) ? 1760 : 1175;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      o.connect(g); g.connect(this.analyser);
      o.start(t); o.stop(t + 0.06);
      this.sources.push(o);
    }
  }

  stop(keep) {
    clearInterval(this.timer);
    if (this.playing && !keep) this.pos = this.position();
    else if (this.playing) this.pos = this.position();
    for (const s of this.sources) { try { s.stop(); } catch (e) { } }
    this.sources = [];
    this.playing = false; this.seg = null; this.next = null;
  }

  // ---------- microphone ----------
  async openMic() {
    if (this.mic) return true;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    this.mic = stream;
    this.micSrc = this.ctx.createMediaStreamSource(stream);
    this.rec = new AudioWorkletNode(this.ctx, 'kc-rec', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
    const sink = this.ctx.createGain(); sink.gain.value = 0;
    this.micSrc.connect(this.rec); this.rec.connect(sink); sink.connect(this.ctx.destination);
    this.rec.port.onmessage = (e) => this.onRecMsg(e.data);
    this.monGain = this.ctx.createGain();
    this.micSrc.connect(this.monGain);
    return true;
  }
  onRecMsg(d) {
    if (d.t === 'm') { this.onMeter && this.onMeter(d.p); return; }
    if (!this.take) return;
    if (d.t === 't0') this.take.t0 = d.t0;
    else if (d.t === 'd') { this.take.chunks.push(d.d); this.take.n += d.d.length; }
    else if (d.t === 'end') { const r = this.take.resolve; r && r(); }
  }
  monitor(on, trackId) {
    if (!this.monGain) return;
    try { this.monGain.disconnect(); } catch (e) { }
    this.monitorOn = on; this.monitorTrack = trackId;
    if (on) { const g = this.graphs.get(trackId); if (g) this.monGain.connect(g.inp); }
  }

  async startRecording(project, pos, countIn) {
    const beat = 60 / (project.bpm || 140);
    const from = countIn ? pos - 4 * beat : pos;
    this.take = { chunks: [], n: 0, t0: 0, pos };
    this.rec.port.postMessage('start');
    const when = this.play(project, from, { noLoop: true, open: true, countFrom: countIn ? pos : null });
    this.take.when = when; this.take.from = from;
  }

  async stopRecording(offsetMs) {
    const take = this.take;
    const done = new Promise((r) => { take.resolve = r; });
    this.rec.port.postMessage('stop');
    await Promise.race([done, new Promise((r) => setTimeout(r, 800))]);
    this.stop();
    this.take = null;
    if (!take.n) return null;
    const data = new Float32Array(take.n);
    let o = 0; for (const c of take.chunks) { data.set(c, o); o += c.length; }
    const sr = this.ctx.sampleRate;
    const lat = (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0) + (offsetMs || 0) / 1000;
    let start = take.from + (take.t0 - take.when) - lat;
    // trim everything before the punch-in point (count-in)
    let trim = 0;
    if (start < take.pos) { trim = Math.min(data.length, Math.round((take.pos - start) * sr)); start = take.pos; }
    const keep = data.subarray(trim);
    if (keep.length < sr * 0.15) return null;
    return { data: keep, sr, start };
  }

  // ---------- offline render ----------
  async render(project, opts = {}) {
    const sr = opts.sr || 48000;
    const len = projectLength(project);
    if (len <= 0) throw new Error('Nothing to export yet');
    const tail = opts.tail ?? 2.5;
    const total = Math.ceil((len + tail) * sr);
    const off = new OfflineAudioContext(2, total, sr);
    await off.audioWorklet.addModule(WORKLET);
    const master = buildMaster(off, project.master || {});
    master.vol.connect(off.destination);
    const env = envOf(project);
    const graphs = new Map();
    const tracks = project.tracks.filter((t) => !opts.only || opts.only(t));
    const anySolo = tracks.some((t) => t.solo);
    const bufs = new Map();
    for (const t of tracks) {
      const g = buildTrack(off, t, env, master.inp);
      g.pan.pan.value = t.pan || 0;
      g.vol.gain.value = opts.ignoreMute ? dbl(t.vol ?? 0) : trackGain(t, anySolo);
      graphs.set(t.id, g);
      for (const c of t.clips) if (!bufs.has(c.buf)) bufs.set(c.buf, await this.loadBuffer(c.buf));
    }
    const sub = { ...project, tracks };
    scheduleSegment(off, sub, graphs, bufs, 0, 0, len + tail, null);
    const out = await off.startRendering();
    return out;
  }

  async exportWav(project, opts = {}) {
    const buf = await this.render(project, opts);
    const chs = [buf.getChannelData(0), buf.getChannelData(1)];
    // trim trailing silence
    let end = buf.length;
    while (end > 0 && Math.abs(chs[0][end - 1]) < 1e-4 && Math.abs(chs[1][end - 1]) < 1e-4) end--;
    end = Math.min(buf.length, end + Math.round(buf.sampleRate * 0.05));
    return wavBlob(chs.map((c) => c.subarray(0, end)), buf.sampleRate, opts.bits || 16);
  }

  levels() {
    const out = {};
    const a = new Float32Array(512);
    for (const [id, g] of this.graphs) {
      if (!g.an) continue;
      g.an.getFloatTimeDomainData(a);
      let m = 0; for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > m) m = v; }
      out[id] = m;
    }
    const b = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(b);
    let m = 0; for (let i = 0; i < b.length; i++) { const v = Math.abs(b[i]); if (v > m) m = v; }
    out.master = m;
    return out;
  }
}
