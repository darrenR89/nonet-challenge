// Challenges in the game: the end card's "Challenge someone" box and head-to-head
// results, and a line on the start screen when someone has challenged you.
import './nonet/duels.css'
import {
  challengesOpen,
  type Duel,
  MAX_CHALLENGES,
  recordText,
  timeLeftText,
} from '../shared/duel.ts'
import {msUntilNextDay} from '../shared/scoring.ts'
import {answerChallenge, challenge, lastError} from './api.ts'

const esc = (s: string): string =>
  s.replace(
    /[&<>"]/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c] ?? c,
  )
const num = (n: number | undefined): string =>
  Math.round(n ?? 0).toLocaleString('en-GB')

function line(d: Readonly<Duel>): string {
  const who = `u/${esc(d.them)}`
  switch (d.status) {
    case 'offered':
      return d.sent
        ? `Waiting on ${who} to accept`
        : `${who} challenged you: <b>${num(d.theirs)}</b> to beat`
    case 'declined':
      return d.sent ? `${who} declined` : `You declined ${who}`
    case 'lapsed':
      return d.sent
        ? `${who} played without accepting`
        : `You played before accepting ${who}`
    case 'accepted':
      break
  }
  switch (d.result) {
    case 'pending':
      return d.sent
        ? `${who} accepted: waiting on them to beat <b>${num(d.mine)}</b>`
        : `You accepted ${who}: <b>${num(d.theirs)}</b> to beat`
    case 'won':
      return `You beat ${who}: <b>${num(d.mine)}</b> v ${num(d.theirs)}`
    case 'lost':
      return `${who} beat you: ${num(d.mine)} v <b>${num(d.theirs)}</b>`
    case 'tied':
      return `Tied with ${who} on <b>${num(d.mine)}</b>`
  }
}

/** The end card's challenges box. canChallenge is false until today's score is in, and after giving up. */
export function duelsHTML(
  duels: readonly Duel[],
  canChallenge: boolean,
): string {
  const sent = duels.filter(d => d.sent).length
  const list = duels.length
    ? `<ul class="duelList">${duels
        .map(
          d =>
            `<li class="${d.result}"><span>${line(d)}</span>${d.status === 'accepted' ? `<small>${recordText(d.record)}</small>` : ''}</li>`,
        )
        .join('')}</ul>`
    : ''
  const msLeft = msUntilNextDay()
  const form =
    !canChallenge || sent >= MAX_CHALLENGES
      ? ''
      : challengesOpen(msLeft)
        ? `<form class="duelForm" id="duelForm"><input id="duelName" name="name" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="username" aria-label="Reddit username to challenge" maxlength="23" required><button type="submit">Challenge</button></form>
    <p class="meta" id="duelMsg" aria-live="polite">They're tagged in a comment here, and accept before they play. Challenges end at midnight Pacific, in ${timeLeftText(msLeft)}.</p>`
        : `<p class="meta">Challenges close an hour before midnight Pacific, so there's time to play. Send one tomorrow.</p>`
  if (!list && !form) return ''
  return `<div class="duels"><h3>Challenge someone</h3>${list}${form}</div>`
}

/** Wires the challenge form. onChange gets today's challenges after a new one is sent. */
export function wireDuels(
  root: HTMLElement,
  onChange: (duels: Duel[]) => void,
): void {
  const form = root.querySelector<HTMLFormElement>('#duelForm')
  const input = root.querySelector<HTMLInputElement>('#duelName')
  const msg = root.querySelector<HTMLElement>('#duelMsg')
  if (!form || !input) return
  form.onsubmit = async ev => {
    ev.preventDefault()
    const btn = form.querySelector('button')
    if (btn) btn.disabled = true
    const r = await challenge({name: input.value})
    if (btn) btn.disabled = false
    if (r) onChange(r.duels)
    else if (msg) msg.textContent = lastError || 'Try again.'
  }
}

/** The start screen's lines for challenges you've received: Accept or Decline, before you play. */
/** Two crossed swords, for a challenge waiting on you. */
const DUEL_ICON = `<span class="duelIcon" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="m13 19 6-6"/><path d="m16 16 4 4"/><path d="m19 21 2-2"/><path d="M14.5 6.5 18 3h3v3l-3.5 3.5"/><path d="m5 14 4 4"/><path d="m7 17-3 3"/><path d="m3 19 2 2"/></svg></span>`

/** The challenge the start screen is showing, by the other player's id, so it stays put after an answer. */
let shownId = ''

/**
 * The start screen's card: one challenge at a time, new ones first, with pills for its status and
 * the pair's record, and arrows with "1 of 3" when there's more than one.
 */
export function splashDuelsHTML(duels: readonly Duel[]): string {
  const open = duels
    .filter(d => !d.sent && (d.status === 'offered' || d.status === 'accepted'))
    .sort(
      (a, b) => Number(b.status === 'offered') - Number(a.status === 'offered'),
    )
  if (!open.length) return ''
  const left = `<span class="pill time">Ends in ${timeLeftText(msUntilNextDay())}</span>`
  const at = Math.max(
    0,
    open.findIndex(d => d.themId === shownId),
  )
  shownId = open[at]?.themId ?? ''
  const nav =
    open.length > 1
      ? `<div class="duelNav"><button type="button" class="duelStep" data-step="-1" aria-label="Previous challenge">‹</button><span class="duelOf" aria-live="polite"></span><button type="button" class="duelStep" data-step="1" aria-label="Next challenge">›</button></div>`
      : ''
  return `${open
    .map(
      (d, i) =>
        `<div class="duelOffer" data-id="${esc(d.themId)}"${i === at ? '' : ' hidden'}><div class="duelHead">${DUEL_ICON}<div><p class="duelPills">${
          d.status === 'offered'
            ? '<span class="pill new">New</span>'
            : '<span class="pill on">On</span>'
        }<span class="pill rec">${recordText(d.record)}</span>${left}</p><p>${line(d)}</p></div></div><div class="duelFoot">${
          d.status === 'offered'
            ? `<div class="duelActs"><button type="button" data-from="${esc(d.themId)}" data-accept="1">Accept</button><button type="button" data-from="${esc(d.themId)}" data-accept="0">Decline</button></div>`
            : '<small>Play today’s cube to settle it</small>'
        }${nav}</div></div>`,
    )
    .join('')}`
}

/** Shows challenge i of the card's challenges, wrapping round, and says which one it is. */
function showDuel(root: HTMLElement, i: number): void {
  const offers = [...root.querySelectorAll<HTMLElement>('.duelOffer')]
  const n = offers.length
  const at = ((i % n) + n) % n
  offers.forEach((o, k) => {
    o.hidden = k !== at
  })
  shownId = offers[at]?.dataset.id ?? ''
  for (const el of root.querySelectorAll('.duelOf'))
    el.textContent = `${at + 1} of ${n}`
}

/** Wires the start screen's Accept and Decline buttons. */
export function wireAnswers(
  root: HTMLElement,
  onChange: (duels: Duel[]) => void,
): void {
  const offers = [...root.querySelectorAll<HTMLElement>('.duelOffer')]
  const current = (): number => offers.findIndex(o => !o.hidden)
  showDuel(root, Math.max(0, current()))
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-step]'))
    b.onclick = () => showDuel(root, current() + Number(b.dataset.step))
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-from]'))
    b.onclick = async () => {
      for (const x of root.querySelectorAll<HTMLButtonElement>('[data-from]'))
        x.disabled = true
      const r = await answerChallenge({
        from: b.dataset.from ?? '',
        accept: b.dataset.accept === '1',
      })
      if (r) onChange(r.duels)
      else {
        b.textContent = lastError || 'Try again'
        for (const x of root.querySelectorAll<HTMLButtonElement>('[data-from]'))
          x.disabled = false
      }
    }
}
