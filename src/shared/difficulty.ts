// How hard each day's cube is, as the subreddit's moderators set it in the app settings: whether Hard
// days are played, how many numbers each level starts with, and how many helps each level gets.
// The server reads the settings when it makes a day's cube and stores the result with the cube,
// so a change takes effect from the next cube made and never changes one already made.

/** One value per level: Easy, Medium, Hard. */
export type PerLevel = readonly [number, number, number]

export type Difficulty = {
  /** False: the week's Hard days are played as Medium. */
  hardDays: boolean
  /** The fewest numbers a cube starts with, per level. */
  clues: PerLevel
  /** Helps a run gets (Suggest a move and Flatten cube share them), per level. */
  helps: PerLevel
}

export const DEFAULT_DIFFICULTY: Difficulty = {
  hardDays: false,
  clues: [22, 18, 15],
  helps: [3, 4, 5],
}

/** Starting numbers a moderator can choose: below 13 a cube often can't be solved without guessing. */
export const CLUE_RANGE = {lo: 13, hi: 40} as const
export const HELP_RANGE = {lo: 0, hi: 9} as const

/** How many numbers above the fewest the maker may add, so the cube can be filled by singles alone. */
const CLUE_SPREAD: PerLevel = [2, 3, 2]

const clamp = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v)
    ? Math.min(hi, Math.max(lo, Math.round(v)))
    : fallback

/** Settings as read (missing, blank or out of range) to a usable difficulty. */
export function readDifficulty(s: {
  hardDays?: unknown
  clues?: readonly unknown[]
  helps?: readonly unknown[]
}): Difficulty {
  const d = DEFAULT_DIFFICULTY
  const per = (
    vals: readonly unknown[] | undefined,
    def: PerLevel,
    r: {lo: number; hi: number},
  ): PerLevel => [
    clamp(vals?.[0], r.lo, r.hi, def[0]),
    clamp(vals?.[1], r.lo, r.hi, def[1]),
    clamp(vals?.[2], r.lo, r.hi, def[2]),
  ]
  return {
    hardDays: typeof s.hardDays === 'boolean' ? s.hardDays : d.hardDays,
    clues: per(s.clues, d.clues, CLUE_RANGE),
    helps: per(s.helps, d.helps, HELP_RANGE),
  }
}

/** The level a day is played at: its planned level, with Hard played as Medium when Hard days are off. */
export const playedLevel = (planned: number, d: Difficulty): number =>
  planned === 2 && !d.hardDays ? 1 : planned

/** The clue band a cube at this level is made in. */
export function clueBand(
  level: number,
  d: Difficulty,
): {lo: number; hi: number} {
  const lo = d.clues[level] ?? d.clues[0]
  return {lo, hi: Math.min(CLUE_RANGE.hi, lo + (CLUE_SPREAD[level] ?? 2))}
}

/** Helps at a level. */
export const helpsAt = (
  level: number,
  d: Difficulty = DEFAULT_DIFFICULTY,
): number => d.helps[level] ?? d.helps[0]
