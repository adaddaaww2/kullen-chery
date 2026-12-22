// Factory presets. A preset is an FX chain; params not listed fall back to effect defaults.
// "Underground" presets are vocal chains inspired by each artist's recorded sound.

const f = (type, p = {}, on = true) => ({ type, p, on });

export const FACTORY = [
  // ---------- Underground ----------
  {
    name: 'Ken Carson', cat: 'Underground', note: 'Hard robot tune, blown-out X-mode rage grit, short room.',
    fx: [
      f('gate', { thr: -48 }), f('eq', { hp: 120, mid: -3, midf: 400, pres: 4, air: 3 }),
      f('tune', { speed: 0, amount: 100 }), f('comp', { thr: -26, ratio: 6, gain: 9 }),
      f('dist', { drive: 55, tone: 6500, level: -5, mix: 45 }), f('sat', { drive: 50 }),
      f('deess', { thr: -26 }), f('doubler', { spread: 14, mix: 30 }),
      f('reverb', { size: 0.9, mix: 12, damp: 30 }), f('limiter', { gain: 4 }),
    ],
  },
  {
    name: 'Destroy Lonely', cat: 'Underground', note: 'Smooth lazy tune, warm low-mids, big plate and dotted delay.',
    fx: [
      f('gate', { thr: -52 }), f('eq', { hp: 85, low: 1.5, mid: -2, midf: 600, pres: 1.5, air: 2.5 }),
      f('tune', { speed: 28, hum: 25 }), f('comp', { thr: -24, ratio: 4, gain: 7 }),
      f('sat', { drive: 25, tone: 11000 }), f('deess', {}),
      f('chorus', { rate: 0.5, depth: 25, mix: 18 }),
      f('delay', { time: '1/4.', fb: 30, tone: 3800, mix: 16 }),
      f('reverb', { size: 2.6, mix: 22, damp: 55, pre: 30 }), f('limiter', {}),
    ],
  },
  {
    name: 'Che', cat: 'Underground', note: 'Maximum aggression: hard tune, crushed distortion, loud and in your face.',
    fx: [
      f('gate', { thr: -46 }), f('eq', { hp: 140, mid: -2, pres: 5, air: 2 }),
      f('tune', { speed: 0 }), f('comp', { thr: -30, ratio: 8, att: 2, gain: 11 }),
      f('dist', { drive: 75, tone: 5500, level: -6, mix: 60 }), f('crush', { bits: 10, down: 2, mix: 25 }),
      f('exciter', { amount: 35 }), f('reverb', { size: 0.7, mix: 9 }), f('limiter', { gain: 6 }),
    ],
  },
  {
    name: 'OsamaSon', cat: 'Underground', note: 'Clipped to death, distorted bass-heavy screams, fast tune.',
    fx: [
      f('eq', { hp: 70, low: 3, mid: 2, midf: 900, pres: 3, air: 0 }),
      f('tune', { speed: 6 }), f('comp', { thr: -32, ratio: 10, att: 1, gain: 12 }),
      f('dist', { drive: 90, tone: 4500, level: -7, mix: 80 }), f('sat', { drive: 70, tone: 8000 }),
      f('reverb', { size: 1.1, mix: 10, damp: 70 }), f('limiter', { gain: 7, ceil: -0.5 }),
    ],
  },
  {
    name: 'Nettspend', cat: 'Underground', note: 'Airy, bright and young: light formant lift, dreamy space.',
    fx: [
      f('gate', { thr: -54 }), f('eq', { hp: 130, mid: -3, midf: 350, pres: 3, air: 5 }),
      f('tune', { speed: 10, formant: 1 }), f('comp', { thr: -22, ratio: 4, gain: 6 }),
      f('deess', { thr: -30 }), f('chorus', { rate: 0.7, depth: 35, mix: 25 }),
      f('delay', { time: '1/8', fb: 28, mix: 14 }), f('reverb', { size: 3.2, mix: 25, damp: 25 }), f('limiter', {}),
    ],
  },
  {
    name: 'Xaviersobased', cat: 'Underground', note: 'Lo-fi jerk: crunchy phone-mic texture, bitcrushed, hard tune.',
    fx: [
      f('tune', { speed: 0 }), f('comp', { thr: -28, ratio: 8, gain: 10 }),
      f('lofi', { lo: 280, hi: 5200, drive: 45, mix: 55 }), f('crush', { bits: 8, down: 3, mix: 40 }),
      f('sat', { drive: 45 }), f('reverb', { size: 0.6, mix: 8 }), f('limiter', { gain: 5 }),
    ],
  },
  {
    name: 'Lucki', cat: 'Underground', note: 'Dark and mellow: soft tune, rolled-off top, deep dark reverb.',
    fx: [
      f('gate', { thr: -55 }), f('eq', { hp: 75, low: 2, mid: -1, midf: 700, pres: -1, air: -2, lp: 11000 }),
      f('tune', { speed: 45, hum: 40, amount: 85 }), f('comp', { thr: -24, ratio: 3, gain: 6 }),
      f('tape', { wow: 15, flutter: 10, warmth: 45, tone: 8500 }),
      f('delay', { time: '1/4', fb: 35, tone: 2500, mix: 15 }), f('reverb', { size: 3.5, mix: 22, damp: 80 }), f('limiter', {}),
    ],
  },
  {
    name: 'Summrs', cat: 'Underground', note: 'Melodic plugg: smooth fast tune, doubled, wide shimmer.',
    fx: [
      f('gate', { thr: -52 }), f('eq', { hp: 100, mid: -2, pres: 2.5, air: 3.5 }),
      f('tune', { speed: 12, hum: 15 }), f('comp', { thr: -22, ratio: 4, gain: 7 }), f('deess', {}),
      f('doubler', { spread: 20, detune: 40, mix: 35 }), f('chorus', { rate: 0.9, depth: 30, mix: 20 }),
      f('delay', { time: '1/8.', fb: 30, mix: 15 }), f('reverb', { size: 2.2, mix: 20 }), f('limiter', {}),
    ],
  },
  {
    name: 'Autumn!', cat: 'Underground', note: 'Pluggnb wave: glossy tune, lush chorus, long echoes.',
    fx: [
      f('gate', { thr: -54 }), f('eq', { hp: 95, mid: -2.5, midf: 500, pres: 2, air: 4 }),
      f('tune', { speed: 18, hum: 20 }), f('comp', { thr: -23, ratio: 4, gain: 7 }), f('deess', {}),
      f('chorus', { rate: 0.6, depth: 45, mix: 30 }), f('delay', { time: '1/4.', fb: 42, tone: 4000, mix: 20 }),
      f('reverb', { size: 4, mix: 26, damp: 40, pre: 40 }), f('width', { w: 140 }), f('limiter', {}),
    ],
  },
  {
    name: 'Lazer Dim 700', cat: 'Underground', note: 'Chaotic: pitched up, cartoon formant, robot tune, crushed.',
    fx: [
      f('tune', { speed: 0, shift: 2, formant: 3 }), f('comp', { thr: -30, ratio: 8, gain: 10 }),
      f('dist', { drive: 60, mix: 50, level: -5 }), f('crush', { bits: 7, down: 4, mix: 35 }),
      f('phaser', { rate: 0.3, depth: 40, mix: 20 }), f('reverb', { size: 0.8, mix: 10 }), f('limiter', { gain: 5 }),
    ],
  },
  // ---------- House ----------
  {
    name: 'tox5ic', cat: 'House', note: 'Kullen and Chery signature: vamp robot tune, dirty, wide, loud.',
    fx: [
      f('gate', { thr: -50 }), f('eq', { hp: 110, mid: -3, midf: 420, pres: 4, air: 4 }),
      f('tune', { speed: 0 }), f('comp', { thr: -27, ratio: 7, gain: 10 }),
      f('dist', { drive: 50, mix: 40, level: -5 }), f('sat', { drive: 40 }), f('deess', {}),
      f('doubler', { spread: 16, mix: 32 }), f('delay', { time: '1/8.', fb: 25, mix: 10 }),
      f('reverb', { size: 1.4, mix: 13 }), f('width', { w: 125 }), f('limiter', { gain: 5 }),
    ],
  },
  // ---------- Essentials ----------
  {
    name: 'Clean Vocal', cat: 'Essentials', note: 'Natural, polished, radio-clean.',
    fx: [f('gate', { thr: -55 }), f('eq', {}), f('tune', { speed: 40, hum: 30 }), f('comp', {}), f('deess', {}), f('reverb', { size: 1.4, mix: 12 }), f('limiter', {})],
  },
  {
    name: 'Hard Tune', cat: 'Essentials', note: 'The classic robot auto-tune sound, nothing else.',
    fx: [f('eq', {}), f('tune', { speed: 0 }), f('comp', {}), f('reverb', { size: 1.2, mix: 10 })],
  },
  {
    name: 'Baby Voice', cat: 'Essentials', note: 'High-pitched vamp voice: pitch and formant up.',
    fx: [f('eq', { hp: 150, air: 3 }), f('tune', { speed: 0, shift: 3, formant: 4 }), f('comp', { gain: 8 }), f('doubler', { mix: 25 }), f('reverb', { size: 1.3, mix: 12 }), f('limiter', {})],
  },
  {
    name: 'Demon Voice', cat: 'Essentials', note: 'Deep, dark and evil: octave down with a low formant.',
    fx: [f('tune', { speed: 0, shift: -7, formant: -4 }), f('harmony', { a: -12, al: 35, bl: 0 }), f('dist', { drive: 35, mix: 30 }), f('comp', { gain: 8 }), f('reverb', { size: 2.5, mix: 18, damp: 80 }), f('limiter', {})],
  },
  {
    name: 'Ad-libs (Phone)', cat: 'Essentials', note: 'Thin telephone ad-libs that sit behind the main vocal.',
    fx: [f('tune', { speed: 0 }), f('lofi', {}), f('comp', { gain: 6 }), f('delay', { time: '1/8', fb: 30, mix: 25 }), f('width', { w: 160 }), f('reverb', { size: 1.5, mix: 20 })],
  },
  {
    name: 'Ad-libs (Wide)', cat: 'Essentials', note: 'Panned wide, pitched, echoed. Sits around the main vocal.',
    fx: [f('tune', { speed: 0 }), f('eq', { hp: 200, pres: 3 }), f('comp', { gain: 6 }), f('doubler', { mix: 60, width: 100 }), f('delay', { time: '1/4', fb: 35, mix: 25 }), f('reverb', { size: 2, mix: 22 })],
  },
  {
    name: 'Stacked Harmony', cat: 'Essentials', note: 'Choir-like stack with an octave below.',
    fx: [f('tune', { speed: 5 }), f('harmony', { a: -12, al: 40, b: 7, bl: 25 }), f('chorus', { mix: 25 }), f('comp', {}), f('reverb', { size: 3, mix: 24 })],
  },
  {
    name: 'Raw (no effects)', cat: 'Essentials', note: 'Empty chain.', fx: [],
  },
  // ---------- Beat ----------
  { name: 'Beat: Clean', cat: 'Beat', note: 'Beat untouched.', fx: [] },
  { name: 'Beat: Duck Mids', cat: 'Beat', note: 'Carves space in the mids for your vocal.', fx: [f('eq', { hp: 20, mid: -3, midf: 2500, pres: -2, air: 0, low: 0 })] },
  { name: 'Beat: Slowed + Reverb', cat: 'Beat', note: 'Dark, dreamy and washed out.', fx: [f('filter', { freq: 6000 }), f('reverb', { size: 4, mix: 25, damp: 60 })] },
  { name: 'Beat: Lo-fi Tape', cat: 'Beat', note: 'Old tape wobble and warmth.', fx: [f('tape', { wow: 45, flutter: 30 }), f('crush', { bits: 12, down: 2, mix: 30 })] },
  { name: 'Beat: Intro Filter', cat: 'Beat', note: 'Muffled, like it is in the next room.', fx: [f('filter', { freq: 700, q: 1.5 })] },
];

export const PRESET_CATS = ['Underground', 'House', 'Essentials', 'Beat', 'Mine'];
