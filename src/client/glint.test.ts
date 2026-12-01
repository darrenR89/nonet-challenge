import assert from 'node:assert/strict'
import {test} from 'node:test'
import {GLINT_GAP, nextGap} from './glint.ts'

test('the glint comes round every 45 to 60 seconds', () => {
  assert.equal(nextGap(0), 45_000)
  assert.equal(nextGap(0.5), 52_500)
  assert.ok(nextGap(0.999_999) <= GLINT_GAP.max)
  for (let i = 0; i < 200; i++) {
    const gap = nextGap(Math.random())
    assert.ok(gap >= GLINT_GAP.min && gap <= GLINT_GAP.max, `${gap}`)
  }
})
