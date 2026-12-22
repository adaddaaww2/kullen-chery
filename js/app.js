// Kullen and Chery Electronics - mobile studio UI
import { Engine, projectLength, chainOf } from './engine.js';
import { LOOKS, LOOK_CATS, lookFx } from './looks.js';
import { FX, CATS, NOTES, SCALES, withDefaults, scaleMask } from './fx.js';
import { FACTORY, PRESET_CATS } from './presets.js';
import { store, uid, wavBlob, analyseBeat, fmtTime, esc, peaks } from './util.js';
import { SITE_URL, APK_PATH } from './config.js';

const ANDROID = !!window.KCAndroid;
const isStandalone = () => ANDROID || matchMedia('(display-mode: standalone)').matches || navigator.standalone;

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const eng = new Engine();
window.__kc = { eng };
const COLORS = ['#e0182f', '#f4ede3', '#ff8a3d', '#4fc7c0', '#b58cff', '#ffd23f', '#6fd08c', '#ff5fa2', '#7aa7ff'];
const S = {
  project: null, view: 'tracks', selTrack: null, selClip: null, pps: 36, pos: 0,
  undo: [], redo: [], saved: '', recording: false, openFx: {}, armed: null, pitch: [], presetTab: 'Underground', lookCat: 'Tune',
};
const LS = {
  get(k, d) { try { const v = localStorage.getItem('kc.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('kc.' + k, JSON.stringify(v)); } catch (e) { } },
};
const settings = Object.assign({ offsetMs: 0, monitor: false, countIn: true, snap: true }, LS.get('settings', {}));
const saveSettings = () => LS.set('settings', settings);

// ---------------------------------------------------------------- model
function newProject(name) {
  return {
    id: uid(), name: name || 'Untitled song', bpm: 140, key: 9, scale: 'Minor', keySet: false, tracks: [],
    master: { vol: 0, limiter: true }, loop: { on: false, a: 0, b: 8 }, metro: false, created: Date.now(), updated: Date.now(),
  };
}
function cloneFx(list) { return (list || []).map((u) => ({ id: uid(), type: u.type, on: u.on !== false, p: withDefaults(u.type, JSON.parse(JSON.stringify(u.p || {}))) })); }
function findPreset(name) { return FACTORY.find((x) => x.name === name) || userPresets().find((x) => x.name === name); }
function newTrack(kind, name, presetName) {
  const p = S.project, pr = presetName ? findPreset(presetName) : null;
  return {
    id: uid(), name, kind, color: COLORS[p.tracks.length % COLORS.length], vol: kind === 'beat' ? -3 : 0, pan: 0,
    mute: false, solo: false, preset: pr ? pr.name : '', edited: false, fx: cloneFx(pr ? pr.fx : []), clips: [],
  };
}
const T = (id) => S.project.tracks.find((t) => t.id === id);
const selTrack = () => T(S.selTrack) || S.project.tracks[0] || null;
function nextName(base) {
  const names = new Set(S.project.tracks.map((t) => t.name));
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(base + ' ' + i)) return base + ' ' + i;
}
function userPresets() { return LS.get('presets', []); }

// ---------------------------------------------------------------- save / undo
let saveT = 0;
function saveSoon() {
  clearTimeout(saveT);
  saveT = setTimeout(() => { store.putProject(JSON.parse(JSON.stringify(S.project))).catch((e) => console.warn(e)); }, 350);
}
function commit(opts = {}) {
  const p = S.project; p.updated = Date.now();
  const js = JSON.stringify(p);
  if (js === S.saved) return;
  if (S.saved && !opts.noUndo) { S.undo.push(S.saved); if (S.undo.length > 80) S.undo.shift(); S.redo = []; }
  S.saved = js;
  saveSoon();
  if (eng.ctx) eng.sync(p);
  updateTop();
}
function undo() {
  if (!S.undo.length || S.recording) return;
  S.redo.push(S.saved); S.saved = S.undo.pop(); S.project = JSON.parse(S.saved);
  afterHistory();
}
function redo() {
  if (!S.redo.length || S.recording) return;
  S.undo.push(S.saved); S.saved = S.redo.pop(); S.project = JSON.parse(S.saved);
  afterHistory();
}
function afterHistory() {
  if (eng.ctx) eng.sync(S.project);
  if (!T(S.selTrack)) S.selTrack = S.project.tracks[0]?.id || null;
  S.selClip = null; saveSoon(); renderAll();
}

// ---------------------------------------------------------------- ui helpers
let toastT = 0;
function toast(msg, ms = 2800) {
  const el = $('#toast'); el.textContent = msg; el.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, ms);
}
function busy(text) {
  $('#busy').hidden = !text; if (text) $('#busyText').textContent = text;
}
function openSheet(html, onBind) {
  const sh = $('#sheet');
  sh.innerHTML = '<div class="grab"></div>' + html;
  sh.hidden = false; $('#scrim').hidden = false;
  sh.scrollTop = 0;
  onBind && onBind(sh);
}
function closeSheet() { $('#sheet').hidden = true; $('#scrim').hidden = true; $('#sheet').innerHTML = ''; }
$('#scrim').addEventListener('click', closeSheet);
const icon = (n) => `<svg><use href="#i-${n}"/></svg>`;
const keyName = (p) => NOTES[p.key] + ' ' + p.scale.toLowerCase();
function pos() { return eng.playing ? eng.position() : S.pos; }
function hwPx() { return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hw')) || 112; }

function updateTop() {
  const p = S.project;
  $('#projName').textContent = p.name;
  $('#keyChip').textContent = keyName(p) + ' · ' + p.bpm;
  $('#undoBtn').disabled = !S.undo.length; $('#redoBtn').disabled = !S.redo.length;
  $('#loopBtn').classList.toggle('on', !!p.loop.on);
  $('#metroBtn').classList.toggle('on', !!p.metro);
  $('#monBtn').classList.toggle('on', !!settings.monitor);
  $('#playBtn').innerHTML = icon(eng.playing && !S.recording ? 'pause' : 'play');
  $('#recBtn').classList.toggle('on', S.recording);
  $('#recBtn').innerHTML = icon(S.recording ? 'stop' : 'rec');
}

function renderAll() { updateTop(); renderView(); renderClipBar(); }
function renderView() {
  for (const v of ['tracks', 'fx', 'mix']) $('#v-' + v).hidden = S.view !== v;
  $$('.tab').forEach((b) => b.classList.toggle('on', b.dataset.v === S.view));
  if (S.view === 'tracks') renderTracks();
  else if (S.view === 'fx') renderFx();
  else renderMix();
  eng.ctx && eng.watchTune(S.view === 'fx' ? S.selTrack : null, onPitch);
}

// ---------------------------------------------------------------- TRACKS VIEW
const peakCache = new Map();
function getPeaks(id) {
  if (peakCache.has(id)) return peakCache.get(id);
  const b = eng.bufs.get(id); if (!b) return null;
  const pk = peaks(b, 150); peakCache.set(id, pk); return pk;
}

function emptyHTML() {
  const standalone = isStandalone();
  return `<div class="empty"><div class="hero"><div class="vu"></div>
    <h1>Drop a beat.<br>Record. Sound crazy.</h1>
    <p>Import a beat from your phone, rap over it, then put a pro auto-tune chain on it. Ten underground presets are ready to go.</p>
    <div class="acts">
      <button class="btn red wide" data-act="importBeat">${icon('file')}Import a beat</button>
      <button class="btn wide" data-act="recNow">${icon('mic')}Just record vocals</button>
      ${standalone ? '' : `<button class="btn white wide" data-act="install">${icon('share')}Install the app on this phone</button>`}
    </div></div>
    <div class="steps"><div><b>1. Beat</b>MP3, WAV, M4A or a video</div><div><b>2. Record</b>Headphones on</div><div><b>3. Preset</b>Effects tab</div></div>
  </div>`;
}

function laneHTML(t) {
  const sel = t.id === S.selTrack ? ' sel' : '';
  const clips = t.clips.map((c) => `<div class="clip${c.id === S.selClip ? ' sel' : ''}" data-c="${c.id}" style="left:${c.start * S.pps}px;width:${Math.max(4, c.dur * S.pps)}px"><canvas></canvas><span>${esc(c.name || '')}</span></div>`).join('');
  return `<div class="lane${sel}" data-t="${t.id}" style="--tc:${t.color}">
    <div class="th"><button class="tn" data-act="trackMenu">${esc(t.name)}</button>
      <div class="tbtns"><button class="mini m${t.mute ? ' on' : ''}" data-act="mute" aria-label="Mute">M</button><button class="mini s${t.solo ? ' on' : ''}" data-act="solo" aria-label="Solo">S</button>${t.kind !== 'beat' ? `<button class="mini a${S.armed === t.id ? ' on' : ''}" data-act="arm" aria-label="Record on this track">${icon('rec')}</button>` : ''}</div></div>
    <div class="lc">${clips}${S.recording && S.recTrack === t.id ? '<div class="recgrow" id="recgrow"></div>' : ''}</div></div>`;
}

function tlLength() { return Math.max(projectLength(S.project) + 30, 90, pos() + 30); }

function renderTracks() {
  const v = $('#v-tracks'), p = S.project;
  if (!p.tracks.length) { v.innerHTML = emptyHTML(); bindEmpty(v); return; }
  const old = $('#tl'), sl = old ? old.scrollLeft : 0, st = old ? old.scrollTop : 0;
  const W = Math.ceil(tlLength() * S.pps);
  const loop = p.loop.on ? `<div class="loopr" style="left:${p.loop.a * S.pps}px;width:${(p.loop.b - p.loop.a) * S.pps}px"></div>` : '';
  v.innerHTML = `<div class="tl" id="tl"><div class="tli" style="width:calc(var(--hw) + ${W}px)">
    <div class="ruler"><div class="corner"><button class="ib" data-act="zout" aria-label="Zoom out">${icon('zout')}</button><button class="ib" data-act="zin" aria-label="Zoom in">${icon('zin')}</button></div>
      <div class="rarea" id="rarea" style="position:relative;width:${W}px">${loop}<canvas class="rcv" id="rcv" style="position:sticky;left:var(--hw)"></canvas></div></div>
    ${p.tracks.map(laneHTML).join('')}
    <div class="addrow"><button class="btn red" data-act="addVocal">${icon('mic')}Vocal track</button><button class="btn" data-act="import">${icon('file')}Import audio</button></div>
    <div class="phead" id="phead"></div>
  </div></div>`;
  const tl = $('#tl'); tl.scrollLeft = sl; tl.scrollTop = st;
  drawRuler(); drawClips(); placeHead();
  tl.addEventListener('scroll', drawRuler, { passive: true });
  bindTimeline(tl);
}

function drawRuler() {
  const cv = $('#rcv'), tl = $('#tl'); if (!cv || !tl) return;
  const hw = hwPx(), w = Math.max(10, tl.clientWidth - hw), dpr = devicePixelRatio || 1;
  cv.style.width = w + 'px';
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(34 * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, 34);
  const p = S.project, beat = 60 / p.bpm, bar = beat * 4, x0 = tl.scrollLeft;
  const barPx = bar * S.pps;
  let every = 1; while (barPx * every < 44) every *= 2;
  g.font = '700 11px Archivo, sans-serif'; g.textBaseline = 'top';
  const first = Math.floor(x0 / (beat * S.pps));
  for (let k = first; k * beat * S.pps < x0 + w + 2; k++) {
    const x = k * beat * S.pps - x0, isBar = k % 4 === 0, bn = k / 4;
    if (isBar) {
      if (bn % every === 0) { g.fillStyle = '#cdc6bd'; g.fillRect(x, 14, 1, 20); g.fillText(String(bn + 1), x + 4, 4); }
      else { g.fillStyle = '#4a3d3d'; g.fillRect(x, 22, 1, 12); }
    } else if (beat * S.pps > 12 && every === 1) { g.fillStyle = '#3a2f2f'; g.fillRect(x, 26, 1, 8); }
  }
}

function drawClips() {
  for (const el of $$('.clip')) {
    const t = T(el.closest('.lane').dataset.t), c = t && t.clips.find((x) => x.id === el.dataset.c);
    if (!c) continue;
    drawClip(el, c, t.color);
  }
}
function drawClip(el, c, color) {
  const cv = el.querySelector('canvas'), pk = getPeaks(c.buf);
  const w = Math.max(4, c.dur * S.pps), h = el.clientHeight || 54, dpr = Math.min(2, devicePixelRatio || 1);
  const pw = Math.min(4096, Math.round(w * dpr)), ph = Math.round(h * dpr);
  cv.width = pw; cv.height = ph;
  const g = cv.getContext('2d');
  if (!pk) { g.fillStyle = 'rgba(255,255,255,.15)'; g.fillRect(0, ph / 2 - 1, pw, 2); return; }
  g.fillStyle = color; g.globalAlpha = 0.85;
  const gain = c.gain ?? 1;
  for (let x = 0; x < pw; x++) {
    const t0 = c.offset + (x / pw) * c.dur, t1 = c.offset + ((x + 1) / pw) * c.dur;
    const i0 = Math.floor(t0 * pk.perSec), i1 = Math.max(i0 + 1, Math.floor(t1 * pk.perSec));
    let m = 0; for (let i = i0; i < i1 && i < pk.data.length; i++) if (pk.data[i] > m) m = pk.data[i];
    const a = Math.min(1, m * gain) * (ph * 0.42);
    g.fillRect(x, ph / 2 - a, 1, Math.max(1, a * 2));
  }
}

function placeHead() {
  const ph = $('#phead'); if (!ph) return;
  ph.style.left = (hwPx() + pos() * S.pps) + 'px';
}

const snapT = (t) => {
  if (!settings.snap) return Math.max(0, t);
  const q = 60 / S.project.bpm / 4;
  return Math.max(0, Math.round(t / q) * q);
};

function bindEmpty(v) {
  v.onclick = (e) => {
    const a = e.target.closest('[data-act]'); if (!a) return;
    if (a.dataset.act === 'importBeat') pickFiles('beat');
    else if (a.dataset.act === 'recNow') toggleRec();
    else if (a.dataset.act === 'install') installSheet();
  };
}

function bindTimeline(tl) {
  tl.onclick = (e) => {
    const a = e.target.closest('[data-act]');
    const lane = e.target.closest('.lane');
    if (a) {
      const t = lane && T(lane.dataset.t);
      const act = a.dataset.act;
      if (act === 'zin' || act === 'zout') return zoom(act === 'zin' ? 1.5 : 1 / 1.5);
      if (act === 'addVocal') { const t = newTrack('vocal', nextName('Vocal'), 'Hard Tune'); S.project.tracks.push(t); S.selTrack = t.id; S.armed = t.id; commit(); renderTracks(); toast('Vocal track added with Hard Tune. Hit record.'); return; }
      if (act === 'import') return pickFiles();
      if (!t) return;
      if (act === 'mute') { t.mute = !t.mute; commit(); renderTracks(); }
      else if (act === 'solo') { t.solo = !t.solo; commit(); renderTracks(); }
      else if (act === 'arm') { S.armed = S.armed === t.id ? null : t.id; S.selTrack = t.id; renderTracks(); }
      else if (act === 'trackMenu') { if (S.selTrack !== t.id) { S.selTrack = t.id; renderTracks(); } else trackMenu(t); }
      return;
    }
    if (lane && !e.target.closest('.clip') && e.target.closest('.lc')) {
      const changed = S.selTrack !== lane.dataset.t || S.selClip;
      S.selTrack = lane.dataset.t; S.selClip = null;
      if (changed) { renderTracks(); renderClipBar(); }
    }
  };
  // ruler scrub
  const rarea = $('#rarea');
  rarea.onpointerdown = (e) => {
    rarea.setPointerCapture(e.pointerId);
    const seekTo = (ev) => { const r = rarea.getBoundingClientRect(); seek(Math.max(0, (ev.clientX - r.left) / S.pps), false); };
    seekTo(e);
    rarea.onpointermove = seekTo;
    rarea.onpointerup = rarea.onpointercancel = (ev) => { rarea.onpointermove = null; seekTo(ev); seek(S.pos, true); };
  };
  // clip select / drag
  tl.onpointerdown = (e) => {
    const el = e.target.closest('.clip'); if (!el) return;
    const lane = el.closest('.lane'), t = T(lane.dataset.t), c = t.clips.find((x) => x.id === el.dataset.c);
    if (S.selClip !== c.id) {
      S.selClip = c.id; S.selTrack = t.id;
      $$('.clip.sel').forEach((x) => x.classList.remove('sel')); el.classList.add('sel');
      $$('.lane.sel').forEach((x) => x.classList.remove('sel')); lane.classList.add('sel');
      renderClipBar();
      return;
    }
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX, s0 = c.start; let moved = false;
    el.onpointermove = (ev) => {
      const dx = ev.clientX - x0;
      if (!moved && Math.abs(dx) < 5) return;
      moved = true;
      el.style.left = snapT(s0 + dx / S.pps) * S.pps + 'px';
    };
    el.onpointerup = el.onpointercancel = (ev) => {
      el.onpointermove = el.onpointerup = el.onpointercancel = null;
      if (!moved) return;
      c.start = snapT(s0 + (ev.clientX - x0) / S.pps);
      const under = document.elementFromPoint(ev.clientX, ev.clientY);
      const ln = under && under.closest && under.closest('.lane');
      if (ln && ln.dataset.t !== t.id) {
        const t2 = T(ln.dataset.t);
        if (t2) { t.clips = t.clips.filter((x) => x !== c); t2.clips.push(c); S.selTrack = t2.id; }
      }
      commit(); renderTracks();
    };
  };
  // pinch zoom (touch)
  let pinch = null;
  tl.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      const [a, b] = e.touches;
      pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), pps: S.pps, cx: (a.clientX + b.clientX) / 2 };
    }
  }, { passive: true });
  tl.addEventListener('touchmove', (e) => {
    if (pinch && e.touches.length === 2) {
      e.preventDefault();
      const [a, b] = e.touches;
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const target = Math.max(6, Math.min(500, pinch.pps * d / pinch.d));
      if (Math.abs(target - S.pps) / S.pps > 0.06) zoom(target / S.pps, pinch.cx);
    }
  }, { passive: false });
  tl.addEventListener('touchend', () => { pinch = null; }, { passive: true });
  tl.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX); } }, { passive: false });
}

function zoom(f, cx) {
  const tl = $('#tl'); if (!tl) return;
  const hw = hwPx();
  const r = tl.getBoundingClientRect();
  const anchor = cx != null ? cx - r.left - hw : (tl.clientWidth - hw) / 2;
  const tAt = (tl.scrollLeft + anchor) / S.pps;
  S.pps = Math.max(6, Math.min(500, S.pps * f));
  renderTracks();
  const tl2 = $('#tl'); tl2.scrollLeft = Math.max(0, tAt * S.pps - anchor); drawRuler();
}

function seek(t, final) {
  S.pos = t;
  if (eng.playing && !S.recording) {
    if (final) { eng.play(S.project, t); }
    else { eng.stop(); }
  }
  placeHead(); updateClock();
}

function renderClipBar() {
  const bar = $('#clipBar');
  const t = selTrack(), c = t && t.clips.find((x) => x.id === S.selClip);
  if (!c || S.view !== 'tracks') { bar.hidden = true; return; }
  bar.hidden = false;
  bar.innerHTML = ['split:Split at playhead', 'dup:Duplicate', 'gain:Volume', 'rev:Reverse', 'loop:Loop it', 'del:Delete', 'done:Done']
    .map((s) => { const [a, n] = s.split(':'); return `<button class="btn${a === 'del' ? ' red' : ''}" data-clip="${a}">${n}</button>`; }).join('');
  bar.onclick = (e) => {
    const b = e.target.closest('[data-clip]'); if (!b) return;
    clipAction(b.dataset.clip, t, c);
  };
}

async function clipAction(a, t, c) {
  const p = S.project;
  if (a === 'done') { S.selClip = null; renderTracks(); renderClipBar(); return; }
  if (a === 'del') { t.clips = t.clips.filter((x) => x !== c); S.selClip = null; }
  else if (a === 'dup') { const n = { ...c, id: uid(), start: c.start + c.dur }; t.clips.push(n); S.selClip = n.id; }
  else if (a === 'split') {
    const at = pos();
    if (at <= c.start + 0.02 || at >= c.start + c.dur - 0.02) { toast('Move the playhead inside the clip first'); return; }
    const d1 = at - c.start;
    const n = { ...c, id: uid(), start: at, offset: c.offset + d1, dur: c.dur - d1 };
    c.dur = d1; t.clips.push(n); S.selClip = n.id;
  }
  else if (a === 'loop') { p.loop = { on: true, a: c.start, b: c.start + c.dur }; toast('Looping this clip'); }
  else if (a === 'gain') { return clipGainSheet(t, c); }
  else if (a === 'rev') {
    const b = eng.bufs.get(c.buf); if (!b) return;
    const sr = b.sampleRate, o = Math.floor(c.offset * sr), n = Math.min(b.length - o, Math.floor(c.dur * sr));
    const chs = [];
    for (let ch = 0; ch < b.numberOfChannels; ch++) { const src = b.getChannelData(ch), d = new Float32Array(n); for (let i = 0; i < n; i++) d[i] = src[o + n - 1 - i]; chs.push(d); }
    const id = uid();
    const nb = eng.ctx.createBuffer(chs.length, n, sr); chs.forEach((d, i) => nb.copyToChannel(d, i));
    eng.bufs.set(id, nb);
    await store.putAudio(id, wavBlob(chs, sr, 24));
    c.buf = id; c.offset = 0; c.name = (c.name || 'Clip') + ' (rev)';
  }
  commit(); renderTracks(); renderClipBar();
}

function clipGainSheet(t, c) {
  const db = Math.round(20 * Math.log10(c.gain || 1) * 2) / 2;
  openSheet(`<h2>Clip volume</h2>${prmHTML({ k: 'g', n: 'Volume', min: -24, max: 12, step: 0.5, unit: 'dB' }, db, 'cg')}
    <div class="row" style="margin-top:14px"><button class="btn white" data-x="ok">Done</button></div>`, (sh) => {
    const inp = sh.querySelector('input');
    inp.oninput = () => { c.gain = Math.pow(10, +inp.value / 20); setOut(inp); drawClips(); };
    sh.querySelector('[data-x=ok]').onclick = () => { commit(); closeSheet(); renderTracks(); };
  });
}

function trackMenu(t) {
  openSheet(`<h2>${esc(t.name)}</h2>
    <div class="stack">
      <input class="inp" id="tName" value="${esc(t.name)}" maxlength="40" aria-label="Track name">
      <div class="seg" id="tKind"><button data-k="vocal" class="${t.kind !== 'beat' ? 'on' : ''}">Vocal</button><button data-k="beat" class="${t.kind === 'beat' ? 'on' : ''}">Beat</button></div>
      <div class="row">${COLORS.map((c) => `<button aria-label="Color" data-col="${c}" style="flex:0 0 40px;height:40px;border-radius:50%;background:${c};${c === t.color ? 'box-shadow:0 0 0 3px #fff' : ''}"></button>`).join('')}</div>
      <button class="btn" data-x="fx">${icon('fx')}Effects and presets</button>
      <button class="btn" data-x="import">${icon('file')}Import audio onto this track</button>
      <button class="btn" data-x="dup">Duplicate track</button>
      ${t.kind === 'beat' && S.project.tracks.indexOf(t) >= 0 ? `<button class="btn" data-x="detect">Detect key and BPM from this beat</button>` : ''}
      <button class="btn red" data-x="del">Delete track</button>
    </div>`, (sh) => {
    const nm = sh.querySelector('#tName');
    nm.onchange = () => { t.name = nm.value.trim() || t.name; commit(); renderTracks(); };
    sh.querySelector('#tKind').onclick = (e) => { const b = e.target.closest('[data-k]'); if (!b) return; t.kind = b.dataset.k; commit(); closeSheet(); renderTracks(); };
    sh.onclick = async (e) => {
      const col = e.target.closest('[data-col]');
      if (col) { t.color = col.dataset.col; commit(); closeSheet(); renderTracks(); return; }
      const b = e.target.closest('[data-x]'); if (!b) return;
      const x = b.dataset.x;
      if (x === 'fx') { closeSheet(); S.selTrack = t.id; go('fx'); }
      else if (x === 'import') { closeSheet(); pickFiles(null, t.id); }
      else if (x === 'dup') {
        const n = JSON.parse(JSON.stringify(t)); n.id = uid(); n.name = nextName(t.name);
        n.fx.forEach((u) => { u.id = uid(); }); n.clips.forEach((c) => { c.id = uid(); });
        S.project.tracks.splice(S.project.tracks.indexOf(t) + 1, 0, n); commit(); closeSheet(); renderTracks();
      }
      else if (x === 'detect') { closeSheet(); detectFromBeat(t, true); }
      else if (x === 'del') {
        S.project.tracks = S.project.tracks.filter((x) => x !== t);
        if (S.armed === t.id) S.armed = null;
        commit(); closeSheet(); S.selTrack = S.project.tracks[0]?.id || null; renderAll(); toast('Track deleted. Undo brings it back.');
      }
    };
  });
}

// ---------------------------------------------------------------- IMPORT
let importCtx = null;
function pickFiles(as, toTrack) {
  importCtx = { as, toTrack };
  const fi = $('#fileIn'); fi.value = ''; fi.click();
}
$('#fileIn').addEventListener('change', (e) => {
  const files = Array.from(e.target.files || []);
  if (files.length) importFiles(files, importCtx || {});
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const files = Array.from(e.dataTransfer.files || []).filter((f) => /audio|video/.test(f.type) || /\.(mp3|wav|m4a|aac|flac|ogg|opus|mp4|mov|webm)$/i.test(f.name));
  if (files.length) importFiles(files, {});
});

async function importFiles(files, opt) {
  await eng.resume();
  busy('Importing ' + (files.length > 1 ? files.length + ' files' : files[0].name) + '…');
  const p = S.project;
  let added = null;
  try {
    for (const f of files) {
      let buf;
      try { buf = await eng.decode(await f.arrayBuffer()); }
      catch (err) { toast(`Couldn't read ${f.name}. Try MP3, WAV or M4A.`, 4000); continue; }
      const id = uid();
      await store.putAudio(id, f);
      eng.bufs.set(id, buf);
      const name = f.name.replace(/\.[^.]+$/, '').slice(0, 40);
      const clip = { id: uid(), buf: id, start: 0, offset: 0, dur: buf.duration, gain: 1, name };
      const into = opt.toTrack && T(opt.toTrack);
      if (into) { clip.start = snapT(pos()); into.clips.push(clip); added = into; continue; }
      const hasBeat = p.tracks.some((t) => t.kind === 'beat');
      const kind = opt.as || (!hasBeat && buf.duration > 40 ? 'beat' : 'vocal');
      const t = newTrack(kind, name, kind === 'beat' ? 'Beat: Clean' : 'Raw (no effects)');
      clip.start = kind === 'beat' ? 0 : snapT(pos());
      t.clips.push(clip);
      if (kind === 'beat') p.tracks.unshift(t); else p.tracks.push(t);
      added = t;
      if (kind === 'beat') {
        if (/^Untitled/.test(p.name)) p.name = name;
        if (!p.keySet) detectFromBeat(t, false);
      }
    }
  } finally { busy(false); }
  if (added) { S.selTrack = added.id; commit(); renderAll(); }
}

function detectFromBeat(t, announce) {
  const c = t.clips[0]; const b = c && eng.bufs.get(c.buf);
  if (!b) return;
  const a = analyseBeat(b);
  const p = S.project;
  p.key = a.key; p.scale = a.scale; p.bpm = a.bpm;
  if (eng.ctx) eng.sync(p);
  commit();
  toast(`Beat is ${NOTES[a.key]} ${a.scale.toLowerCase()} at ${a.bpm} BPM. Auto-Tune follows it. Tap the key to change.`, 5000);
}

// ---------------------------------------------------------------- TRANSPORT
async function togglePlay() {
  if (S.recording) return stopRec();
  await eng.resume();
  if (eng.playing) { eng.stop(); S.pos = eng.pos; }
  else {
    if (!S.project.tracks.some((t) => t.clips.length) && !S.project.metro) { toast('Import a beat or record something first'); return; }
    eng.sync(S.project); eng.play(S.project, S.pos);
  }
  updateTop();
}
eng.onEnd = () => { S.pos = eng.pos; updateTop(); };

async function toggleRec() {
  if (S.recording) return stopRec();
  await eng.resume();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast('This browser cannot use the microphone. Open the app over https or in Chrome / Safari.', 5000); return; }
  try { await eng.openMic(); }
  catch (e) { toast('Microphone blocked. Allow mic access for this site in your browser settings, then try again.', 5000); return; }
  const p = S.project;
  if (eng.playing) { eng.stop(); S.pos = eng.pos; }
  const at = S.pos;
  let t = T(S.armed) || (selTrack() && selTrack().kind !== 'beat' ? selTrack() : null) || p.tracks.find((x) => x.kind !== 'beat');
  if (!t) { t = newTrack('vocal', nextName('Vocal'), 'Hard Tune'); p.tracks.push(t); }
  if (t.clips.some((c) => c.start + c.dur > at + 0.05)) {
    const t2 = newTrack('vocal', nextName(t.name.replace(/ \d+$/, '')), null);
    t2.fx = cloneFx(t.fx); t2.preset = t.preset; t2.color = t.color;
    p.tracks.splice(p.tracks.indexOf(t) + 1, 0, t2); t = t2;
  }
  S.armed = t.id; S.selTrack = t.id; S.selClip = null;
  commit({ noUndo: true });
  eng.sync(p);
  if (settings.monitor) eng.monitor(true, t.id);
  S.recording = true; S.recTrack = t.id; S.recPos = at;
  if (S.view !== 'fx') S.view = 'tracks';
  renderAll();
  await eng.startRecording(p, at, settings.countIn);
}

async function stopRec() {
  if (!S.recording) return;
  S.recording = false;
  eng.monitor(false);
  const r = await eng.stopRecording(settings.offsetMs);
  S.pos = S.recPos;
  const t = T(S.recTrack);
  if (!r || !t) { toast('Take too short, nothing saved'); renderAll(); return; }
  const id = uid();
  const ab = eng.ctx.createBuffer(1, r.data.length, r.sr); ab.copyToChannel(r.data, 0);
  eng.bufs.set(id, ab);
  await store.putAudio(id, wavBlob([r.data], r.sr, 24));
  const n = S.project.tracks.reduce((a, x) => a + x.clips.filter((c) => /^Take/.test(c.name || '')).length, 0) + 1;
  t.clips.push({ id: uid(), buf: id, start: r.start, offset: 0, dur: r.data.length / r.sr, gain: 1, name: 'Take ' + n });
  commit();
  renderAll();
  toast('Take saved. Hit play to hear it with effects.');
}

$('#playBtn').onclick = togglePlay;
$('#recBtn').onclick = toggleRec;
$('#backBtn').onclick = () => { const p = S.project; const to = p.loop.on ? p.loop.a : 0; seek(to, true); if (!eng.playing) S.pos = to; const tl = $('#tl'); if (tl) tl.scrollLeft = Math.max(0, to * S.pps - 40); };
$('#loopBtn').onclick = () => {
  const p = S.project;
  if (!p.loop.on) {
    const bar = 240 / p.bpm, at = pos();
    if (!(p.loop.b > p.loop.a + 0.1) || p.loop.b < at || p.loop.a > at + bar * 8) { const a = Math.floor(at / bar) * bar; p.loop = { on: true, a, b: a + bar * 4 }; }
    else p.loop.on = true;
    toast(`Looping bars ${Math.round(p.loop.a / bar) + 1} to ${Math.round(p.loop.b / bar)}`);
  } else p.loop.on = false;
  commit(); if (eng.playing && !S.recording) eng.play(p, pos()); renderView();
};
$('#metroBtn').onclick = () => { S.project.metro = !S.project.metro; commit(); if (eng.playing && !S.recording) eng.play(S.project, pos()); toast(S.project.metro ? 'Metronome on' : 'Metronome off', 1200); };
$('#monBtn').onclick = async () => {
  settings.monitor = !settings.monitor; saveSettings(); updateTop();
  if (settings.monitor) {
    toast('Hear yourself with effects while recording. Wear headphones or it will feed back.', 4000);
    if (S.recording) eng.monitor(true, S.recTrack);
  } else eng.monitor(false);
};
$('#undoBtn').onclick = undo;
$('#redoBtn').onclick = redo;
$$('.tab').forEach((b) => { b.onclick = () => go(b.dataset.v); });
function go(v) { S.view = v; renderView(); renderClipBar(); }

function updateClock() {
  const t = pos(), p = S.project;
  $('#clock').textContent = fmtTime(t);
  const beats = t * p.bpm / 60;
  $('#barbeat').textContent = (Math.floor(beats / 4) + 1) + '.' + (Math.floor(beats % 4) + 1);
}

function frame() {
  if (S.project) {
    updateClock();
    if (S.view === 'tracks') {
      placeHead();
      if (eng.playing) {
        const tl = $('#tl');
        if (tl) {
          const x = pos() * S.pps, vw = tl.clientWidth - hwPx();
          if (x > tl.scrollLeft + vw * 0.85 || x < tl.scrollLeft) tl.scrollLeft = Math.max(0, x - vw * 0.15);
          if (S.recording) {
            const g = $('#recgrow');
            if (g) { g.style.left = S.recPos * S.pps + 'px'; g.style.width = Math.max(0, (pos() - S.recPos) * S.pps) + 'px'; }
            if (x > (tlLength() - 20) * S.pps) renderTracks();
          }
        }
      }
    } else if (S.view === 'mix' && eng.ctx) meters();
    else if (S.view === 'fx') drawPitch();
  }
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- FX VIEW
function fmtVal(q, v) {
  if (q.type === 'select') return v;
  if (q.unit === 'Hz') return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + ' kHz' : Math.round(v) + ' Hz';
  if (q.unit === 'st') return (v > 0 ? '+' : '') + v + ' st';
  if (q.unit === 'dB') return (v > 0 ? '+' : '') + v + ' dB';
  if (q.unit === 'ms' && q.k === 'speed') return v === 0 ? '0 ms (robot)' : v + ' ms';
  return v + (q.unit ? (q.unit === '%' || q.unit === ':1' ? '' : ' ') + q.unit : '');
}
const toSlider = (q, v) => q.log ? Math.round(1000 * Math.log(v / q.min) / Math.log(q.max / q.min)) : v;
const fromSlider = (q, s) => {
  if (!q.log) return +s;
  const v = q.min * Math.pow(q.max / q.min, s / 1000);
  return Math.round(v / q.step) * q.step;
};
function pct(q, v) { const s = toSlider(q, v), lo = q.log ? 0 : q.min, hi = q.log ? 1000 : q.max; return ((s - lo) / (hi - lo) * 100).toFixed(1) + '%'; }
function prmHTML(q, v, idAttr) {
  const lo = q.log ? 0 : q.min, hi = q.log ? 1000 : q.max, st = q.log ? 1 : q.step;
  return `<div class="prm"><label for="${idAttr}">${esc(q.n)}</label><output>${esc(fmtVal(q, v))}</output>
    <input type="range" id="${idAttr}" data-k="${q.k}" min="${lo}" max="${hi}" step="${st}" value="${toSlider(q, v)}" style="--v:${pct(q, v)}"></div>`;
}
function setOut(inp) {
  const lo = +inp.min, hi = +inp.max;
  inp.style.setProperty('--v', ((inp.value - lo) / (hi - lo) * 100).toFixed(1) + '%');
}

function cardHTML(t, u, i) {
  const d = FX[u.type]; if (!d) return '';
  const open = S.openFx[u.id] ?? (u.type === 'tune');
  const p = withDefaults(u.type, u.p);
  let body = '';
  if (open) {
    const parts = [];
    if (u.type === 'tune') {
      const k = p.key;
      parts.push(`<div class="keys" data-keys="${i}"><button class="auto${k < 0 ? ' on' : ''}" data-key="-1">Song key: ${esc(keyName(S.project))}</button>${NOTES.map((n, j) => `<button class="${k === j ? 'on' : ''}" data-key="${j}">${n}</button>`).join('')}</div>`);
      parts.push(`<canvas class="pitch" data-pitch="${i}"></canvas>`);
    }
    for (const q of d.params) {
      if (q.type === 'key') continue;
      if (q.type === 'select') parts.push(`<div class="prm"><label>${esc(q.n)}</label><select data-k="${q.k}" aria-label="${esc(q.n)}">${q.opts.map((o) => `<option${o === p[q.k] ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></div>`);
      else if (q.type === 'toggle') parts.push(`<button class="tog${p[q.k] ? ' on' : ''}" data-tog="${q.k}">${esc(q.n)}<i></i></button>`);
      else {
        parts.push(prmHTML(q, p[q.k], `p-${u.id}-${q.k}`));
        if (u.type === 'tune' && q.k === 'speed') parts.push('<div class="hint"><span>Robot / hard</span><span>Smooth / natural</span></div>');
      }
    }
    body = `<div class="cb">${parts.join('')}</div>`;
  }
  const byLook = u.type === 'tune' && lookFx(t.look).some((x) => x.type === 'tune' || x.type === 'pitch');
  if (byLook) body = '<div class="cb"><p class="note">Your Vocal Look is doing the tuning right now. Turn the look off to use this one.</p></div>' + (u.type === 'tune' && open ? body : '');
  return `<div class="card${u.on && !byLook ? '' : ' off'}" data-i="${i}">
    <div class="ch"><button class="pw" data-a="pow" aria-label="Turn ${esc(d.name)} on or off">${icon('power')}</button>
      <button class="cname" data-a="open"><b>${esc(d.name)}</b><small>${esc(open ? d.desc : summary(u))}</small></button>
      <button class="ib" data-a="up" aria-label="Move up">${icon('up')}</button><button class="ib" data-a="down" aria-label="Move down">${icon('down')}</button><button class="ib" data-a="del" aria-label="Remove">${icon('x')}</button></div>
    ${body}</div>`;
}
function looksHTML(t) {
  const cur = t.look && LOOKS.find((l) => l.id === t.look.id);
  const cat = S.lookCat || (cur ? cur.cat : 'Tune');
  const cleanOn = t.fx.some((u) => u.type === 'clean' && u.on);
  return `<div class="card looks"><div class="lh"><div><b>Vocal Looks</b><small>${cur ? esc(cur.name) + ' · ' + esc(cur.note) : 'One tap, one knob. Runs before your effects.'}</small></div>
      ${cur ? '<button class="btn sm" data-look-off>Off</button>' : ''}</div>
    <div class="chips">${LOOK_CATS.map((c) => `<button data-lcat="${c}" class="${c === cat ? 'on' : ''}">${c}</button>`).join('')}</div>
    <div class="lgrid">${LOOKS.filter((l) => l.cat === cat).map((l) => `<button class="look${cur && cur.id === l.id ? ' on' : ''}" data-look="${l.id}"><b>${esc(l.name)}</b><small>${esc(l.note)}</small></button>`).join('')}</div>
    ${cur ? `<div class="cb" style="padding:10px 2px 0">${prmHTML({ k: 'amt', n: 'Intensity', min: 0, max: 100, step: 1, unit: '%' }, t.look.amt ?? 60, 'lookAmt')}</div>` : ''}
    <button class="tog${cleanOn ? ' on' : ''}" data-clean style="margin-top:6px">Clean my voice (removes room noise)<i></i></button>
  </div>`;
}
function summary(u) {
  const d = FX[u.type], p = withDefaults(u.type, u.p);
  return d.params.filter((q) => q.type !== 'key' && q.type !== 'toggle').slice(0, 3).map((q) => q.n + ' ' + fmtVal(q, p[q.k])).join(' · ');
}

function renderFx() {
  const v = $('#v-fx'), p = S.project;
  if (!p.tracks.length) { v.innerHTML = `<div class="fxw"><div class="empty"><div class="hero"><h1>No tracks yet</h1><p>Import a beat or record a vocal, then come back here for auto-tune and presets.</p><div class="acts"><button class="btn red wide" id="fxImp">${icon('file')}Import a beat</button></div></div></div></div>`; $('#fxImp').onclick = () => pickFiles('beat'); return; }
  const t = selTrack(); S.selTrack = t.id;
  const st = v.scrollTop;
  v.innerHTML = `<div class="fxw">
    <div class="chips">${p.tracks.map((x) => `<button data-tr="${x.id}" class="${x.id === t.id ? 'on' : ''}" style="--tc:${x.color}"><i></i>${esc(x.name)}</button>`).join('')}</div>
    <div class="pbar"><button class="pmain" id="presetBtn"><small>Preset${t.edited ? ' (edited)' : ''}</small><b>${esc(t.preset || 'None')}</b></button>
      <button class="btn" id="savePreset">Save</button></div>
    ${looksHTML(t)}
    <div id="chain">${t.fx.map((u, i) => cardHTML(t, u, i)).join('') || '<p class="note">No effects on this track. Pick a preset or add effects.</p>'}</div>
    <button class="btn wide addfx" id="addFx">${icon('plus')}Add effect</button>
  </div>`;
  v.scrollTop = st;
  v.querySelector('.chips').onclick = (e) => { const b = e.target.closest('[data-tr]'); if (b) { S.selTrack = b.dataset.tr; S.armed = T(b.dataset.tr).kind !== 'beat' ? b.dataset.tr : S.armed; renderFx(); eng.watchTune(S.selTrack, onPitch); } };
  $('#presetBtn').onclick = () => presetSheet(t);
  $('#savePreset').onclick = () => savePresetSheet(t);
  $('#addFx').onclick = () => addFxSheet(t);
  const chain = $('#chain');
  chain.onclick = (e) => {
    const card = e.target.closest('.card'); if (!card) return;
    const i = +card.dataset.i, u = t.fx[i];
    const key = e.target.closest('[data-key]');
    if (key) { u.p.key = +key.dataset.key; t.edited = true; commit(); renderFx(); return; }
    const tog = e.target.closest('[data-tog]');
    if (tog) { u.p[tog.dataset.tog] = !withDefaults(u.type, u.p)[tog.dataset.tog]; t.edited = true; commit(); renderFx(); return; }
    const a = e.target.closest('[data-a]'); if (!a) return;
    const act = a.dataset.a;
    if (act === 'open') { S.openFx[u.id] = !(S.openFx[u.id] ?? (u.type === 'tune')); renderFx(); return; }
    if (act === 'pow') u.on = !u.on;
    else if (act === 'up' && i > 0) [t.fx[i - 1], t.fx[i]] = [t.fx[i], t.fx[i - 1]];
    else if (act === 'down' && i < t.fx.length - 1) [t.fx[i + 1], t.fx[i]] = [t.fx[i], t.fx[i + 1]];
    else if (act === 'del') t.fx.splice(i, 1);
    else return;
    t.edited = true; commit(); renderFx();
  };
  chain.oninput = (e) => {
    const el = e.target, card = el.closest('.card'); if (!card || !el.dataset.k) return;
    const i = +card.dataset.i, u = t.fx[i], q = FX[u.type].params.find((x) => x.k === el.dataset.k);
    if (el.tagName === 'SELECT') u.p[q.k] = el.value;
    else { u.p[q.k] = fromSlider(q, el.value); setOut(el); el.parentNode.querySelector('output').textContent = fmtVal(q, u.p[q.k]); }
    t.edited = true;
    eng.ctx && eng.setParam(S.project, t.id, i);
  };
  chain.onchange = () => commit();
  const lk = v.querySelector('.looks');
  lk.onclick = (e) => {
    const c = e.target.closest('[data-lcat]'); if (c) { S.lookCat = c.dataset.lcat; renderFx(); return; }
    if (e.target.closest('[data-look-off]')) { t.look = null; commit(); renderFx(); return; }
    if (e.target.closest('[data-clean]')) {
      const i = t.fx.findIndex((u) => u.type === 'clean');
      if (i >= 0) t.fx[i].on = !t.fx[i].on; else t.fx.unshift({ id: uid(), type: 'clean', on: true, p: withDefaults('clean', {}) });
      t.edited = true; commit(); renderFx(); return;
    }
    const b = e.target.closest('[data-look]'); if (!b) return;
    if (t.look && t.look.id === b.dataset.look) t.look = null;
    else { t.look = { id: b.dataset.look, amt: t.look ? t.look.amt : 60 }; S.lookCat = LOOKS.find((l) => l.id === b.dataset.look).cat; }
    commit(); renderFx();
    if (t.look) toast(LOOKS.find((l) => l.id === t.look.id).name + ' on ' + t.name, 1500);
  };
  const la = v.querySelector('#lookAmt');
  if (la) {
    la.oninput = () => { t.look.amt = +la.value; setOut(la); la.parentNode.querySelector('output').textContent = la.value + '%'; eng.ctx && eng.setLook(S.project, t.id); };
    la.onchange = () => commit();
  }
  S.pitch = [];
}

function presetSheet(t) {
  const tabs = PRESET_CATS;
  const list = () => {
    const cat = S.presetTab;
    const items = cat === 'Mine' ? userPresets() : FACTORY.filter((x) => x.cat === cat);
    if (!items.length) return '<p class="note">No saved presets yet. Dial in a chain and tap Save.</p>';
    return items.map((x, i) => `<button class="li${x.name === t.preset ? ' on' : ''}" data-pi="${i}"><div><b>${esc(x.name)}</b><small>${esc(x.note || (x.fx.length + ' effects'))}</small></div>${cat === 'Mine' ? `<span class="ib" data-pdel="${i}" aria-label="Delete preset">${icon('x')}</span>` : ''}</button>`).join('');
  };
  const html = () => `<h2>Presets <button class="ib" data-x="close" aria-label="Close">${icon('x')}</button></h2>
    <div class="chips">${tabs.map((c) => `<button data-tab="${c}" class="${c === S.presetTab ? 'on' : ''}">${c === 'Underground' ? 'Underground (10)' : c}</button>`).join('')}</div>
    <div class="list" style="margin-top:6px">${list()}</div>
    ${S.presetTab === 'Mine' ? `<h3>Got a preset code from a friend?</h3><textarea class="inp" id="pcode" placeholder="Paste a KC1… code here"></textarea><button class="btn wide" data-x="paste" style="margin-top:8px">Add preset from code</button>` : ''}
    <p class="note" style="margin-top:12px">Presets load onto <b>${esc(t.name)}</b>. Undo takes you back.</p>`;
  openSheet(html(), (sh) => {
    sh.onclick = (e) => {
      const tab = e.target.closest('[data-tab]');
      if (tab) { S.presetTab = tab.dataset.tab; sh.innerHTML = '<div class="grab"></div>' + html(); return; }
      if (e.target.closest('[data-x=close]')) return closeSheet();
      const del = e.target.closest('[data-pdel]');
      if (del) { e.stopPropagation(); const l = userPresets(); l.splice(+del.dataset.pdel, 1); LS.set('presets', l); sh.innerHTML = '<div class="grab"></div>' + html(); return; }
      if (e.target.closest('[data-x=paste]')) {
        const pr = decodePreset(sh.querySelector('#pcode').value);
        if (!pr) { toast('That code did not work. Copy the whole thing.'); return; }
        const l = userPresets(); l.push(pr); LS.set('presets', l); toast(`Added "${pr.name}"`); sh.innerHTML = '<div class="grab"></div>' + html(); return;
      }
      const b = e.target.closest('[data-pi]'); if (!b) return;
      const items = S.presetTab === 'Mine' ? userPresets() : FACTORY.filter((x) => x.cat === S.presetTab);
      const pr = items[+b.dataset.pi];
      applyPreset(t, pr); closeSheet();
    };
  });
}
function applyPreset(t, pr) {
  t.fx = cloneFx(pr.fx); t.preset = pr.name; t.edited = false;
  S.openFx = {};
  commit(); renderFx();
  toast(`${pr.name} loaded on ${t.name}`);
}
function encodePreset(name, fx) {
  const js = JSON.stringify({ n: name, f: fx.map((u) => [u.type, u.on ? 1 : 0, u.p]) });
  return 'KC1.' + btoa(unescape(encodeURIComponent(js)));
}
function decodePreset(code) {
  try {
    const s = code.trim().replace(/^KC1\./, '');
    const o = JSON.parse(decodeURIComponent(escape(atob(s))));
    const fx = o.f.filter((x) => FX[x[0]]).map((x) => ({ type: x[0], on: !!x[1], p: x[2] }));
    return { name: String(o.n || 'Shared preset').slice(0, 40), cat: 'Mine', note: 'From a friend · ' + fx.length + ' effects', fx };
  } catch (e) { return null; }
}
function savePresetSheet(t) {
  openSheet(`<h2>Save preset</h2>
    <div class="stack"><input class="inp" id="pname" placeholder="Preset name" maxlength="40" value="${esc(t.edited || !t.preset ? '' : t.preset + ' (mine)')}">
    <button class="btn red" data-x="save">Save to My presets</button></div>
    <h3>Send it to a friend</h3>
    <p class="note">Copy this code and text it. They paste it in Presets, then Mine.</p>
    <div class="inp code" style="padding:10px 12px;min-height:0">${esc(encodePreset(t.preset || 'My preset', t.fx))}</div>
    <button class="btn wide" data-x="copy" style="margin-top:8px">Copy code</button>`, (sh) => {
    sh.onclick = async (e) => {
      const b = e.target.closest('[data-x]'); if (!b) return;
      const name = sh.querySelector('#pname').value.trim();
      if (b.dataset.x === 'save') {
        if (!name) { toast('Give it a name first'); return; }
        const l = userPresets().filter((x) => x.name !== name);
        l.push({ name, cat: 'Mine', note: t.fx.length + ' effects · saved ' + new Date().toLocaleDateString(), fx: t.fx.map((u) => ({ type: u.type, on: u.on, p: u.p })) });
        LS.set('presets', l);
        t.preset = name; t.edited = false; commit(); closeSheet(); renderFx(); toast(`Saved "${name}"`);
      } else if (b.dataset.x === 'copy') {
        const code = encodePreset(name || t.preset || 'My preset', t.fx);
        try { await navigator.clipboard.writeText(code); toast('Code copied'); } catch (err) { toast('Press and hold the code to copy it'); }
      }
    };
  });
}
function addFxSheet(t) {
  openSheet(`<h2>Add effect <button class="ib" data-x="close" aria-label="Close">${icon('x')}</button></h2>
    ${CATS.map((c) => `<h3>${c}</h3><div class="grid2">${Object.entries(FX).filter(([, d]) => d.cat === c).map(([k, d]) => `<button class="fxpick" data-fx="${k}"><b>${esc(d.name)}</b><small>${esc(d.desc)}</small></button>`).join('')}</div>`).join('')}`, (sh) => {
    sh.onclick = (e) => {
      if (e.target.closest('[data-x=close]')) return closeSheet();
      const b = e.target.closest('[data-fx]'); if (!b) return;
      const u = { id: uid(), type: b.dataset.fx, on: true, p: withDefaults(b.dataset.fx, {}) };
      const last = t.fx[t.fx.length - 1];
      if (last && last.type === 'limiter' && u.type !== 'limiter') t.fx.splice(t.fx.length - 1, 0, u); else t.fx.push(u);
      S.openFx[u.id] = true; t.edited = true;
      commit(); closeSheet(); renderFx();
      const card = $(`.card[data-i="${t.fx.indexOf(u)}"]`); card && card.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
  });
}

// live pitch display
function onPitch(d) {
  S.pitch.push({ t: performance.now(), i: d.f > 0 ? d.m : 0, o: d.o || 0, tg: d.tg });
  if (S.pitch.length > 400) S.pitch.splice(0, S.pitch.length - 400);
}
function drawPitch() {
  const cv = $('canvas.pitch'); if (!cv) return;
  const w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#0b0909'; g.fillRect(0, 0, w, h);
  const t = selTrack(); const u = t && chainOf(t).find((x) => x.type === 'tune' && x.on); if (!u) return;
  const p = withDefaults('tune', u.p), proj = S.project;
  const key = p.key < 0 ? proj.key : p.key, scale = p.scale === 'Project' ? proj.scale : p.scale;
  const mask = scaleMask(key, scale);
  const now = performance.now(), span = 4000;
  const pts = S.pitch.filter((x) => now - x.t < span);
  const voiced = pts.filter((x) => x.i > 0).map((x) => x.i).sort((a, b) => a - b);
  S.pCenter = voiced.length ? (S.pCenter ? S.pCenter * 0.95 + voiced[voiced.length >> 1] * 0.05 : voiced[voiced.length >> 1]) : (S.pCenter || 57);
  const c = S.pCenter, range = 14, y = (m) => h / 2 - (m - c) / range * h;
  g.font = '700 10px Archivo, sans-serif'; g.textBaseline = 'middle';
  for (let m = Math.floor(c - range / 2) - 1; m <= c + range / 2 + 1; m++) {
    const yy = y(m), pc = ((m % 12) + 12) % 12;
    if (mask[pc]) { g.fillStyle = pc === key ? 'rgba(224,24,47,.35)' : 'rgba(255,255,255,.08)'; g.fillRect(0, yy - 0.5, w, 1); g.fillStyle = pc === key ? '#ff4155' : '#6f645d'; g.fillText(NOTES[pc] + (Math.floor(m / 12) - 1), 4, yy); }
  }
  const line = (k, col, wd) => {
    g.strokeStyle = col; g.lineWidth = wd; g.beginPath(); let on = false;
    for (const pt of pts) {
      const v = pt[k]; const x = w - (now - pt.t) / span * w;
      if (!v) { on = false; continue; }
      if (!on) { g.moveTo(x, y(v)); on = true; } else g.lineTo(x, y(v));
    }
    g.stroke();
  };
  line('i', 'rgba(205,198,189,.55)', 1.5);
  line('o', '#ff4155', 2.5);
  if (!pts.length) {
    g.fillStyle = '#6f645d'; g.font = '600 13px Archivo, sans-serif'; g.textAlign = 'center';
    g.fillText(eng.playing ? 'Waiting for vocals…' : 'Play or record to see your pitch get tuned', w / 2, h - 16); g.textAlign = 'left';
  } else {
    g.fillStyle = '#cdc6bd'; g.font = '600 11px Archivo, sans-serif'; g.textAlign = 'right';
    g.fillText('grey = you   red = tuned', w - 6, 10); g.textAlign = 'left';
  }
}

// ---------------------------------------------------------------- MIXER
function renderMix() {
  const v = $('#v-mix'), p = S.project;
  const strip = (t) => `<div class="strip" data-t="${t.id}" style="--tc:${t.color}">
    <div class="nm">${esc(t.name)}</div>
    <div class="fz"><div class="meter"><i data-m="${t.id}"></i></div><input type="range" min="-60" max="6" step="0.5" value="${t.vol}" data-vol aria-label="${esc(t.name)} volume" style="--v:${((t.vol + 60) / 66 * 100).toFixed(1)}%"></div>
    <div class="db">${t.vol <= -60 ? '-inf' : (t.vol > 0 ? '+' : '') + t.vol} dB</div>
    <input type="range" class="pan" min="-1" max="1" step="0.05" value="${t.pan}" data-pan aria-label="${esc(t.name)} pan" style="--v:${((t.pan + 1) / 2 * 100).toFixed(1)}%">
    <div class="db">${t.pan === 0 ? 'C' : (t.pan < 0 ? 'L' : 'R') + Math.round(Math.abs(t.pan) * 100)}</div>
    <div class="tbtns"><button class="mini m${t.mute ? ' on' : ''}" data-ms="mute">M</button><button class="mini s${t.solo ? ' on' : ''}" data-ms="solo">S</button></div></div>`;
  const m = p.master;
  v.innerHTML = `<div class="mixw">${p.tracks.map(strip).join('')}
    <div class="strip master" data-t="master"><div class="nm">Master</div>
      <div class="fz"><div class="meter"><i data-m="master"></i></div><input type="range" min="-30" max="6" step="0.5" value="${m.vol}" data-vol aria-label="Master volume" style="--v:${((m.vol + 30) / 36 * 100).toFixed(1)}%"></div>
      <div class="db">${(m.vol > 0 ? '+' : '') + m.vol} dB</div>
      <button class="tog${m.limiter !== false ? ' on' : ''}" data-lim style="flex-direction:column;gap:4px;font-size:12px">Limiter<i></i></button>
    </div></div>`;
  const mw = v.querySelector('.mixw');
  mw.oninput = (e) => {
    const el = e.target, s = el.closest('.strip'); if (!s) return;
    const isM = s.dataset.t === 'master', t = isM ? null : T(s.dataset.t);
    if (el.dataset.vol !== undefined) {
      const val = +el.value;
      if (isM) p.master.vol = val; else t.vol = val;
      const lo = +el.min, hi = +el.max; el.style.setProperty('--v', ((val - lo) / (hi - lo) * 100) + '%');
      s.querySelectorAll('.db')[0].textContent = (val <= -60 ? '-inf' : (val > 0 ? '+' : '') + val) + ' dB';
    } else if (el.dataset.pan !== undefined) {
      t.pan = +el.value; el.style.setProperty('--v', ((t.pan + 1) / 2 * 100) + '%');
      s.querySelectorAll('.db')[1].textContent = t.pan === 0 ? 'C' : (t.pan < 0 ? 'L' : 'R') + Math.round(Math.abs(t.pan) * 100);
    }
    eng.ctx && eng.mixOnly(p);
  };
  mw.onchange = () => commit();
  mw.onclick = (e) => {
    const s = e.target.closest('.strip'); if (!s) return;
    if (e.target.closest('[data-lim]')) { p.master.limiter = p.master.limiter === false; commit(); renderMix(); return; }
    const b = e.target.closest('[data-ms]'); if (!b) return;
    const t = T(s.dataset.t); t[b.dataset.ms] = !t[b.dataset.ms]; commit(); renderMix();
  };
}
function meters() {
  if (!eng.playing && !S.recording) { $$('[data-m]').forEach((i) => { i.style.height = '0'; }); return; }
  const lv = eng.levels();
  for (const i of $$('[data-m]')) {
    const v = lv[i.dataset.m] || 0, db = 20 * Math.log10(v + 1e-6);
    const h = Math.max(0, Math.min(1, (db + 48) / 48));
    const host = i.parentNode.clientHeight; i.style.setProperty('--mh', host + 'px');
    i.style.height = (h * 100) + '%';
  }
}

// ---------------------------------------------------------------- SONG SETTINGS (key chip)
let taps = [];
function songSheet() {
  const p = S.project;
  const beat = p.tracks.find((t) => t.kind === 'beat' && t.clips.length);
  openSheet(`<h2>Song settings <button class="ib" data-x="close" aria-label="Close">${icon('x')}</button></h2>
    <h3>Key (Auto-Tune snaps to this)</h3>
    <div class="keys">${NOTES.map((n, j) => `<button class="${p.key === j ? 'on' : ''}" data-key="${j}">${n}</button>`).join('')}</div>
    <div style="margin-top:8px"><select id="sScale" aria-label="Scale">${Object.keys(SCALES).map((s) => `<option${s === p.scale ? ' selected' : ''}>${s}</option>`).join('')}</select></div>
    ${beat ? `<button class="btn wide" data-x="detect" style="margin-top:8px">Detect key and BPM from the beat</button>` : ''}
    <h3>Tempo</h3>
    <div class="big-num"><button class="btn" data-x="bpm-">−</button><input class="inp" id="sBpm" type="number" inputmode="numeric" min="40" max="240" value="${p.bpm}" aria-label="BPM"><button class="btn" data-x="bpm+">+</button><button class="btn" data-x="tap" style="width:auto;padding:0 16px">Tap</button></div>
    <h3>Recording</h3>
    <button class="tog${settings.countIn ? ' on' : ''}" data-set="countIn">Count-in (1 bar of clicks)<i></i></button>
    <button class="tog${p.metro ? ' on' : ''}" data-x="metro">Metronome<i></i></button>
    <button class="tog${settings.monitor ? ' on' : ''}" data-set="monitor">Hear myself with effects (headphones)<i></i></button>
    <button class="tog${settings.snap ? ' on' : ''}" data-set="snap">Snap clips to the beat grid<i></i></button>
    ${prmHTML({ k: 'off', n: 'Recording sync (if takes land late or early)', min: -150, max: 250, step: 5, unit: 'ms' }, settings.offsetMs, 'sOff')}
    <p class="note">Takes landing late? Turn this up. Bluetooth headphones need about +150 ms.</p>`, (sh) => {
    sh.querySelector('#sScale').onchange = (e) => { p.scale = e.target.value; p.keySet = true; commit(); updateTop(); };
    const bpm = sh.querySelector('#sBpm');
    bpm.onchange = () => { p.bpm = Math.max(40, Math.min(240, Math.round(+bpm.value || 140))); bpm.value = p.bpm; commit(); renderView(); };
    const off = sh.querySelector('#sOff');
    off.oninput = () => { settings.offsetMs = +off.value; setOut(off); off.parentNode.querySelector('output').textContent = fmtVal({ unit: 'ms' }, settings.offsetMs); saveSettings(); };
    sh.onclick = (e) => {
      const k = e.target.closest('[data-key]');
      if (k) { p.key = +k.dataset.key; p.keySet = true; commit(); sh.querySelectorAll('[data-key]').forEach((b) => b.classList.toggle('on', b === k)); return; }
      const s = e.target.closest('[data-set]');
      if (s) { settings[s.dataset.set] = !settings[s.dataset.set]; saveSettings(); s.classList.toggle('on'); updateTop(); return; }
      const b = e.target.closest('[data-x]'); if (!b) return;
      const x = b.dataset.x;
      if (x === 'close') closeSheet();
      else if (x === 'detect') { closeSheet(); detectFromBeat(beat, true); }
      else if (x === 'metro') { p.metro = !p.metro; b.classList.toggle('on'); commit(); }
      else if (x === 'bpm-' || x === 'bpm+') { p.bpm = Math.max(40, Math.min(240, p.bpm + (x === 'bpm+' ? 1 : -1))); bpm.value = p.bpm; commit(); }
      else if (x === 'tap') {
        const now = performance.now(); taps = taps.filter((t) => now - t < 2500); taps.push(now);
        if (taps.length >= 3) { const d = (taps[taps.length - 1] - taps[0]) / (taps.length - 1); p.bpm = Math.round(60000 / d); bpm.value = p.bpm; commit(); }
      }
    };
  });
}
$('#keyChip').onclick = songSheet;

// ---------------------------------------------------------------- PROJECTS / MENU
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; });
async function menuSheet() {
  const list = (await store.listProjects()).sort((a, b) => b.updated - a.updated);
  openSheet(`<h2>Kullen &amp; Chery <button class="ib" data-x="close" aria-label="Close">${icon('x')}</button></h2>
    <div class="row"><button class="btn red" data-x="new">${icon('plus')}New song</button>${ANDROID ? '' : `<button class="btn" data-x="install">${icon('share')}Install app</button>`}</div>
    <h3>Your songs</h3>
    <div class="list">${list.map((p) => `<button class="li${p.id === S.project.id ? ' on' : ''}" data-open="${p.id}"><div><b>${esc(p.name)}</b><small>${p.tracks.length} tracks · ${NOTES[p.key]} ${esc(p.scale.toLowerCase())} · ${p.bpm} BPM · ${new Date(p.updated).toLocaleDateString()}</small></div></button>`).join('')}</div>
    <h3>This song</h3>
    <div class="row"><button class="btn" data-x="rename">Rename</button><button class="btn" data-x="copy">Duplicate</button><button class="btn red" data-x="delete">Delete</button></div>
    <h3>Friends</h3>
    <button class="btn wide" data-x="friends">How my friends get the app</button>
    <p class="note" style="margin-top:14px">Kullen and Chery Electronics · Studio 1.0 · Your songs are saved on this phone only.</p>`, (sh) => {
    sh.onclick = async (e) => {
      const o = e.target.closest('[data-open]');
      if (o) { const p = await store.getProject(o.dataset.open); if (p) { closeSheet(); await openProject(p); } return; }
      const b = e.target.closest('[data-x]'); if (!b) return;
      const x = b.dataset.x;
      if (x === 'close') closeSheet();
      else if (x === 'new') { const p = newProject('Untitled song'); await store.putProject(p); closeSheet(); await openProject(p); }
      else if (x === 'install') installSheet();
      else if (x === 'friends') friendsSheet();
      else if (x === 'rename') renameSheet();
      else if (x === 'copy') {
        const n = JSON.parse(JSON.stringify(S.project)); n.id = uid(); n.name = S.project.name + ' (copy)'; n.updated = Date.now();
        await store.putProject(n); closeSheet(); await openProject(n); toast('Duplicated');
      } else if (x === 'delete') {
        openSheet(`<h2>Delete "${esc(S.project.name)}"?</h2><p class="note">This can't be undone.</p><div class="row" style="margin-top:12px"><button class="btn" data-y="no">Keep it</button><button class="btn red" data-y="yes">Delete</button></div>`, (s2) => {
          s2.onclick = async (ev) => {
            const y = ev.target.closest('[data-y]'); if (!y) return;
            if (y.dataset.y === 'no') return closeSheet();
            const gone = S.project;
            await store.delProject(gone.id);
            for (const t of gone.tracks) for (const c of t.clips) store.delAudio(c.buf).catch(() => { });
            const rest = (await store.listProjects()).sort((a, b) => b.updated - a.updated);
            closeSheet();
            await openProject(rest[0] || newProject('Untitled song'));
          };
        });
      }
    };
  });
}
function renameSheet() {
  openSheet(`<h2>Rename song</h2><div class="stack"><input class="inp" id="rn" value="${esc(S.project.name)}" maxlength="60"><button class="btn red" data-x="ok">Save</button></div>`, (sh) => {
    const i = sh.querySelector('#rn'); i.focus(); i.select();
    const done = () => { S.project.name = i.value.trim() || S.project.name; commit(); closeSheet(); };
    sh.querySelector('[data-x=ok]').onclick = done;
    i.onkeydown = (e) => { if (e.key === 'Enter') done(); };
  });
}
$('#projName').onclick = renameSheet;
$('#menuBtn').onclick = menuSheet;

function isIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
function installSheet() {
  const ios = isIOS();
  if (installEvt && ios) { installEvt.prompt(); installEvt.userChoice.finally(() => { installEvt = null; }); return; }
  openSheet(`<h2>Install on your phone <button class="ib" data-x="close" aria-label="Close">${icon('x')}</button></h2>
    ${ios ? `<ol class="note" style="font-size:16px;line-height:1.6;padding-left:20px;color:var(--ink)">
      <li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button at the bottom.</li><li>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol>
      <p class="note">It opens full screen like a normal app and works offline.</p>`
    : `<h3>Option 1: real Android app</h3>
      <a class="btn red wide" href="${APK_PATH}" download="KullenChery.apk">${icon('file')}Download the Android app (APK)</a>
      <p class="note">Open the downloaded file and tap Install. If Android asks, allow installs from your browser.</p>
      <h3>Option 2: install from the browser</h3>
      ${installEvt ? `<button class="btn wide" data-x="pwa">${icon('share')}Install now</button>` : `<ol class="note" style="font-size:16px;line-height:1.6;padding-left:20px;color:var(--ink)">
      <li>Open this page in <b>Chrome</b>.</li><li>Tap the <b>⋮</b> menu, top right.</li><li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li></ol>`}
      <p class="note">Both work offline.</p>`}`, (sh) => {
      sh.onclick = (e) => {
        if (e.target.closest('[data-x=close]')) closeSheet();
        if (e.target.closest('[data-x=pwa]') && installEvt) { installEvt.prompt(); installEvt.userChoice.finally(() => { installEvt = null; closeSheet(); }); }
      };
    });
}
function friendsSheet() {
  const here = location.origin + location.pathname.replace(/index\.html$/, '');
  const url = SITE_URL || (ANDROID ? '' : here);
  const local = !url || /localhost|127\.0\.0\.1|^http:\/\/192\./.test(url);
  openSheet(`<h2>Get your friends on <button class="ib" data-x="close" aria-label="Close">${icon('x')}</button></h2>
    ${local ? `<p class="note">You're on a local address your friends can't open. On the PC, run <b>Go-Public.bat</b> in the kullen-chery folder. It prints a public https link.</p>` : ''}
    ${url ? `<div class="inp code" style="padding:10px 12px;min-height:0;font-size:14px">${esc(url)}</div>` : ''}
    <button class="btn red wide" data-x="copy" style="margin-top:8px">Copy link</button>
    <h3>Then each friend</h3>
    <ol class="note" style="font-size:15px;line-height:1.6;padding-left:20px;color:var(--ink)"><li>Opens the link on their phone.</li><li>Android: taps <b>Download the Android app</b>. iPhone: Share, then <b>Add to Home Screen</b>.</li><li>Done. It works offline after that.</li></ol>
    <p class="note">Everyone's songs stay on their own phone. Share presets with the Save button's code.</p>`, (sh) => {
    sh.onclick = async (e) => {
      if (e.target.closest('[data-x=close]')) return closeSheet();
      if (e.target.closest('[data-x=copy]')) { try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch (err) { toast('Press and hold the link to copy it'); } }
    };
  });
}

// ---------------------------------------------------------------- EXPORT
function exportSheet() {
  const p = S.project;
  if (!p.tracks.some((t) => t.clips.length)) { toast('Nothing to export yet'); return; }
  let what = 'mix', bits = 16;
  const html = () => `<h2>Export <button class="ib" data-x="close" aria-label="Close">${icon('x')}</button></h2>
    <div class="list">
      ${[['mix', 'Full song', 'Beat and vocals with all effects'], ['vox', 'Vocals only', 'Every vocal track with effects, no beat'], ['beat', 'Beat only', 'Beat tracks with their effects'], ['stems', 'Stems', 'One file per track, for a real mix']].map(([k, n, d]) => `<button class="li${what === k ? ' on' : ''}" data-w="${k}"><div><b>${n}</b><small>${d}</small></div></button>`).join('')}
    </div>
    <h3>Quality</h3>
    <div class="seg"><button data-b="16" class="${bits === 16 ? 'on' : ''}">WAV 16-bit</button><button data-b="24" class="${bits === 24 ? 'on' : ''}">WAV 24-bit</button></div>
    <button class="btn red wide" data-x="go" style="margin-top:14px">${icon('share')}Render</button>
    <div id="exOut" class="stack" style="margin-top:12px"></div>`;
  openSheet(html(), (sh) => {
    sh.onclick = async (e) => {
      const w = e.target.closest('[data-w]'); if (w) { what = w.dataset.w; sh.innerHTML = '<div class="grab"></div>' + html(); return; }
      const b2 = e.target.closest('[data-b]'); if (b2) { bits = +b2.dataset.b; sh.innerHTML = '<div class="grab"></div>' + html(); return; }
      const x = e.target.closest('[data-x]'); if (!x) return;
      if (x.dataset.x === 'close') return closeSheet();
      if (x.dataset.x !== 'go') return;
      await eng.resume();
      const was = eng.playing; if (was) { eng.stop(); S.pos = eng.pos; updateTop(); }
      const base = p.name.replace(/[^\w\- ]+/g, '').trim() || 'song';
      const jobs = [];
      if (what === 'mix') jobs.push([base, null]);
      else if (what === 'vox') jobs.push([base + ' (vocals)', (t) => t.kind !== 'beat']);
      else if (what === 'beat') jobs.push([base + ' (beat)', (t) => t.kind === 'beat']);
      else p.tracks.filter((t) => t.clips.length).forEach((t) => jobs.push([base + ' - ' + t.name.replace(/[^\w\- ]+/g, ''), (x) => x === t, true]));
      const files = [];
      try {
        for (let i = 0; i < jobs.length; i++) {
          busy(`Rendering ${jobs.length > 1 ? (i + 1) + ' of ' + jobs.length : ''}… effects and all`);
          const [name, only, ign] = jobs[i];
          const blob = await eng.exportWav(p, { only, bits, ignoreMute: !!ign });
          files.push(new File([blob], name + '.wav', { type: 'audio/wav' }));
        }
      } catch (err) { busy(false); toast('Export failed: ' + err.message, 5000); return; }
      busy(false);
      const out = sh.querySelector('#exOut');
      if (ANDROID) {
        out.innerHTML = `<button class="btn red wide" data-n="share">${icon('share')}Share${files.length > 1 ? ' all' : ''}…</button><button class="btn wide" data-n="save">${icon('file')}Save to Downloads</button>`;
        out.onclick = async (ev) => {
          const b = ev.target.closest('[data-n]'); if (!b) return; ev.stopPropagation();
          busy('Saving…');
          try { let msg = ''; for (const f of files) msg = await nativeSave(f, b.dataset.n === 'share' && files.length === 1); if (b.dataset.n === 'share' && files.length > 1) window.KCAndroid.shareLast(files.length); toast(msg || 'Saved'); }
          catch (err) { toast('Could not save: ' + err.message, 5000); }
          busy(false);
        };
        toast('Rendered. Share it or save it.');
        return;
      }
      const canShare = navigator.canShare && navigator.canShare({ files });
      out.innerHTML = files.map((f, i) => `<a class="btn wide" download="${esc(f.name)}" href="${URL.createObjectURL(f)}">${icon('file')}Save ${esc(f.name)} (${(f.size / 1048576).toFixed(1)} MB)</a>`).join('') +
        (canShare ? `<button class="btn red wide" data-x="share">${icon('share')}Share${files.length > 1 ? ' all' : ''}…</button>` : '');
      const sb = out.querySelector('[data-x=share]');
      if (sb) sb.onclick = async (ev) => { ev.stopPropagation(); try { await navigator.share({ files, title: p.name }); } catch (err) { } };
      toast('Rendered. Save it or share it.');
    };
  });
}
$('#exportBtn').onclick = exportSheet;

// Android app: stream the file to Java in base64 chunks, it writes to Downloads/Kullen and Chery.
async function nativeSave(file, share) {
  const A = window.KCAndroid, CH = 3 * 262144;
  A.begin(file.name);
  for (let o = 0; o < file.size; o += CH) {
    const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(file.slice(o, o + CH)); });
    A.chunk(b64);
  }
  return A.finish(!!share);
}
window.__kcImportUrl = async (url, name) => {
  try { const b = await (await fetch(url)).blob(); await importFiles([new File([b], name || 'shared audio', { type: b.type })], {}); }
  catch (e) { toast('Could not open the shared file'); }
};
window.__kcBack = () => { if (!$('#sheet').hidden) { closeSheet(); return true; } if (S.selClip) { S.selClip = null; renderAll(); return true; } if (S.view !== 'tracks') { go('tracks'); return true; } return false; };

// ---------------------------------------------------------------- BOOT
async function openProject(p) {
  if (eng.playing) eng.stop();
  S.project = p; S.saved = JSON.stringify(p); S.undo = []; S.redo = []; S.selClip = null; S.pos = 0;
  S.selTrack = p.tracks.find((t) => t.kind !== 'beat')?.id || p.tracks[0]?.id || null; S.armed = null;
  LS.set('last', p.id);
  await store.putProject(p);
  renderAll();
  if (eng.ctx) {
    const ids = new Set(); p.tracks.forEach((t) => t.clips.forEach((c) => ids.add(c.buf)));
    if (ids.size) busy('Loading song…');
    try { for (const id of ids) await eng.loadBuffer(id); } catch (e) { console.warn(e); }
    busy(false);
    eng.sync(p);
    renderView();
  }
}

async function boot() {
  try { await eng.init(); } catch (e) { console.warn('audio init', e); toast('Audio could not start in this browser', 5000); }
  let p = null;
  try { const id = LS.get('last', null); if (id) p = await store.getProject(id); } catch (e) { }
  if (!p) p = newProject('Untitled song');
  await openProject(p);
  requestAnimationFrame(frame);
  const unlock = () => { eng.resume().catch(() => { }); };
  document.addEventListener('pointerdown', unlock, { once: true });
  if (!ANDROID && 'serviceWorker' in navigator && location.protocol !== 'file:' && !/[?&]nosw/.test(location.search)) navigator.serviceWorker.register('sw.js').catch(() => { });
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input,textarea,select')) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'r') toggleRec();
    else if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (e.key === 'Escape') closeSheet();
  });
  window.addEventListener('resize', () => { if (S.view === 'tracks') { drawRuler(); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden && S.project) store.putProject(JSON.parse(JSON.stringify(S.project))).catch(() => { }); });
}
window.__kc.S = S; window.__kc.importFiles = importFiles; window.__kc.applyPreset = (name) => applyPreset(selTrack(), findPreset(name)); window.__kc.go = go;
window.__kc.toggleRec = toggleRec; window.__kc.togglePlay = togglePlay; window.__kc.commit = commit;
boot();
