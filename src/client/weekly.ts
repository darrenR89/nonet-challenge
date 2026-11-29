// The weekly posts' frame: where to play, for the spine, the footer and the end of a replay.
// These posts get shared off Reddit, so each one says what Nonet is and how to reach it.

const esc = (s: string): string =>
  s.replace(
    /[&<>"]/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c] ?? c,
  )

/** The subreddit to play in, as text for the spine, and as lines for the footer and the end. */
export function playAt(sub: string | undefined): {
  sub: string
  line: string
  pitch: string
} {
  const r = sub ? `r/${esc(sub)}` : ''
  return {
    sub: r || 'On Reddit',
    line: r ? `Play at <b>${r}</b>` : '',
    pitch: `<b>Nonet</b> is sudoku on a cube: one a day, the same for everyone. Play free${r ? ` at <b>${r}</b>` : ' on Reddit'}.`,
  }
}
