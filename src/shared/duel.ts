// Challenges: one player dares another to beat their score on today's cube.
// Shared by the server (rules) and the game (wording).

/** How many players one person can challenge in a day. */
export const MAX_CHALLENGES = 5

/** New challenges stop this long before midnight Pacific, so there's time to answer and play. */
export const CHALLENGE_CUTOFF_MS = 60 * 60 * 1000

/** True while new challenges can be sent, given the time left in the puzzle day. */
export function challengesOpen(msLeft: number): boolean {
  return msLeft > CHALLENGE_CUTOFF_MS
}

/** How long a challenge has left, such as "5h", "1h 20m" or "40m". From 3 hours, to the nearest hour. */
export function timeLeftText(msLeft: number): string {
  const mins = Math.max(1, Math.ceil(msLeft / 60000))
  if (mins >= 180) return `${Math.round(mins / 60)}h`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  if (!h) return `${m}m`
  return m ? `${h}h ${m}m` : `${h}h`
}

export type DuelResult = 'pending' | 'won' | 'lost' | 'tied'

/**
 * offered: waiting for the challenged player to accept. accepted: on, and settles when
 * both have played. declined: turned down. lapsed: they played today's cube without
 * accepting, so it can't be taken up any more.
 */
export type DuelStatus = 'offered' | 'accepted' | 'declined' | 'lapsed'

/** Wins, losses and ties between two players, from one side. */
export type Record3 = {won: number; lost: number; tied: number}

/** A head-to-head on one day's cube, seen from the asker's side. */
export type Duel = {
  day: string
  /** The other player's Reddit username and user id. */
  them: string
  themId: string
  /** True if the asker sent the challenge, false if they received it. */
  sent: boolean
  /** Each side's score today, once they've finished. */
  mine: number | undefined
  theirs: number | undefined
  status: DuelStatus
  /** Pending unless accepted and both have finished. */
  result: DuelResult
  /** Every settled challenge between the two, from the asker's side. */
  record: Record3
}

/** The result from one side, once both scores are in. */
export function duelResult(
  mine: number | undefined,
  theirs: number | undefined,
): DuelResult {
  if (mine === undefined || theirs === undefined) return 'pending'
  if (mine > theirs) return 'won'
  if (mine < theirs) return 'lost'
  return 'tied'
}

/** A typed username without "u/" or "@", or undefined if it can't be a Reddit username. */
export function cleanName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return
  const name = raw
    .trim()
    .replace(/^\/?u\//i, '')
    .replace(/^@/, '')
  return /^[A-Za-z0-9_-]{3,20}$/.test(name) ? name : undefined
}

/** The comment that tags the challenged player. */
export function challengeText(
  from: string,
  to: string,
  score: number,
  cubeNo: number,
  msLeft: number,
): string {
  return `u/${to}, u/${from} scored ${score.toLocaleString('en-GB')} on Nonet #${cubeNo} and challenges you to beat it. Open today's cube in this post to accept, before you play. It ends at midnight Pacific time, in ${timeLeftText(msLeft)}.`
}

/** A record line such as "You lead 3–2" or "Level at 1–1, 1 tie". */
export function recordText(r: Readonly<Record3>): string {
  const ties = r.tied ? `, ${r.tied} tie${r.tied === 1 ? '' : 's'}` : ''
  if (!r.won && !r.lost && !r.tied) return 'First meeting'
  if (r.won > r.lost) return `You lead ${r.won}–${r.lost}${ties}`
  if (r.won < r.lost) return `They lead ${r.lost}–${r.won}${ties}`
  return `Level at ${r.won}–${r.lost}${ties}`
}
