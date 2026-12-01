// The feed card's little cube: the game's cube, small, turning slowly on the card so a glance
// says what Nonet is. It spins steadily, and one row or column after another turns a quarter
// at an unhurried pace, as a player turns them. No digits (too small to read), just the cube's
// cream squares on its black body, with a few yellow and a few marked as filled. Drawn on a
// canvas; it holds still for reduced motion and rests while the tab is hidden.

export type Vec = [number, number, number]
/** Which axis a turn is about: 0 x, 1 y, 2 z. */
export type Axis = 0 | 1 | 2
/** A turn: the axis, the layer along it (-1, 0 or 1), and the direction (1 or -1). */
export type Turn = {axis: Axis; layer: -1 | 0 | 1; dir: 1 | -1}
/** What's on a square: plain, yellow, or marked as filled. */
export type Mark = 0 | 1 | 2
/** One square: the centre of its little cube, the way it faces, and its mark. */
export type Sticker = {at: Vec; n: Vec; mark: Mark}

/** Turns `v` by `a` radians about `axis`. */
export function spin(v: Readonly<Vec>, axis: Axis, a: number): Vec {
  const c = Math.cos(a)
  const s = Math.sin(a)
  const [x, y, z] = v
  if (axis === 0) return [x, y * c - z * s, y * s + z * c]
  if (axis === 1) return [x * c + z * s, y, -x * s + z * c]
  return [x * c - y * s, x * s + y * c, z]
}

const round = (v: Vec): Vec => [
  Math.round(v[0]),
  Math.round(v[1]),
  Math.round(v[2]),
]

/** The 54 squares of a solved-looking cube, a few yellow and a few marked, the same each time. */
export function makeStickers(): Sticker[] {
  const out: Sticker[] = []
  const axes: Axis[] = [0, 1, 2]
  let k = 0
  for (const axis of axes)
    for (const side of [-1, 1])
      for (const a of [-1, 0, 1])
        for (const b of [-1, 0, 1]) {
          const at: Vec = [0, 0, 0]
          const n: Vec = [0, 0, 0]
          at[axis] = side
          n[axis] = side
          const [u, v] = axes.filter(x => x !== axis) as [Axis, Axis]
          at[u] = a
          at[v] = b
          // a steady scatter: a few yellow, about a quarter marked as filled
          const h = ((k * 2654435761) >>> 0) % 997
          out.push({at, n, mark: h % 13 === 0 ? 1 : h % 4 === 1 ? 2 : 0})
          k++
        }
  return out
}

/** Whether a square is on the turning layer. */
export const onLayer = (s: Readonly<Sticker>, t: Readonly<Turn>): boolean =>
  s.at[t.axis] === t.layer

/** Finishes a quarter turn: every square on the layer moves to its new place, exactly. */
export function applyTurn(stickers: Sticker[], t: Readonly<Turn>): void {
  const a = (t.dir * Math.PI) / 2
  for (const s of stickers) {
    if (!onLayer(s, t)) continue
    s.at = round(spin(s.at, t.axis, a))
    s.n = round(spin(s.n, t.axis, a))
  }
}

/** A turn that doesn't simply undo the last one. `rand` gives numbers in [0, 1). */
export function nextTurn(rand: () => number, last?: Readonly<Turn>): Turn {
  for (;;) {
    const axis = Math.floor(rand() * 3) as Axis
    const layer = (Math.floor(rand() * 3) - 1) as -1 | 0 | 1
    const dir = rand() < 0.5 ? 1 : -1
    if (last && last.axis === axis && last.layer === layer && last.dir !== dir)
      continue
    return {axis, layer, dir}
  }
}

/** Eases a turn in and out. */
export const ease = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2

/** How long a turn takes, and the rest after it, in milliseconds; and a whole spin, in seconds. */
export const TURN_FOR = 1400
export const TURN_REST = 700
export const SPIN_SECS = 28

type Colours = {
  body: string
  top: string
  right: string
  left: string
  gold: string
  mark: string
}

/** Puts the turning cube in `canvas`. Returns a function that stops it. */
export function startMiniCube(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return () => {}
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const stickers = makeStickers()
  let turn: Turn | undefined
  let turnAt = 0
  let yaw = -0.55
  let last = performance.now()
  let frame = 0

  const colours = (): Colours => {
    const css = getComputedStyle(canvas)
    const v = (n: string, d: string): string =>
      css.getPropertyValue(n).trim() || d
    return {
      body: v('--mc-body', '#121316'),
      top: v('--mc-top', '#f6f5f0'),
      right: v('--mc-right', '#e4e2da'),
      left: v('--mc-left', '#d6d3c9'),
      gold: v('--mc-gold', '#f5c12e'),
      mark: v('--mc-mark', '#3d5fb8'),
    }
  }
  let col = colours()

  const draw = (): void => {
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    const dpr = Math.min(devicePixelRatio || 1, 2)
    if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr)
    if (canvas.height !== Math.round(h * dpr))
      canvas.height = Math.round(h * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    // a cube of side 3 fits the canvas whichever way it's turned
    const k = Math.min(w, h) / 5.4
    // tipped toward the viewer, so the top face shows, as the game first shows the cube
    const pitch = 0.52
    const turnA = turn
      ? ease(Math.min(1, (performance.now() - turnAt) / TURN_FOR)) *
        turn.dir *
        (Math.PI / 2)
      : 0
    // the world: the turning layer first, then the spin, then the tilt toward the viewer
    const view = (v: Vec, inLayer: boolean, axis: Axis): Vec => {
      let p = inLayer ? spin(v, axis, turnA) : v
      p = spin(p, 1, yaw)
      return spin(p, 0, pitch)
    }
    const px = (p: Vec): [number, number] => [
      w / 2 + p[0] * k,
      h / 2 - p[1] * k,
    ]
    // each little cube: its six faces, drawn far to near; outer faces carry a square
    type Piece = {c: Vec; layer: boolean; faces: {n: Vec; sticker?: Sticker}[]}
    const pieces = new Map<string, Piece>()
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (let z = -1; z <= 1; z++) {
          if (!x && !y && !z) continue
          const c: Vec = [x, y, z]
          const layer = turn ? c[turn.axis] === turn.layer : false
          const faces: Piece['faces'] = []
          for (const axis of [0, 1, 2] as Axis[])
            for (const side of [-1, 1]) {
              const n: Vec = [0, 0, 0]
              n[axis] = side
              faces.push({n})
            }
          pieces.set(c.join(), {c, layer, faces})
        }
    for (const s of stickers) {
      const face = pieces
        .get(s.at.join())
        ?.faces.find(f => f.n.join() === s.n.join())
      if (face) face.sticker = s
    }
    const axis = turn?.axis ?? 0
    const order = [...pieces.values()]
      .map(p => ({p, z: view(p.c, p.layer, axis)[2]}))
      .sort((a, b) => a.z - b.z)
    const light: Vec = [-0.35, 0.85, 0.4]
    const quad = (
      centre: Vec,
      n: Vec,
      half: number,
      layer: boolean,
    ): [number, number][] => {
      const u: Vec = n[0] ? [0, 1, 0] : [1, 0, 0]
      const v: Vec = [
        n[1] * u[2] - n[2] * u[1],
        n[2] * u[0] - n[0] * u[2],
        n[0] * u[1] - n[1] * u[0],
      ]
      return [
        [1, 1],
        [1, -1],
        [-1, -1],
        [-1, 1],
      ].map(([a, b]) =>
        px(
          view(
            [
              centre[0] +
                n[0] * 0.5 +
                (u[0] * (a ?? 0) + v[0] * (b ?? 0)) * half,
              centre[1] +
                n[1] * 0.5 +
                (u[1] * (a ?? 0) + v[1] * (b ?? 0)) * half,
              centre[2] +
                n[2] * 0.5 +
                (u[2] * (a ?? 0) + v[2] * (b ?? 0)) * half,
            ],
            layer,
            axis,
          ),
        ),
      )
    }
    const path = (pts: [number, number][], r: number): void => {
      ctx.beginPath()
      const n = pts.length
      for (let i = 0; i < n; i++) {
        const p = pts[i] as [number, number]
        const a = pts[(i + n - 1) % n] as [number, number]
        const b = pts[(i + 1) % n] as [number, number]
        // round each corner a little, as the game's squares are
        const t = (q: [number, number]): [number, number] => {
          const dx = q[0] - p[0]
          const dy = q[1] - p[1]
          const d = Math.hypot(dx, dy) || 1
          const m = Math.min(r, d / 2) / d
          return [p[0] + dx * m, p[1] + dy * m]
        }
        const p0 = t(a)
        const p1 = t(b)
        if (i === 0) ctx.moveTo(...p0)
        else ctx.lineTo(...p0)
        ctx.quadraticCurveTo(p[0], p[1], ...p1)
      }
      ctx.closePath()
    }
    for (const {p} of order) {
      for (const f of p.faces) {
        const n = view(f.n, p.layer, axis)
        if (n[2] <= 0.001) continue
        ctx.fillStyle = col.body
        path(quad(p.c, f.n, 0.5, p.layer), 0)
        ctx.fill()
        ctx.strokeStyle = col.body
        ctx.lineWidth = 0.6
        ctx.stroke()
        const s = f.sticker
        if (!s) continue
        // light, not colour, tells the faces apart, as in the game
        const lit = n[0] * light[0] + n[1] * light[1] + n[2] * light[2]
        ctx.fillStyle =
          s.mark === 1
            ? col.gold
            : lit > 0.62
              ? col.top
              : lit > 0.25
                ? col.right
                : col.left
        path(quad(p.c, f.n, 0.4, p.layer), k * 0.09)
        ctx.fill()
        if (s.mark === 2) {
          // a filled square: a short bar, like a pencilled digit seen from afar
          ctx.fillStyle = col.mark
          path(quad(p.c, f.n, 0.11, p.layer), k * 0.03)
          ctx.fill()
        }
      }
    }
  }

  const tick = (now: number): void => {
    const dt = Math.min(64, now - last)
    last = now
    yaw += (dt / 1000) * ((2 * Math.PI) / SPIN_SECS)
    if (turn && now - turnAt >= TURN_FOR) {
      applyTurn(stickers, turn)
      const done = turn
      turn = undefined
      turnAt = now
      setTimeout(() => {
        turn = nextTurn(Math.random, done)
        turnAt = performance.now()
      }, TURN_REST)
    }
    draw()
    frame = requestAnimationFrame(tick)
  }
  const run = (): void => {
    cancelAnimationFrame(frame)
    col = colours()
    if (motion.matches || document.hidden) {
      draw()
      return
    }
    last = performance.now()
    if (!turn) {
      turn = nextTurn(Math.random)
      turnAt = last
    }
    frame = requestAnimationFrame(tick)
  }
  const onVis = (): void => run()
  document.addEventListener('visibilitychange', onVis)
  motion.addEventListener('change', run)
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', run)
  new ResizeObserver(() => draw()).observe(canvas)
  run()
  return () => {
    cancelAnimationFrame(frame)
    document.removeEventListener('visibilitychange', onVis)
    motion.removeEventListener('change', run)
  }
}
