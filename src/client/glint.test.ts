import assert from 'node:assert/strict'
import {test} from 'node:test'
import {cellGlow, cellHash, frontAt, GLINT_GAP, nextGap} from './glint.ts'

test('the glint comes round every 45 to 60 seconds', () => {
  assert.equal(nextGap(0), 45_000)
  assert.equal(nextGap(0.5), 52_500)
  assert.ok(nextGap(0.999_999) <= GLINT_GAP.max)
  for (let i = 0; i < 200; i++) {
    const gap = nextGap(Math.random())
    assert.ok(gap >= GLINT_GAP.min && gap <= GLINT_GAP.max, `${gap}`)
  }
})

test('a cell lights only as the band passes it', () => {
  assert.equal(cellGlow(0.5, 0.5), 1)
  assert.equal(cellGlow(0.5, 0.1), 0)
  assert.equal(cellGlow(0.5, 0.9), 0)
  assert.ok(cellGlow(0.5, 0.47) > 0 && cellGlow(0.5, 0.47) < 1)
  assert.ok(cellGlow(0.5, 0.6) > 0 && cellGlow(0.5, 0.6) < 1)
})

test('the band starts off the card and ends past it, so every cell goes dark again', () => {
  for (const at of [0, 0.25, 0.5, 1]) {
    assert.equal(cellGlow(at, frontAt(0)), 0)
    assert.equal(cellGlow(at, frontAt(1)), 0)
  }
  for (let t = 0.1; t <= 1; t += 0.1)
    assert.ok(frontAt(t) >= frontAt(t - 0.1), 'the front only moves forward')
})

test('each cell gets the same steady random number every time', () => {
  assert.equal(cellHash(3, 7), cellHash(3, 7))
  assert.notEqual(cellHash(3, 7), cellHash(7, 3))
  assert.notEqual(cellHash(3, 7), cellHash(3, 7, 1))
  let lit = 0
  for (let i = 0; i < 40; i++)
    for (let j = 0; j < 40; j++) {
      const h = cellHash(i, j)
      assert.ok(h >= 0 && h < 1)
      if (h < 0.3) lit++
    }
  // about three in ten cells light up
  assert.ok(lit > 1600 * 0.22 && lit < 1600 * 0.38, `${lit}`)
})
