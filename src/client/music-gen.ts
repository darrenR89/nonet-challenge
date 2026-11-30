// A new tune for each play. A seed picks a mood (key, scale, tempo, chords,
// patterns, swing, which piano, strings and synths play the parts) and every
// loop is drawn from it, sample by sample. The sound stays in one family: a
// soft, pedalled piano leads, played a little loosely, over a long, airy synth
// chord, with plucked koto and shamisen, bells or slow swells, timpani as
// the band fills out, and taiko drums driving the last stretch, all in a five-note scale. So each tune is different but
// the feel is the same.
//
// To keep it from turning to mush as layers pile up, each part has its own
// register (timpani and bass low, piano chords in the middle, the piano tune
// above them, plucks and bells on top), the plucks answer the piano tune in its
// rests instead of playing over it, and the long sounds and the plucked ones
// take turns: when one is busy the other holds still. Which layers play when is
// in music-layers.ts. Pure, so the same seed always makes the same tune and it
// can be tested without a browser.

export const RATE = 22050

/**
 * Each loop's length in beats. The piano tune and the bells run longer than
 * the chords, and the finale longer still, so they come round less often.
 */
export const LOOP_BEATS = {
  pad: 8,
  pulse: 8,
  bells: 16,
  bass: 8,
  beat: 8,
  drums: 8,
  keys: 8,
  arp: 16,
  lead: 16,
  finale: 32,
} as const
export type LoopName = keyof typeof LOOP_BEATS

// five-note scales, as semitones above the root
const SCALES = {
  yo: [0, 2, 5, 7, 9],
  in: [0, 1, 5, 7, 8],
  hirajoshi: [0, 2, 3, 7, 8],
  'minor pentatonic': [0, 3, 5, 7, 10],
  'major pentatonic': [0, 2, 4, 7, 9],
} as const
type ScaleName = keyof typeof SCALES
const NOTE_NAMES = [
  'C',
  'C♯',
  'D',
  'E♭',
  'E',
  'F',
  'F♯',
  'G',
  'A♭',
  'A',
  'B♭',
  'B',
]

type Wave = 'sine' | 'bell' | 'organ' | 'flute' | 'choir'

/** The plucked strings: how long a note rings in seconds, and how bright the pluck is (0 to 1). */
const STRINGS = {
  koto: {ring: 1.1, bright: 0.55},
  shamisen: {ring: 0.45, bright: 0.85},
} as const
type Strings = keyof typeof STRINGS

/**
 * The pianos: how fast the overtones fall away (higher is softer), how long a
 * low note rings in seconds, and how far apart the two strings are tuned.
 */
const PIANOS = {
  felt: {soft: 2.2, ring: 2.6, detune: 0.0006},
  grand: {soft: 1.5, ring: 3.4, detune: 0.0004},
  upright: {soft: 1.8, ring: 2.2, detune: 0.0011},
} as const
type Piano = keyof typeof PIANOS

export type Mood = {
  /** e.g. "E♭ yo, 76 BPM, felt piano, swung" */
  name: string
  bpm: number
  /** MIDI note of the root, around middle C */
  root: number
  scale: ScaleName
  /** the chords across the 8-beat loop, two or four, as scale degrees */
  chords: number[]
  /** how late the off-beats fall, in beats: 0 is straight */
  swing: number
  /** which synth holds the long chord underneath */
  voices: {pad: Wave}
  /** which strings pluck the pulse, and which answer the tune */
  strings: {pulse: Strings; arp: Strings}
  /** high bells: struck chimes, or long swells that fade in and out */
  bells: 'chimes' | 'swells'
  /** which piano plays the chords and the tune */
  piano: Piano
  /** seconds a piano note rings on after it is let go, as if pedalled */
  pedal: number
  /** the most a piano note lands behind the beat, in seconds */
  loose: number
  /** the beats in each bar where the piano plays its chord, rolled upwards */
  pianoHits: number[]
  pulse: number[]
  bassHits: number[]
  /** where the timpani falls in each bar */
  timpani: number[]
  /** the big taiko's beats within one bar */
  taiko: number[]
  /** the small, high drum's beats within one bar; louder on the beat */
  shime: number[]
  /** the shaker's beats within one bar */
  shaker: number[]
  arp: number[]
  /** plucks a beat when answering the tune: 2 or 3 */
  arpRate: number
  /** seeds the bells' positions */
  bellSeed: number
  /** [beat, length in beats, scale degree] */
  melody: [number, number, number][]
  finale: [number, number, number][]
}

/** A small seeded random number generator (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pick<T>(r: () => number, from: readonly T[]): T {
  const v = from[Math.floor(r() * from.length)]
  if (v === undefined) throw new Error('pick from an empty list')
  return v
}

/** The chord under beat `at`, as a scale degree. The chords fill 8 beats. */
export function chordAt(chords: readonly number[], at: number): number {
  const n = chords.length
  return chords[Math.floor(at / (8 / n)) % n] ?? 0
}

/** A melody that walks the scale, mostly in steps, landing on a chord tone. */
function walk(
  r: () => number,
  beats: number,
  low: number,
  chords: readonly number[],
): [number, number, number][] {
  const lens = [0.5, 0.5, 1, 1, 1, 1.5, 2]
  const out: [number, number, number][] = []
  const span = 8 / chords.length
  let deg = low + 2 + Math.floor(r() * 3)
  let at = 0
  while (at < beats) {
    const len = Math.min(pick(r, lens), beats - at)
    const seg = Math.floor(at / span)
    // the last note under each chord lands on that chord's root
    const lastOfChord = at + len >= (seg + 1) * span
    const d = lastOfChord ? chordAt(chords, at) + low + 5 : deg
    if (r() > 0.15) out.push([at, len, d])
    deg += pick(r, [-2, -1, -1, 1, 1, 2])
    deg = Math.max(low, Math.min(low + 7, deg))
    at += len
  }
  return out
}

export function moodFor(seed: number): Mood {
  const r = rng(seed)
  const scale = pick(r, Object.keys(SCALES) as ScaleName[])
  const root = 60 + Math.floor(r() * 7) - 2 // A♯3 to E4
  // from an unhurried 64 to a walking 100, so the piano always has room
  const bpm = 64 + 4 * Math.floor(r() * 10)
  // half the tunes change chord every bar, half every two beats
  const chords = pick(r, [
    [0, 3],
    [0, 4],
    [3, 0],
    [0, 2],
    [4, 3],
    [2, 0],
    [0, 3, 4, 0],
    [0, 2, 3, 4],
    [0, 0, 3, 2],
    [3, 4, 0, 0],
    [0, 4, 3, 2],
    [2, 3, 0, 4],
  ])
  const swing = pick(r, [0, 0, 0.08, 0.16])
  const voices = {pad: pick(r, ['organ', 'choir', 'choir', 'flute'] as const)}
  const piano = pick(r, ['felt', 'felt', 'grand', 'upright'] as const)
  const strings = {
    pulse: pick(r, ['koto', 'koto', 'shamisen'] as const),
    arp: pick(r, ['koto', 'shamisen', 'shamisen'] as const),
  }
  const bells = pick(r, ['chimes', 'swells'] as const)
  const tonic = NOTE_NAMES[((root % 12) + 12) % 12] ?? 'C'
  return {
    name: `${tonic} ${scale}, ${bpm} BPM, ${piano} piano, ${strings.arp}, ${bells}${swing ? ', swung' : ''}`,
    bpm,
    root,
    scale,
    chords,
    swing,
    voices,
    strings,
    bells,
    piano,
    pedal: pick(r, [0.6, 1.2, 2]),
    loose: pick(r, [0.005, 0.01, 0.015]),
    pianoHits: pick(r, [[0], [0, 2], [0, 1.5, 3], [0, 2.5], [0, 3]]),
    pulse: pick(r, [
      [0, 2, 1, 2],
      [0, 1, 2, 4],
      [0, 2, 4, 2],
      [4, 2, 1, 0],
    ]),
    // the bass leaves room for the timpani: few notes, held
    bassHits: pick(r, [[0], [0, 2.5], [0, 3], [0, 2]]),
    timpani: pick(r, [[0], [0, 2], [0, 3.5], [0, 2.5, 3]]),
    taiko: pick(r, [
      [0, 2.5],
      [0, 1.5, 3],
      [0, 0.75, 2, 3],
      [0, 2, 3.5],
    ]),
    shime: pick(r, [
      [0.5, 1.5, 2.5, 3.5],
      [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5],
      [1, 1.5, 3, 3.5],
      [0.5, 1, 1.75, 2.5, 3, 3.75],
    ]),
    shaker: pick(r, [
      [0.5, 1.5, 2.5, 3.5],
      [0.25, 0.75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75],
      [0.5, 1, 1.5, 2.5, 3, 3.5],
      [1, 3],
    ]),
    arp: pick(r, [
      [0, 1, 2, 3, 4, 5, 6, 7],
      [7, 6, 5, 4, 3, 2, 1, 0],
      [0, 2, 4, 6, 7, 5, 3, 1],
      [0, 4, 2, 5, 3, 6, 4, 7],
      [0, 2, 1, 3, 2, 4, 3, 5],
    ]),
    arpRate: pick(r, [2, 2, 3]),
    bellSeed: Math.floor(r() * 2 ** 31),
    melody: walk(r, LOOP_BEATS.lead, 5, chords),
    finale: walk(r, LOOP_BEATS.finale, 7, chords),
  }
}

/** Key and scale: two tunes with the same one sound alike. */
export function moodKey(m: Mood): string {
  return `${m.root} ${m.scale}`
}

/**
 * A mood for the next play that is not in the same key and scale as the last
 * one (`last` is that play's moodKey), so two plays in a row never sound alike.
 */
export function freshMood(random: () => number, last?: string): Mood {
  let m = moodFor(Math.floor(random() * 2 ** 31))
  for (let i = 0; i < 20 && moodKey(m) === last; i++)
    m = moodFor(Math.floor(random() * 2 ** 31))
  return m
}

/** The mood's scale, as semitones above its root. */
export function scaleSteps(m: Mood): readonly number[] {
  return SCALES[m.scale]
}

/** Draws the loop `name` for this mood: mono samples at RATE. */
export function renderLoop(name: LoopName, m: Mood): Float32Array<ArrayBuffer> {
  const beat = 60 / m.bpm
  const len = Math.round(LOOP_BEATS[name] * beat * RATE)
  const buf = new Float32Array(len)
  const scale = SCALES[m.scale]
  // scale degree to frequency: degree 0 is the root, 5 is an octave up
  const hz = (deg: number): number => {
    const oct = Math.floor(deg / 5)
    const step = scale[((deg % 5) + 5) % 5] ?? 0
    return 440 * 2 ** ((m.root + 12 * oct + step - 69) / 12)
  }
  const chord = (at: number): number => chordAt(m.chords, at)
  // off-beats fall late by the swing; a 16th between them by half as much
  const late = (at: number): number => {
    const f = at % 1
    if (Math.abs(f - 0.5) < 1e-6) return at + m.swing
    if (Math.abs(f - 0.25) < 1e-6 || Math.abs(f - 0.75) < 1e-6)
      return at + m.swing / 2
    return at
  }

  const note = (
    at: number,
    beats: number,
    freq: number,
    vol: number,
    wave: Wave,
    {attack = 0.005, decay = 0}: {attack?: number; decay?: number} = {},
  ): void => {
    const start = Math.round(late(at) * beat * RATE)
    const n = Math.round(beats * beat * RATE)
    for (let i = 0; i < n; i++) {
      const t = i / RATE
      const env =
        Math.min(1, t / attack) *
        (decay ? Math.exp(-t / decay) : Math.min(1, (n - i) / (0.08 * RATE)))
      const ph = (t * freq) % 1
      let v: number
      if (wave === 'sine') v = Math.sin(2 * Math.PI * ph)
      else if (wave === 'bell')
        v =
          Math.sin(2 * Math.PI * ph) +
          0.4 * Math.sin(2 * Math.PI * t * freq * 2.76) * Math.exp(-t * 6)
      else if (wave === 'flute') {
        // breathy: a slow vibrato that comes in as the note is held
        const vib = 0.004 * Math.min(1, t / 0.3) * Math.sin(2 * Math.PI * 5 * t)
        const p = (ph + (vib * freq) / (2 * Math.PI * 5)) % 1
        v = Math.sin(2 * Math.PI * p) + 0.12 * Math.sin(4 * Math.PI * p)
      } else if (wave === 'choir')
        // two voices a hair apart, so the chord shimmers
        v =
          0.6 * Math.sin(2 * Math.PI * ph) +
          0.6 * Math.sin(2 * Math.PI * ((t * freq * 1.004) % 1))
      else v = Math.sin(2 * Math.PI * ph) + 0.3 * Math.sin(4 * Math.PI * ph)
      // a tail that runs past the end rings into the loop's start
      const j = (start + i) % len
      buf[j] = (buf[j] ?? 0) + v * env * vol
    }
  }
  // a drum skin: a handful of modes, not whole-number multiples, that die
  // away at different speeds, and the soft knock of a felt mallet
  const timpani = (at: number, freq: number, vol: number): void => {
    const start = Math.round(late(at) * beat * RATE)
    const modes = [
      [1, 1, 1.1],
      [1.5, 0.5, 0.7],
      [1.98, 0.3, 0.5],
      [2.44, 0.15, 0.35],
    ] as const
    for (let i = 0; i < 1.6 * RATE; i++) {
      const t = i / RATE
      let v = 0.5 * Math.exp(-t * 60) * Math.sin(2 * Math.PI * 60 * t)
      for (const [ratio, amp, tau] of modes)
        v += amp * Math.exp(-t / tau) * Math.sin(2 * Math.PI * freq * ratio * t)
      const j = (start + i) % len
      buf[j] = (buf[j] ?? 0) + v * Math.min(1, t / 0.004) * vol
    }
  }
  // a taiko: a big, struck skin. The stick's slap and the boom's impact land
  // together on the beat, with an extra thump in the first moments, and the
  // boom rings on long after. A
  // drumhead rings at a handful of modes that are not whole-number multiples,
  // the low ones longest, and its pitch sags a little just after the strike.
  // Small makes the shime, the high, tight drum that ticks over it. A little
  // drive keeps the boom audible on phone speakers.
  // every hit of a drum sounds alike, so each is drawn once and copied
  const hits = new Map<boolean, Float32Array>()
  const drawHit = (small: boolean): Float32Array => {
    // the boom's pitch, how long it rings, how loud the slap is, and how
    // much harder the skin hits in its first few hundredths of a second
    const [freq, ring, slap, punch] = small
      ? [640, 0.05, 1.2, 0]
      : [78, 1, 0.9, 1]
    const modes = [
      [1, 1, 1],
      [1.59, 0.55, 0.45],
      [2.14, 0.35, 0.3],
      [2.3, 0.25, 0.25],
      [2.65, 0.15, 0.18],
    ] as const
    const out = new Float32Array(Math.round(Math.min(ring * 5, 3.5) * RATE))
    const r = rng(small ? 7 : 3)
    const phase = modes.map(() => 0)
    let last = 0
    for (let i = 0; i < out.length; i++) {
      const t = i / RATE
      const sag = 1 + 0.08 * Math.exp(-t * 30)
      let v = 0
      // the boom: full on the strike, hitting hardest in its first moments
      const rise = 1 + punch * Math.exp(-t * 25)
      modes.forEach(([ratio, amp, tau], k) => {
        phase[k] = (phase[k] ?? 0) + (freq * ratio * sag) / RATE
        v +=
          rise *
          amp *
          Math.exp(-t / (ring * tau)) *
          Math.sin(2 * Math.PI * (phase[k] ?? 0))
      })
      // the stick: a bright crack of noise on the beat
      const noise = r() * 2 - 1
      v += slap * (noise - last) * Math.exp(-t * (small ? 300 : 110))
      last = noise
      out[i] = (Math.tanh(1.6 * v) / 1.2) * Math.min(1, t / 0.001)
    }
    return out
  }
  const taiko = (at: number, vol: number, small = false): void => {
    const start = Math.round(late(at) * beat * RATE)
    const hit = hits.get(small) ?? drawHit(small)
    hits.set(small, hit)
    for (let i = 0; i < hit.length; i++) {
      const j = (start + i) % len
      buf[j] = (buf[j] ?? 0) + (hit[i] ?? 0) * vol
    }
  }

  // a plucked string, by Karplus-Strong: a burst of noise that circles a delay
  // line one period long, softening a little each time round
  const pluck = (
    at: number,
    freq: number,
    vol: number,
    kind: Strings,
  ): void => {
    const {ring, bright} = STRINGS[kind]
    const start = ((Math.round(late(at) * beat * RATE) % len) + len) % len
    const period = RATE / freq - 0.5
    const n = Math.min(len, Math.round(ring * 4 * RATE))
    const out = new Float32Array(n)
    const loss = Math.exp(-1 / (ring * freq))
    const r = rng(Math.round(freq * 1000 + at * 7))
    // the pluck: noise, softened for a gentler string, with no offset
    const burst = Math.ceil(period)
    let lp = 0
    let sum = 0
    for (let i = 0; i < burst; i++) {
      lp += bright * (r() * 2 - 1 - lp)
      out[i] = lp
      sum += lp
    }
    for (let i = 0; i < burst; i++) out[i] = (out[i] ?? 0) - sum / burst
    let x1 = 0
    let y = 0
    for (let i = 0; i < n; i++) {
      if (i >= burst) {
        const d = i - period
        const k = Math.floor(d)
        const f = d - k
        const a = (out[k] ?? 0) * (1 - f) + (out[k + 1] ?? 0) * f
        const b = (out[k - 1] ?? 0) * (1 - f) + (out[k] ?? 0) * f
        out[i] = loss * 0.5 * (a + b)
      }
      // a DC blocker, so the string never pushes the speaker one way
      const x = out[i] ?? 0
      y = x - x1 + 0.995 * y
      x1 = x
      const j = (start + i) % len
      buf[j] = (buf[j] ?? 0) + y * vol
    }
  }
  const shaker = (at: number, vol: number, seed: number): void => {
    const start = Math.round(late(at) * beat * RATE)
    const r = rng(seed)
    let lp = 0
    for (let i = 0; i < 0.06 * RATE; i++) {
      const noise = r() * 2 - 1
      lp += 0.5 * (noise - lp)
      const j = (start + i) % len
      buf[j] =
        (buf[j] ?? 0) + (noise - lp) * Math.exp(-i / (0.015 * RATE)) * vol
    }
  }
  // a soft piano: overtones that fade faster than the note, two strings a hair
  // apart, played a little loosely and left to ring as if pedalled
  const feel = rng(m.bellSeed + 7919 * Object.keys(LOOP_BEATS).indexOf(name))
  // `roll` is seconds after the beat, for the notes of a rolled chord: added
  // after the swing, so a rolled chord on a swung off-beat stays together.
  // A loose note only ever lands a touch behind the beat, never ahead of the
  // drums and plucks.
  const piano = (
    at: number,
    beats: number,
    freq: number,
    vol: number,
    roll = 0,
  ): void => {
    const {soft, ring, detune} = PIANOS[m.piano]
    const off = late(at) * beat + roll + feel() * m.loose
    const start = ((Math.round(off * RATE) % len) + len) % len
    const v = vol * (0.8 + 0.4 * feel())
    const hold = Math.round((beats * beat + m.pedal) * RATE)
    const n = Math.min(len, hold + Math.round(0.3 * RATE))
    // high notes die away sooner, as on a real piano
    const tau = ring * Math.min(1.5, Math.sqrt(262 / freq)) * RATE
    for (let k = 1; k <= 6; k++) {
      const fk = freq * k * Math.sqrt(1 + 0.0004 * k * k)
      if (fk * (1 + detune) > RATE * 0.45) break
      const fall = Math.exp(-(1 + 0.8 * (k - 1)) / tau)
      for (const [f, share] of [
        [fk, 0.6],
        [fk * (1 + detune), 0.4],
      ] as const) {
        // a rotating phasor: much cheaper than calling sin for every sample
        const cw = Math.cos((2 * Math.PI * f) / RATE)
        const sw = Math.sin((2 * Math.PI * f) / RATE)
        let c = 1
        let s = 0
        let e = v * share * k ** -soft
        for (let i = 0; i < n; i++) {
          const ns = s * cw + c * sw
          c = c * cw - s * sw
          s = ns
          const env =
            (i < 60 ? i / 60 : 1) *
            (i > hold ? Math.exp(-(i - hold) / (0.1 * RATE)) : 1)
          const j = (start + i) % len
          buf[j] = (buf[j] ?? 0) + s * e * env
          e *= fall
        }
      }
    }
  }

  switch (name) {
    case 'pad': {
      // a synth chord held softly under the piano
      const span = 8 / m.chords.length
      for (let at = 0; at < 8; at += span)
        for (const d of [0, 2, 4])
          note(at, span, hz(chord(at) + d), 0.045, m.voices.pad, {
            attack: span > 2 ? 0.4 : 0.2,
          })
      break
    }
    case 'pulse':
      for (let i = 0; i < 16; i++) {
        const at = i / 2
        const d = m.pulse[i % 4] ?? 0
        // the fourth of every four rests, so the ostinato breathes
        if (i % 4 !== 3) pluck(at, hz(chord(at) + d + 5), 0.4, m.strings.pulse)
      }
      break
    case 'bells': {
      const r = rng(m.bellSeed)
      if (m.bells === 'swells') {
        // a few long, airy notes that fade in and out, one per chord at most
        for (let at = 0; at < 16; at += 4)
          if (r() < 0.75)
            note(
              at + 1,
              3,
              hz(chord(at) + 10 + Math.floor(r() * 3) * 2),
              0.04,
              'choir',
              {
                attack: 0.9,
              },
            )
        break
      }
      for (let k = 0; k < 8; k++) {
        const at = Math.floor(r() * 32) / 2
        note(at, 2, hz(chord(at) + 10 + Math.floor(r() * 5)), 0.06, 'bell', {
          decay: 0.5,
        })
      }
      break
    }
    case 'bass':
      for (const bar of [0, 4])
        for (const hit of m.bassHits)
          note(bar + hit, 1, hz(chord(bar + hit) - 5), 0.18, 'organ', {
            decay: 0.35,
          })
      break
    case 'beat':
      // timpani on the chord's root, kept light so it carries the piano
      for (const bar of [0, 4])
        for (const k of m.timpani)
          timpani(bar + k, hz(chord(bar + k) - 5) / 2, k ? 0.07 : 0.12)
      for (const bar of [0, 4])
        m.shaker.forEach((at, i) => {
          shaker(bar + at, at % 1 ? 0.05 : 0.035, 1234 + bar + i)
        })
      break
    case 'drums':
      // taiko for the last stretch: the big drum on the tune's pattern, the
      // small one ticking over it, and a run into the top of each time round
      for (const bar of [0, 4]) {
        for (const k of m.taiko) taiko(bar + k, k ? 0.3 : 0.4)
        for (const k of m.shime) taiko(bar + k, k % 1 ? 0.06 : 0.1, true)
      }
      for (const at of [7, 7.5, 7.75]) taiko(at, 0.18 + 0.16 * (at - 7))
      break
    case 'keys':
      // the piano's chords: a low note, then the chord rolled up from it
      for (const bar of [0, 4])
        m.pianoHits.forEach((hit, h) => {
          const at = bar + hit
          const next = m.pianoHits[h + 1] ?? 4
          piano(at, next - hit, hz(chord(at) - 5), 0.08)
          ;[0, 2, 4, 5].forEach((d, k) => {
            piano(at, next - hit, hz(chord(at) + d), 0.045, 0.03 * (k + 1))
          })
        })
      break
    case 'arp': {
      // plucks that answer the piano tune: they play only while it rests or
      // holds a long note, so the two never talk over each other
      const r = rng(m.bellSeed + 1)
      const busy = (at: number): boolean =>
        m.melody.some(([s, l]) => at >= s - 0.01 && at < s + Math.min(l, 1))
      for (let i = 0; i < LOOP_BEATS.arp * m.arpRate; i++) {
        const at = i / m.arpRate
        if (busy(at) || r() < 0.2) continue
        const d = m.arp[i % 8] ?? 0
        pluck(at, hz(chord(at) + d + 5), 0.5, m.strings.arp)
      }
      break
    }
    case 'lead':
      for (const [at, beats, d] of m.melody) piano(at, beats, hz(d), 0.13)
      break
    case 'finale':
      // a brighter piano tune over the full band, long, for the results
      for (const [at, beats, d] of m.finale) piano(at, beats, hz(d), 0.12)
      for (let at = 0; at < LOOP_BEATS.finale; at += 4)
        note(at, 4, hz(chord(at) + 14), 0.03, 'sine', {attack: 0.2})
      // a timpani roll that swells into the top of each time round
      for (let at = 28; at < 32; at += 0.25)
        timpani(at, hz(chord(0) - 5) / 2, 0.01 + 0.015 * (at - 28))
      break
  }
  // headroom, so every layer at once stays below clipping
  for (let i = 0; i < len; i++) buf[i] = (buf[i] ?? 0) * 0.6
  return buf
}
