// The feed card's glint: every 45 to 60 seconds a band of the game's square cells ripples across
// the card's paper, behind everything on it, from the spine outwards (the cover reads from the
// right), and as it passes the streak sticker the sticker gives a small shudder and catches the
// light. Nothing on the card moves or changes; the cells are drawn on a canvas under it. Off for
// reduced motion, and skipped while the card is still coming in or the tab is hidden.

/** The quiet between glints, in milliseconds. */
export const GLINT_GAP = {min: 45_000, max: 60_000} as const
/** How long the band takes to cross the card, in milliseconds. */
export const GLINT_FOR = 1800
/** The grid: a cell's size and the step between cells, in CSS pixels. */
const CELL = 8
const STEP = 11
/** How wide the band is, as a share of the way across. */
const BAND = 0.09
/** How many cells light up, and how many of those are yellow. */
const LIT = 0.3
const GOLD = 0.12

/** The wait before the next glint: anywhere from 45 to 60 seconds. `rand` is in [0, 1). */
export const nextGap = (rand: number): number =>
  Math.round(GLINT_GAP.min + rand * (GLINT_GAP.max - GLINT_GAP.min))

/** A steady random number in [0, 1) for a cell, so each glint lights the same scatter. */
export function cellHash(i: number, j: number, salt = 0): number {
  let h = Math.imul(i + 0x9e37, 0x85ebca6b) ^ Math.imul(j + 0x79b9, 0xc2b2ae35)
  h = Math.imul(h ^ (h >>> 15) ^ salt, 0x27d4eb2f)
  return ((h ^ (h >>> 13)) >>> 0) / 2 ** 32
}

/**
 * How bright a cell at `at` (0 at the spine, 1 at the far corner) is when the band's front is
 * at `front`: 0 outside the band, rising to 1 as the front reaches it and fading behind it.
 */
export function cellGlow(at: number, front: number): number {
  const d = front - at
  if (d < -BAND || d > BAND * 2) return 0
  // a quick rise ahead of the front, a slower fade behind it
  return d < 0 ? 1 + d / BAND : 1 - d / (BAND * 2)
}

/** Where the front is, from just before the spine to just past the far corner, at `t` in [0, 1]. */
export const frontAt = (t: number): number => {
  const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
  return -BAND * 1.2 + e * (1 + BAND * 3.5)
}

/** Starts the glints on the feed card. Returns a function that stops them. */
export function startGlint(): () => void {
  const body = document.querySelector<HTMLElement>('.cv-body')
  if (!body) return () => {}
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const canvas = document.createElement('canvas')
  canvas.className = 'cv-glint'
  canvas.setAttribute('aria-hidden', 'true')
  body.prepend(canvas)
  const ctx = canvas.getContext('2d')
  let timer = 0
  let frame = 0
  const stop = (): void => {
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    canvas.remove()
  }
  if (!ctx) return stop

  const glint = (): void => {
    const rect = body.getBoundingClientRect()
    const dpr = Math.min(devicePixelRatio || 1, 2)
    canvas.width = Math.round(rect.width * dpr)
    canvas.height = Math.round(rect.height * dpr)
    const ink = getComputedStyle(body).getPropertyValue('--c-ink').trim()
    const gold = getComputedStyle(body).getPropertyValue('--c-yellow').trim()
    const cols = Math.ceil(rect.width / STEP)
    const rows = Math.ceil(rect.height / STEP)
    // the sticker glints as the band reaches its middle
    const sticker = document.querySelector<HTMLElement>(
      '.cv-streak:not([hidden])',
    )
    let stickerAt = -1
    if (sticker?.offsetParent) {
      const s = sticker.getBoundingClientRect()
      stickerAt = along(
        s.left + s.width / 2 - rect.left,
        s.top + s.height / 2 - rect.top,
        rect.width,
        rect.height,
      )
    }
    const start = performance.now()
    const draw = (now: number): void => {
      const t = Math.min(1, (now - start) / GLINT_FOR)
      const front = frontAt(t)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, rect.width, rect.height)
      for (let i = 0; i < cols; i++) {
        for (let j = 0; j < rows; j++) {
          if (cellHash(i, j) >= LIT) continue
          const x = i * STEP
          const y = j * STEP
          const g = cellGlow(along(x, y, rect.width, rect.height), front)
          if (g <= 0) continue
          // the cells shudder a pixel as they light, like the cube's stickers settling
          const k = cellHash(i, j, 7)
          const jx = g > 0.5 ? Math.round(Math.sin(now / 40 + k * 9)) : 0
          const yellow = cellHash(i, j, 3) < GOLD
          ctx.globalAlpha = g * (yellow ? 0.55 : 0.13)
          ctx.fillStyle = yellow ? gold : ink
          ctx.beginPath()
          ctx.roundRect(x + jx, y, CELL, CELL, 1.5)
          ctx.fill()
        }
      }
      if (sticker && stickerAt >= 0 && front >= stickerAt) {
        sticker.classList.add('glint')
        setTimeout(() => sticker.classList.remove('glint'), 1000)
        stickerAt = -1
      }
      if (t < 1) frame = requestAnimationFrame(draw)
      else ctx.clearRect(0, 0, rect.width, rect.height)
    }
    frame = requestAnimationFrame(draw)
  }

  const plan = (): void => {
    timer = window.setTimeout(() => {
      const cls = document.body.classList
      const busy =
        document.hidden ||
        motion.matches ||
        cls.contains('fd-pre') ||
        cls.contains('fd-hold') ||
        cls.contains('is-loading') ||
        !document.querySelector('.cv-body')?.isConnected
      if (!busy) glint()
      plan()
    }, nextGap(Math.random()))
  }
  plan()
  return stop
}

/** How far a point is across the card, 0 at the spine's top corner to 1 at the far bottom one. */
function along(x: number, y: number, w: number, h: number): number {
  // the spine is on the right: the band starts there and runs left and down
  return ((w - x) / w) * 0.72 + (y / h) * 0.28
}
