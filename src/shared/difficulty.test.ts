import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  clueBand,
  DEFAULT_DIFFICULTY,
  helpsAt,
  playedLevel,
  readDifficulty,
} from './difficulty.ts'

test('the defaults: no Hard days, 22, 18 and 15 starting numbers, 3, 4 and 5 helps', () => {
  assert.deepEqual(readDifficulty({}), DEFAULT_DIFFICULTY)
  assert.equal(DEFAULT_DIFFICULTY.hardDays, false)
  assert.deepEqual(
    [0, 1, 2].map(l => helpsAt(l)),
    [3, 4, 5],
  )
  assert.deepEqual(clueBand(0, DEFAULT_DIFFICULTY), {lo: 22, hi: 24})
  assert.deepEqual(clueBand(1, DEFAULT_DIFFICULTY), {lo: 18, hi: 21})
  assert.deepEqual(clueBand(2, DEFAULT_DIFFICULTY), {lo: 15, hi: 17})
})

test('Hard days play as Medium while they are off', () => {
  const off = readDifficulty({hardDays: false})
  const on = readDifficulty({hardDays: true})
  assert.deepEqual(
    [0, 1, 2].map(l => playedLevel(l, off)),
    [0, 1, 1],
  )
  assert.deepEqual(
    [0, 1, 2].map(l => playedLevel(l, on)),
    [0, 1, 2],
  )
})

test('settings out of range or blank fall back or are kept in range', () => {
  const d = readDifficulty({
    hardDays: 'yes',
    clues: [5, 99, undefined],
    helps: [-1, 4.6, 'x'],
  })
  assert.equal(d.hardDays, false)
  assert.deepEqual(d.clues, [13, 40, 15])
  assert.deepEqual(d.helps, [0, 5, 5])
  assert.deepEqual(clueBand(1, d), {lo: 40, hi: 40})
})
