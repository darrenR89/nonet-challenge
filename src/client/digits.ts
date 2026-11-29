// The cube's digits, drawn in cells 3 wide and 5 tall like the wordmark. Shared by the game and
// the play of the week, so a replay's cube looks like the one players turn.
const DG: Record<number, string[]> = {
  0: ['XXX', 'X.X', 'X.X', 'X.X', 'XXX'],
  1: ['.X.', 'XX.', '.X.', '.X.', 'XXX'],
  2: ['XXX', '..X', 'XXX', 'X..', 'XXX'],
  3: ['XXX', '..X', 'XXX', '..X', 'XXX'],
  4: ['X.X', 'X.X', 'XXX', '..X', '..X'],
  5: ['XXX', 'X..', 'XXX', '..X', 'XXX'],
  6: ['XXX', 'X..', 'XXX', 'X.X', 'XXX'],
  7: ['XXX', '..X', '..X', '..X', '..X'],
  8: ['XXX', 'X.X', 'XXX', 'X.X', 'XXX'],
  9: ['XXX', 'X.X', 'XXX', '..X', 'XXX'],
}

/** A digit as an inline SVG in the current colour. 6 and 9 read the same upside down on a turned
 * cube, so they carry a yellow bar along their foot. */
export function digitSVG(d: number): string {
  let r = ''
  for (const [j, row] of (DG[d] ?? []).entries())
    for (const [i, c] of [...row].entries())
      if (c === 'X')
        r += `<rect x="${i * 12}" y="${j * 12}" width="10" height="10" rx="2"/>`
  if (d === 6 || d === 9)
    r += '<rect class="foot" x="0" y="63" width="34" height="5" rx="2"/>'
  return `<svg class="dg" viewBox="0 0 34 58" fill="currentColor" aria-label="${d}" role="img">${r}</svg>`
}
