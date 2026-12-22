// Vocal Looks: one-tap vocal effects with a single Intensity knob (0..1).
// Each look returns an FX list that runs BEFORE the track's own chain.
const L = (a, b, t) => a + (b - a) * t;
const f = (type, p) => ({ type, on: true, p });

export const LOOK_CATS = ['Tune', 'Harmony', 'Character', 'Space'];

export const LOOKS = [
  // ---- Tune ----
  { id: 'classic', cat: 'Tune', name: 'Classic', note: 'Clean pitch correction', fx: (a) => [f('tune', { speed: L(90, 8, a), hum: L(40, 10, a) })] },
  { id: 'robot', cat: 'Tune', name: 'Robot', note: 'Hard snap, zero glide', fx: (a) => [f('tune', { speed: 0, mix: L(40, 100, a) })] },
  { id: 'smooth', cat: 'Tune', name: 'Smooth', note: 'R&B glide between notes', fx: (a) => [f('tune', { speed: L(70, 22, a), hum: 45 }), f('chorus', { rate: 0.6, depth: 25, mix: L(0, 22, a) })] },
  { id: 'melodic', cat: 'Tune', name: 'Melodic', note: 'Fast tune, doubled, echoed', fx: (a) => [f('tune', { speed: L(30, 8, a) }), f('doubler', { mix: L(10, 40, a) }), f('delay', { time: '1/8.', fb: 28, mix: L(4, 16, a) })] },
  { id: 'glitch', cat: 'Tune', name: 'Glitch', note: 'Robot tune with digital crunch', fx: (a) => [f('tune', { speed: 0 }), f('crush', { bits: Math.round(L(12, 6, a)), down: Math.round(L(1, 5, a)), mix: L(15, 55, a) })] },
  { id: 'natural', cat: 'Tune', name: 'Natural', note: 'Light fix, keeps your vibrato', fx: (a) => [f('tune', { speed: L(160, 50, a), hum: 60, amount: L(30, 85, a) })] },
  // ---- Harmony ----
  { id: 'duet', cat: 'Harmony', name: 'Duet', note: 'An octave-down twin', fx: (a) => [f('tune', { speed: 5 }), f('harmony', { a: -12, al: L(15, 60, a), bl: 0, spread: 30 })] },
  { id: 'octup', cat: 'Harmony', name: 'Octave Up', note: 'High twin floating above', fx: (a) => [f('tune', { speed: 5 }), f('harmony', { a: 12, al: L(10, 45, a), bl: 0, spread: 40 })] },
  { id: 'bigharm', cat: 'Harmony', name: 'Big Harmony', note: 'Low octave plus a fifth', fx: (a) => [f('tune', { speed: 4 }), f('harmony', { a: -12, al: L(15, 45, a), b: 7, bl: L(10, 35, a), spread: 70 })] },
  { id: 'choir', cat: 'Harmony', name: 'Choir', note: 'Stacked, wide and washed', fx: (a) => [f('tune', { speed: 8 }), f('harmony', { a: 4, al: L(10, 35, a), b: 7, bl: L(10, 35, a), spread: 90 }), f('chorus', { mix: 30 }), f('reverb', { size: 3, mix: L(10, 28, a) })] },
  { id: 'thirds', cat: 'Harmony', name: 'Thirds', note: 'Sweet harmony a third up', fx: (a) => [f('tune', { speed: 6 }), f('harmony', { a: 3, al: L(15, 55, a), bl: 0, spread: 50 })] },
  { id: 'power', cat: 'Harmony', name: 'Power', note: 'Fifth up, octave down, hard', fx: (a) => [f('tune', { speed: 0 }), f('harmony', { a: 7, al: L(10, 40, a), b: -12, bl: L(10, 40, a), spread: 60 }), f('sat', { drive: L(10, 45, a) })] },
  // ---- Character ----
  { id: 'baby', cat: 'Character', name: 'Baby Vamp', note: 'High, young, cartoon-cute', fx: (a) => [f('tune', { speed: 0, shift: Math.round(L(1, 4, a)), formant: L(1, 5, a) })] },
  { id: 'demon', cat: 'Character', name: 'Demon', note: 'Deep, dark, possessed', fx: (a) => [f('tune', { speed: 0, shift: -Math.round(L(3, 9, a)), formant: -L(1.5, 5, a) }), f('dist', { drive: L(10, 40, a), mix: 25 })] },
  { id: 'chip', cat: 'Character', name: 'Chipmunk', note: 'Squeaky sped-up voice', fx: (a) => [f('pitch', { shift: Math.round(L(3, 9, a)), formant: L(2, 6, a) })] },
  { id: 'giant', cat: 'Character', name: 'Giant', note: 'Huge chest, slow and low', fx: (a) => [f('pitch', { shift: -Math.round(L(1, 4, a)), formant: -L(2, 6, a) }), f('eq', { hp: 40, low: L(1, 5, a), mid: 0, pres: 0, air: 0 })] },
  { id: 'phone', cat: 'Character', name: 'Phone Call', note: 'Thin speaker voice', fx: (a) => [f('lofi', { mix: L(35, 100, a), drive: L(10, 40, a) })] },
  { id: 'blown', cat: 'Character', name: 'Blown Out', note: 'Clipped, distorted, rage', fx: (a) => [f('dist', { drive: L(30, 95, a), mix: L(30, 85, a), level: -7 }), f('sat', { drive: L(20, 70, a) })] },
  // ---- Space ----
  { id: 'verb', cat: 'Space', name: 'Vocal Verb', note: 'Polished room to hall', fx: (a) => [f('reverb', { size: L(0.8, 3.5, a), mix: L(8, 30, a), damp: 45 })] },
  { id: 'echo', cat: 'Space', name: 'Echo', note: 'Tempo-synced repeats', fx: (a) => [f('delay', { time: '1/8.', fb: L(15, 55, a), mix: L(8, 30, a) })] },
  { id: 'wide', cat: 'Space', name: 'Wide Double', note: 'Two of you, left and right', fx: (a) => [f('doubler', { mix: L(20, 70, a), width: 100 }), f('width', { w: L(110, 170, a) })] },
  { id: 'dream', cat: 'Space', name: 'Dream', note: 'Soft, floaty, far away', fx: (a) => [f('chorus', { mix: L(15, 40, a) }), f('reverb', { size: L(2.5, 6, a), mix: L(15, 40, a), damp: 30 }), f('filter', { freq: L(12000, 5500, a) })] },
  { id: 'stadium', cat: 'Space', name: 'Stadium', note: 'Giant arena throw', fx: (a) => [f('delay', { time: '1/4', fb: L(20, 40, a), mix: L(8, 20, a) }), f('reverb', { size: L(3, 7, a), mix: L(12, 32, a), pre: 60 })] },
  { id: 'tapeecho', cat: 'Space', name: 'Tape Echo', note: 'Wobbly old echo machine', fx: (a) => [f('tape', { wow: L(15, 60, a), flutter: L(10, 40, a) }), f('delay', { time: '1/4', fb: L(25, 55, a), tone: 2800, mix: L(10, 28, a) })] },
];

export function lookFx(look) {
  if (!look || !look.id) return [];
  const d = LOOKS.find((x) => x.id === look.id);
  if (!d) return [];
  const a = Math.max(0, Math.min(1, (look.amt ?? 60) / 100));
  return d.fx(a).map((u, i) => ({ id: 'L' + look.id + i, type: u.type, on: true, p: u.p }));
}
