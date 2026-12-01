import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  chordAt,
  freshMood,
  LOOP_BEATS,
  type LoopName,
  moodFor,
  moodKey,
  RATE,
  renderLoop,
} from './music-gen.ts'
import {layersFor} from './music-layers.ts'

const names = Object.keys(LOOP_BEATS) as LoopName[]

test('the same seed always makes the same tune', () => {
  assert.deepEqual(moodFor(42), moodFor(42))
  assert.deepEqual(
    renderLoop('lead', moodFor(42)),
    renderLoop('lead', moodFor(42)),
  )
})

test('different seeds give different moods', () => {
  const moods = new Set(Array.from({length: 20}, (_, i) => moodFor(i).name))
  assert.ok(moods.size >= 10, `only ${moods.size} moods from 20 seeds`)
})

test('every loop is exactly its beats long, so the layers stay in time', () => {
  for (const seed of [1, 7, 99, 5, 12, 31, 64, 250]) {
    const m = moodFor(seed)
    for (const name of names) {
      const want = Math.round(((LOOP_BEATS[name] * 60) / m.bpm) * RATE)
      assert.equal(renderLoop(name, m).length, want, `${name} at ${m.bpm} BPM`)
    }
  }
})

test('every mix the game plays stays below clipping', () => {
  // each set of layers that can play at once, from the start to the finale
  const mixes = new Set(
    [
      ...[0, 0.5, 1].map(p => ({stage: 1, progress: p})),
      ...[0, 0.3, 0.6, 0.8, 0.9].map(p => ({stage: 2, progress: p})),
      {stage: 3, progress: 1},
    ].map(s => layersFor(s).join()),
  )
  for (let seed = 0; seed < 40; seed++) {
    const m = moodFor(seed)
    const loops = new Map(names.map(n => [n, renderLoop(n, m)]))
    // the longest loop is 32 beats: tile the shorter ones under it
    const len = loops.get('finale')?.length ?? 0
    for (const mix of mixes) {
      const sum = new Float32Array(len)
      for (const name of mix.split(',') as LoopName[]) {
        const loop = loops.get(name) ?? new Float32Array(1)
        for (let i = 0; i < len; i++)
          sum[i] = (sum[i] ?? 0) + (loop[i % loop.length] ?? 0)
      }
      const peak = sum.reduce((p, v) => Math.max(p, Math.abs(v)), 0)
      assert.ok(peak < 1, `peak ${peak} for ${m.name} playing ${mix}`)
    }
  }
})

test('tunes differ in more than key: chords, swing, pianos and patterns', () => {
  const moods = Array.from({length: 60}, (_, i) => moodFor(i))
  const kinds = (f: (m: (typeof moods)[number]) => unknown): number =>
    new Set(moods.map(m => JSON.stringify(f(m)))).size
  assert.ok(kinds(m => m.chords.length) === 2, 'two and four chord loops')
  assert.ok(kinds(m => m.swing) >= 3, 'straight and swung')
  const bpms = moods.map(m => m.bpm)
  assert.ok(Math.min(...bpms) <= 68 && Math.max(...bpms) >= 96, 'tempos')
  assert.ok(kinds(m => m.voices.pad) >= 3, 'pad sounds')
  assert.ok(kinds(m => m.piano) === 3, 'pianos')
  assert.ok(kinds(m => m.pianoHits) >= 4, 'piano rhythms')
  assert.ok(kinds(m => m.pedal) === 3, 'pedal lengths')
  assert.ok(kinds(m => m.arpRate) === 2, 'pluck speeds')
  assert.ok(kinds(m => m.strings) >= 3, 'koto and shamisen')
  assert.ok(kinds(m => m.bells) === 2, 'chimes and swells')
  assert.ok(kinds(m => m.timpani) >= 3, 'timpani patterns')
  assert.ok(kinds(m => m.taiko) >= 3, 'taiko patterns')
  assert.ok(kinds(m => m.shaker) >= 3, 'shaker patterns')
})

test('the piano is played loosely but the same way every time', () => {
  const m = moodFor(3)
  const a = renderLoop('keys', m)
  assert.deepEqual(a, renderLoop('keys', m))
  assert.ok(
    a.some(v => Math.abs(v) > 0.01),
    'the piano is heard',
  )
  assert.ok(a.every(Number.isFinite))
})

test('the plucks answer the piano tune instead of playing over it', () => {
  for (const seed of [2, 8, 21]) {
    const m = moodFor(seed)
    const beat = 60 / m.bpm
    const arp = renderLoop('arp', m)
    for (const [at] of m.melody) {
      // the moment a tune note is struck, the plucks are quiet or fading
      const i = Math.round((at + 0.1) * beat * RATE)
      const near = arp.slice(i, i + Math.round(0.05 * RATE))
      const peak = near.reduce((p, v) => Math.max(p, Math.abs(v)), 0)
      assert.ok(peak < 0.06, `pluck of ${peak} under a tune note in ${m.name}`)
    }
  }
})

test('a rolled piano chord stays together on a swung off-beat', () => {
  // find a swung tune whose piano plays on an off-beat
  let seed = 0
  let m = moodFor(seed)
  while (!(m.swing > 0.1 && m.pianoHits.includes(1.5))) m = moodFor(++seed)
  const beat = 60 / m.bpm
  const keys = renderLoop('keys', m)
  // the first sound after the hit's swung time, measured in samples
  const onset = (from: number): number => {
    for (let i = from; i < keys.length; i++)
      if (Math.abs(keys[i] ?? 0) > 0.002) return i
    return -1
  }
  const swung = Math.round((1.5 + m.swing) * beat * RATE)
  const early = Math.round((1.5 * beat + 0.005) * RATE)
  // nothing from this chord sounds before the swung beat
  const quiet = keys.slice(early, swung - 50)
  const before = quiet.reduce((p, v) => Math.max(p, Math.abs(v)), 0)
  const ringing = keys
    .slice(early - 2000, early)
    .reduce((p, v) => Math.max(p, Math.abs(v)), 0)
  assert.ok(before <= ringing + 0.01, 'no chord notes before the beat')
  assert.ok(onset(swung - 50) - swung < 0.03 * RATE, 'the chord starts on it')
})

test('the taiko only falls on whole and half beats', () => {
  for (let seed = 0; seed < 60; seed++)
    for (const at of moodFor(seed).taiko) assert.equal(at % 0.5, 0)
})

test('the chords share out the 8 beats evenly and repeat after them', () => {
  assert.deepEqual(
    [0, 3.9, 4, 7.9, 8].map(at => chordAt([0, 3], at)),
    [0, 0, 3, 3, 0],
  )
  assert.deepEqual(
    [0, 2, 4, 6, 9].map(at => chordAt([0, 2, 3, 4], at)),
    [0, 2, 3, 4, 0],
  )
})

test('melodies stay inside their loop', () => {
  for (let seed = 0; seed < 30; seed++) {
    const m = moodFor(seed)
    for (const [tune, beats] of [
      [m.melody, LOOP_BEATS.lead],
      [m.finale, LOOP_BEATS.finale],
    ] as const)
      for (const [at, len] of tune) assert.ok(at >= 0 && at + len <= beats)
  }
})

test('the next play never repeats the last key and scale', () => {
  let r = 0
  const random = (): number => {
    r = (r + 0.137) % 1
    return r
  }
  let last: string | undefined
  for (let i = 0; i < 50; i++) {
    const m = freshMood(random, last)
    assert.notEqual(moodKey(m), last)
    last = moodKey(m)
  }
  // a generator stuck on one value still returns a tune
  assert.ok(freshMood(() => 0.5, moodKey(moodFor(2 ** 30))))
})
