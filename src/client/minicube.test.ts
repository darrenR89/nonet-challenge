import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  applyTurn,
  ease,
  makeStickers,
  nextTurn,
  type Sticker,
  type Turn,
} from './minicube.ts'

const key = (s: Sticker): string => `${s.at}|${s.n}|${s.mark}`
const sorted = (ss: Sticker[]): string[] => ss.map(key).sort()

test('the cube has 54 squares, nine on each face, a few yellow', () => {
  const ss = makeStickers()
  assert.equal(ss.length, 54)
  assert.equal(new Set(ss.map(s => `${s.at}|${s.n}`)).size, 54)
  for (const s of ss) {
    // each square sits on the outside of its little cube, facing out
    const i = s.n.findIndex(x => x !== 0)
    assert.equal(s.at[i], s.n[i])
  }
  const gold = ss.filter(s => s.mark === 1).length
  assert.ok(gold >= 3 && gold <= 8, `${gold} yellow`)
})

test('a quarter turn moves only its layer, and four bring it back', () => {
  const start = makeStickers()
  for (const axis of [0, 1, 2] as const)
    for (const layer of [-1, 0, 1] as const) {
      const ss = makeStickers()
      const t: Turn = {axis, layer, dir: 1}
      applyTurn(ss, t)
      assert.notDeepEqual(sorted(ss), sorted(start))
      // the squares off the layer haven't moved
      start.forEach((s, i) => {
        if (s.at[axis] !== layer) assert.equal(key(ss[i] as Sticker), key(s))
      })
      // still a whole cube: every place filled once
      assert.equal(new Set(ss.map(s => `${s.at}|${s.n}`)).size, 54)
      for (let k = 0; k < 3; k++) applyTurn(ss, t)
      assert.deepEqual(sorted(ss), sorted(start))
    }
})

test('a turn and its opposite cancel out', () => {
  const ss = makeStickers()
  applyTurn(ss, {axis: 2, layer: -1, dir: 1})
  applyTurn(ss, {axis: 2, layer: -1, dir: -1})
  assert.deepEqual(sorted(ss), sorted(makeStickers()))
})

test('the next turn never just undoes the last one', () => {
  let r = 0
  const seq = [0, 0, 0.9, 0.5, 0.5, 0.1]
  const rand = (): number => seq[r++ % seq.length] ?? 0
  const last: Turn = {axis: 0, layer: -1, dir: 1}
  // the first draw would be axis 0, layer -1, dir -1: undoing it; the next is taken instead
  assert.deepEqual(nextTurn(rand, last), {axis: 1, layer: 0, dir: 1})
})

test('a turn eases in and out, from still to done', () => {
  assert.equal(ease(0), 0)
  assert.equal(ease(1), 1)
  assert.equal(ease(0.5), 0.5)
  assert.ok(ease(0.1) < 0.1 && ease(0.9) > 0.9)
})
