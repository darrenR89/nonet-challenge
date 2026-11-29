// The feed card's glint: every 45 to 60 seconds the streak sticker gives a small shudder and
// catches the light. Off for reduced motion, and skipped while the card is still coming in or
// the tab is hidden.

/** The quiet between glints, in milliseconds. */
export const GLINT_GAP = {min: 45_000, max: 60_000} as const

/** The wait before the next glint: anywhere from 45 to 60 seconds. `rand` is in [0, 1). */
export const nextGap = (rand: number): number =>
  Math.round(GLINT_GAP.min + rand * (GLINT_GAP.max - GLINT_GAP.min))

/** Starts the glints on the feed card's streak sticker. Returns a function that stops them. */
export function startGlint(): () => void {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let timer = 0
  const plan = (): void => {
    timer = window.setTimeout(() => {
      const cls = document.body.classList
      const sticker = document.querySelector<HTMLElement>(
        '.cv-streak:not([hidden])',
      )
      const busy =
        document.hidden ||
        motion.matches ||
        cls.contains('fd-pre') ||
        cls.contains('fd-hold') ||
        cls.contains('is-loading') ||
        !sticker?.offsetParent
      if (!busy && sticker) {
        sticker.classList.add('glint')
        setTimeout(() => sticker.classList.remove('glint'), 1000)
      }
      plan()
    }, nextGap(Math.random()))
  }
  plan()
  return () => clearTimeout(timer)
}
