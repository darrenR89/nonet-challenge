import {once} from 'node:events'
import type {IncomingMessage, ServerResponse} from 'node:http'
import {
  context,
  notifications,
  reddit,
  redis,
  settings,
} from '@devvit/web/server'
import type {
  PartialJsonValue,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared'
import {
  type AnswerReq,
  type Board,
  type BoardReq,
  type BoardRsp,
  type CardRsp,
  type ChallengeReq,
  type ChallengeRsp,
  type CrewAnswerReq,
  type CrewCreateReq,
  type CrewInviteReq,
  type CrewNudgeReq,
  type CrewNudgesReq,
  type CrewRsp,
  type CrewSeatReq,
  type DailyRsp,
  type DayStats,
  Endpoint,
  EndpointMethod,
  type ErrorRsp,
  type EventState,
  type FeatureReq,
  type FeatureRsp,
  type GameEvent,
  type JoinRsp,
  type JoinTeamReq,
  type JoinTeamRsp,
  type NotifyReq,
  type NotifyRsp,
  type Preview,
  type RaceRsp,
  RETRY_MULT,
  type ReplayRsp,
  type ResultCommentRsp,
  type RetryRsp,
  type ScoreReq,
  type ScoreRsp,
  type StartReq,
  type StartRsp,
  type Streak,
} from '../shared/api.ts'
import {
  CREW_SIZE,
  type CrewInfo,
  cleanCrewName,
  crewFlair,
  crewInviteText,
  crewResultText,
  crewRowText,
  MAX_CREW_INVITES,
  NO_CREW,
  nudgeText,
  QUIET_DAYS,
  seatText,
} from '../shared/crew.ts'
import {
  challengesOpen,
  challengeText,
  cleanName,
  MAX_CHALLENGES,
} from '../shared/duel.ts'
import {isOffensive} from '../shared/names.ts'
import {checkLog} from '../shared/replay.ts'
import {resultCommentText} from '../shared/result.ts'
import {
  addDays,
  dayKey,
  lastClosedWeek,
  maxTurns,
  msUntilNextDay,
  type RunStats,
  scoreRun,
  shortDate,
  tierAllowed,
  weekday,
  weekKey,
} from '../shared/scoring.ts'
import {
  addSolve,
  addToBoards,
  BOARD_TOP,
  beatPct,
  boardKey,
  bumpStreak,
  claimComment,
  clearDay,
  getDayRecord,
  getDayStats,
  getMyDay,
  getStreak,
  guestStartAllowed,
  lockTier,
  markForfeit,
  markScored,
  namesOf,
  noteRunTime,
  rankOn,
  readBoard,
  releaseComment,
  rememberName,
  startGuest,
  takeGuest,
  useRetry,
} from './board.ts'
import {
  addToCrew,
  answerInvite,
  type CrewError,
  claimCrewPost,
  createCrew,
  crewInfo,
  crewOf,
  inviteToCrew,
  leaveCrew,
  nudge,
  openSeat,
  setNudges,
  topCrews,
} from './crews.ts'
import {blanksOf, cubeNumber, dayInfo, dayPuzzle, ensureDay} from './cube.ts'
import {
  DEMO_SECONDS,
  type DemoMe,
  demoAllBoard,
  demoBoards,
  demoDaily,
  demoRoute,
  startDemo,
} from './demo.ts'
import {
  type DemoKind,
  demoKindOf,
  demoPlay,
  demoPosts,
  demoRace,
  forgetDemoPosts,
  lastWeekFrom,
  noteDemoPost,
} from './demoposts.ts'
import {addDuel, answerDuel, duelsFor, settleDuels} from './duels.ts'
import {
  activeEvent,
  addToEvent,
  type EventForm,
  endEvent,
  eventFromForm,
  eventState,
  eventsSwitch,
  getEvent,
  joinTeam,
  listEvents,
  saveEvent,
} from './events.ts'
import {cubeList} from './export.ts'
import {claimFounder, flairAfterSolve, lapseFlair} from './flair.ts'
import {weekRace} from './race.ts'
import {
  clockTime,
  featureOn,
  getSpot,
  keepPlayOfWeek,
  noteBestStreak,
  noteSolve,
  pickPlayOfWeek,
  playOfWeek,
  saveRunLog,
  saveWeek,
  setFeature,
  spotText,
} from './records.ts'
import {journey} from './telemetry.ts'
import {flairWidget, syncWidgets, wikiWidget} from './widgets.ts'
import {publishWiki, wikiUrl} from './wiki.ts'

/** The clock, swappable in tests. */
export const clock = {now: (): Date => new Date()}
const today = (): string => dayKey(clock.now())

class HttpError extends Error {
  readonly status: number
  constructor(status: number, msg: string) {
    super(msg)
    this.status = status
  }
}

type AnyRsp =
  | DailyRsp
  | StartRsp
  | ScoreRsp
  | JoinTeamRsp
  | BoardRsp
  | RetryRsp
  | NotifyRsp
  | JoinRsp
  | ChallengeRsp
  | CrewRsp
  | Record<string, unknown>
  | UiResponse
  | TriggerResponse
  | ErrorRsp

export async function onReq(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  try {
    await route(reqMsg, rspMsg)
  } catch (err) {
    if (err instanceof HttpError) {
      writeJson<ErrorRsp>(
        err.status,
        {error: err.message, status: err.status},
        rspMsg,
      )
      return
    }
    // the stack goes to the log, not to the browser
    console.error(`server error; ${err instanceof Error ? err.stack : err}`)
    writeJson<ErrorRsp>(
      500,
      {error: 'Something went wrong. Try again.', status: 500},
      rspMsg,
    )
  }
}

async function route(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  const endpoint = reqMsg.url?.slice(1).split('?')[0] as Endpoint
  const method = EndpointMethod[endpoint]

  let rsp: AnyRsp
  if (method !== reqMsg.method) {
    rsp = {error: 'not found', status: 404}
  } else {
    switch (endpoint) {
      case Endpoint.Daily:
        rsp = await routeDaily()
        break
      case Endpoint.Card:
        rsp = await routeCard()
        break
      case Endpoint.Start:
        rsp = await routeStart(await readJson<StartReq>(reqMsg))
        break
      case Endpoint.Score:
        rsp = await routeScore(
          await readJson<ScoreReq>(reqMsg),
          journeyIdOf(reqMsg),
        )
        break
      case Endpoint.Retry:
        rsp = await routeRetry()
        break
      case Endpoint.Notify:
        rsp = await routeNotify(await readJson<NotifyReq>(reqMsg))
        break
      case Endpoint.Feature:
        rsp = await routeFeature(await readJson<FeatureReq>(reqMsg))
        break
      case Endpoint.Replay:
        rsp = await routeReplay()
        break
      case Endpoint.Race:
        rsp = await routeRace()
        break
      case Endpoint.JoinSub:
        rsp = await routeJoinSub()
        break
      case Endpoint.Challenge: {
        const body = await readJson<ChallengeReq>(reqMsg)
        rsp = (await demo(endpoint, body)) ?? (await routeChallenge(body))
        break
      }
      case Endpoint.Answer: {
        const body = await readJson<AnswerReq>(reqMsg)
        rsp = (await demo(endpoint, body)) ?? (await routeAnswer(body))
        break
      }
      case Endpoint.CrewCreate: {
        const body = await readJson<CrewCreateReq>(reqMsg)
        rsp = (await demo(endpoint, body)) ?? (await routeCrewCreate(body))
        break
      }
      case Endpoint.CrewInvite: {
        const body = await readJson<CrewInviteReq>(reqMsg)
        rsp = (await demo(endpoint, body)) ?? (await routeCrewInvite(body))
        break
      }
      case Endpoint.CrewAnswer: {
        const body = await readJson<CrewAnswerReq>(reqMsg)
        rsp = (await demo(endpoint, body)) ?? (await routeCrewAnswer(body))
        break
      }
      case Endpoint.CrewLeave:
        rsp = (await demo(endpoint, {})) ?? (await routeCrewLeave())
        break
      case Endpoint.CrewNudge: {
        const body = await readJson<CrewNudgeReq>(reqMsg)
        rsp = (await demo(endpoint, body)) ?? (await routeCrewNudge(body))
        break
      }
      case Endpoint.CrewSeat: {
        const body = await readJson<CrewSeatReq>(reqMsg)
        rsp = (await demo(endpoint, body)) ?? (await routeCrewSeat(body))
        break
      }
      case Endpoint.CrewNudges: {
        const body = await readJson<CrewNudgesReq>(reqMsg)
        rsp = (await demo(endpoint, body)) ?? (await routeCrewNudges(body))
        break
      }
      case Endpoint.CrewPost:
        rsp = (await demo(endpoint, {})) ?? (await routeCrewPost())
        break
      case Endpoint.ResultComment:
        rsp = await routeResultComment()
        break
      case Endpoint.TelemetryStart:
        rsp = await journey.start()
        break
      case Endpoint.TelemetryAppReady:
        rsp = await journey.appReady()
        break
      case Endpoint.TelemetryProgress:
        rsp = await journey.progress(await readJson(reqMsg))
        break
      case Endpoint.TelemetryInteraction:
        rsp = await journey.interaction(await readJson(reqMsg))
        break
      case Endpoint.TelemetryEnd: {
        // the browser ends unscored runs (practice, offline); scored runs end in routeScore
        const b = await readJson<Record<string, unknown>>(reqMsg)
        const game = b.game as {win?: unknown; score?: unknown} | undefined
        rsp = await journey.end(
          typeof b.journeyId === 'string' ? b.journeyId : undefined,
          b.complete === true,
          game
            ? {win: game.win === true, score: Number(game.score) || 0}
            : undefined,
        )
        break
      }
      case Endpoint.JoinTeam:
        rsp = await routeJoinTeam(await readJson<JoinTeamReq>(reqMsg))
        break
      case Endpoint.Board:
        rsp = await routeBoard(await readJson<BoardReq>(reqMsg))
        break
      case Endpoint.OnMenuNewPost:
        rsp = await routeMenuNewPost()
        break
      case Endpoint.OnAppInstall:
        rsp = await routeAppInstall()
        break
      case Endpoint.OnMenuNewEvent:
        rsp = routeMenuNewEvent()
        break
      case Endpoint.OnMenuEndEvent:
        rsp = await routeMenuEndEvent()
        break
      case Endpoint.OnMenuWeekPost:
        rsp = await routeMenuWeekPost()
        break
      case Endpoint.OnMenuReplayPost:
        rsp = await routeMenuReplayPost()
        break
      case Endpoint.OnMenuWiki:
        rsp = await routeMenuWiki()
        break
      case Endpoint.OnMenuCubes:
        rsp = await routeMenuCubes()
        break
      case Endpoint.OnMenuDemo:
        rsp = await routeMenuDemo()
        break
      case Endpoint.OnMenuDemoDaily:
        rsp = await routeMenuDemoPost('daily')
        break
      case Endpoint.OnMenuDemoRace:
        rsp = await routeMenuDemoPost('race')
        break
      case Endpoint.OnMenuDemoReplay:
        rsp = await routeMenuDemoPost('replay')
        break
      case Endpoint.OnMenuDemoClear:
        rsp = await routeMenuDemoClear()
        break
      case Endpoint.OnFormNewEvent:
        rsp = await routeFormNewEvent(await readJson<unknown>(reqMsg))
        break
      case Endpoint.OnFormEndEvent:
        rsp = await routeFormEndEvent(await readJson<unknown>(reqMsg))
        break
      case Endpoint.OnCronDaily:
        await runDaily()
        rsp = {}
        break
      default:
        endpoint satisfies never
        rsp = {error: 'not found', status: 404}
        break
    }
  }

  const status =
    'status' in rsp && typeof rsp.status === 'number' ? rsp.status : 200
  writeJson(status, rsp as PartialJsonValue, rspMsg)
}

// ---------- players ----------

async function who(): Promise<string | undefined> {
  const uid = context.userId
  if (uid && context.username) await rememberName(uid, context.username)
  return uid
}

async function needUser(): Promise<string> {
  const uid = await who()
  if (!uid) throw new HttpError(401, 'Log in to Reddit to play for points.')
  return uid
}

async function dayBoards(
  day: string,
  uid: string | undefined,
  labels: [string, string] = ['Today', 'This week'],
): Promise<{day: Board; week: Board}> {
  return {
    day: await readBoard(boardKey.day(day), labels[0], uid),
    week: await readBoard(boardKey.week(weekKey(day)), labels[1], uid),
  }
}

async function eventFor(
  day: string,
  uid: string | undefined,
): Promise<EventState | undefined> {
  const e = await activeEvent(day)
  return e ? eventState(e, day, uid) : undefined
}

/** Tomorrow's clues, for a player who locked all three ★ today. */
async function previewFor(
  day: string,
  uid: string | undefined,
): Promise<Preview | undefined> {
  if (!uid) return
  const rec = await getDayRecord(day, uid)
  if (rec.stars !== '3') return
  const next = addDays(day, 1)
  const d = await ensureDay(next)
  return {day: next, given: d.base.given}
}

const NO_STREAK: Streak = {current: 0, best: 0, played: 0}
const ZERO_RUN: RunStats = {
  turns: 0,
  t1: 0,
  t2: 0,
  blanks: 0,
  wrong: 8,
  hintsUsed: 3,
  starsWon: 0,
}

/** Where each day's post is, so an older post can send players on to today's. */
const DAILY_POSTS = 'posts:daily'

/**
 * The day a daily post is for, when it is an earlier day than today. Each daily post is
 * fixed to its own date: an older one shows how that day went and links to today's post.
 */
export function pastDayOf(postData: unknown, now: string): string | undefined {
  const d = (postData as {day?: unknown} | undefined)?.day
  return typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && d < now
    ? d
    : undefined
}

async function routeDaily(): Promise<DailyRsp> {
  const day = today()
  // a demo daily post is always today's, and every viewer sees the sample as a regular
  const demoPost = onDemoDaily()
  const past = demoPost ? undefined : pastDayOf(context.postData, day)
  const uid = await who()
  const asNew = past || demoPost ? undefined : await asNewSince(uid)
  const my = uid
    ? await getMyDay(day, demoPost ? demoPostRun(uid) : runId(uid, asNew))
    : {tier: undefined, score: undefined, starsWon: undefined, retries: 0}
  const info = await dayInfo(day)
  return {
    day,
    weekday: weekday(day),
    week: weekKey(day),
    level: info.level,
    helps: info.helps,
    puzzle: my.tier !== undefined ? await dayPuzzle(day, my.tier) : undefined,
    my,
    streak:
      uid && demoPost
        ? demoStreak(my.score)
        : uid && !asNew
          ? await getStreak(day, uid)
          : NO_STREAK,
    preview: asNew || demoPost ? undefined : await previewFor(day, uid),
    boards: await dayBoards(day, uid),
    event: demoPost ? undefined : await eventFor(day, uid),
    loggedIn: !!uid,
    ...(asNew ? {asNew} : {}),
    cubeNo: cubeNumber(day),
    stats: await getDayStats(day),
    subreddit: context.subredditName ?? '',
    notify: uid
      ? await notifications.isOptedIn(uid as `t2_${string}`).catch(() => false)
      : false,
    feature: uid ? await featureOn(uid) : true,
    duels: uid ? await duelsFor(day, uid) : [],
    crew: uid ? await crewInfo(day, uid) : NO_CREW,
    ...(uid
      ? await demoView(uid, day, my.score)
      : demoPost
        ? {boards: demoBoards(day, NO_ONE), stats: DEMO_STATS}
        : undefined),
    ...(past
      ? {
          past: true,
          todayPost: (await redis.hGet(DAILY_POSTS, day)) ?? '',
          pastBoards: await dayBoards(past, uid, [
            shortDate(past),
            `Week of ${shortDate(addDays(past, 1 - weekday(past)))}`,
          ]),
        }
      : {}),
  }
}

/** The feed card: the post's own day's number, how many solved, and the asker's streak and result. */
async function routeCard(): Promise<CardRsp> {
  const now = today()
  const demoPost = onDemoDaily()
  const past = demoPost ? undefined : pastDayOf(context.postData, now)
  const day = past ?? now
  // no rememberName here: the card is read on every scroll past
  const uid = context.userId
  // demo mode: the card looks as it would to a new player on a busy day; a demo post, to a regular
  const asNew = past || demoPost ? undefined : await asNewSince(uid)
  const score = uid
    ? (await getMyDay(day, demoPost ? demoPostRun(uid) : runId(uid, asNew)))
        .score
    : undefined
  const st = asNew || demoPost ? DEMO_STATS : await getDayStats(day)
  const streak =
    uid && demoPost
      ? demoStreak(score)
      : uid && !asNew
        ? await getStreak(now, uid)
        : NO_STREAK
  return {
    day,
    no: cubeNumber(day),
    level: (await dayInfo(day)).level,
    loggedIn: !!uid,
    solves: st.solves,
    played: (st.tiers ?? []).reduce((n, t) => n + t.picks, 0),
    fastest: st.fastest,
    streak: streak.current,
    score,
    rank:
      uid && score !== undefined
        ? asNew || demoPost
          ? (await demoDaily(await demoMe(uid, day, score)))?.boards.day.me
              ?.rank
          : await rankOn(boardKey.day(day), uid)
        : undefined,
    // never played: the card offers the guided practice first, as the game does
    ...(uid && !past && score === undefined && !streak.played
      ? {firstTime: true}
      : {}),
    ...(asNew ? {asNew} : {}),
    ...(past
      ? {past: true, todayPost: (await redis.hGet(DAILY_POSTS, now)) ?? ''}
      : {}),
  }
}

/** The card's numbers in demo mode: a busy day. */
const DEMO_STATS: DayStats = {
  solves: 1031,
  avgTime: 412,
  fastest: 92,
  tiers: [
    {tier: 0, picks: 180, solves: 171, avgTime: 301, avgScore: 610, best: 980},
    {
      tier: 1,
      picks: 512,
      solves: 430,
      avgTime: 388,
      avgScore: 1120,
      best: 1890,
    },
    {
      tier: 2,
      picks: 431,
      solves: 318,
      avgTime: 455,
      avgScore: 1640,
      best: 2780,
    },
    {
      tier: 3,
      picks: 161,
      solves: 112,
      avgTime: 540,
      avgScore: 2190,
      best: 3920,
    },
  ],
}

async function routeStart(req: StartReq): Promise<StartRsp> {
  const uid = await who()
  const day = today()
  const {level} = await dayInfo(day)
  if (typeof req.tier !== 'number' || !tierAllowed(level, req.tier))
    throw new HttpError(400, `Pick 0 to ${maxTurns(level)} turns.`)
  // logged out: today's cube to play, and an id to claim the run with after signing up
  if (!uid) {
    if (!(await guestStartAllowed(clock.now().getTime())))
      throw new HttpError(
        429,
        'Lots of people are starting right now. Log in to play, or try again in a minute.',
      )
    const guest = await startGuest(day, req.tier, clock.now().getTime())
    return {tier: req.tier, puzzle: await dayPuzzle(day, req.tier), guest}
  }
  const demoPost = onDemoDaily()
  const asNew = demoPost ? undefined : await asNewSince(uid)
  const tier = await lockTier(
    day,
    demoPost ? demoPostRun(uid) : runId(uid, asNew),
    req.tier,
    clock.now().getTime(),
    !asNew && !demoPost,
  )
  return {tier, puzzle: await dayPuzzle(day, tier)}
}

/** Checks a reported run is possible; returns clean numbers or throws. */
export function checkStats(
  s: Partial<RunStats> | undefined,
  blanks: number,
  elapsed: number,
  helps: number,
): RunStats {
  const n = (x: unknown, lo: number, hi: number, what: string): number => {
    if (typeof x !== 'number' || !Number.isFinite(x) || x < lo || x > hi)
      throw new HttpError(400, `bad ${what}`)
    return x
  }
  const stats: RunStats = {
    turns: Math.round(n(s?.turns, 0, 500, 'turns')),
    t1: n(s?.t1, 0, 86400, 'time'),
    t2: n(s?.t2, 0, 86400, 'time'),
    blanks,
    wrong: Math.round(n(s?.wrong, 0, 500, 'wrong locks')),
    hintsUsed: Math.round(n(s?.hintsUsed, 0, helps, 'hints')),
    starsWon: Math.round(n(s?.starsWon, 0, 3, 'stars')),
  }
  // a run can't take longer than the time since Play, nor fill faster than a person taps
  if (stats.t1 + stats.t2 > elapsed + 15)
    throw new HttpError(400, 'The run is longer than the time since Play.')
  if (stats.t2 < blanks * 0.4)
    throw new HttpError(400, 'The fill is faster than anyone can tap.')
  return stats
}

function journeyIdOf(reqMsg: IncomingMessage): string | undefined {
  const h = reqMsg.headers['x-devvit-journey-id']
  return typeof h === 'string' && h ? h : undefined
}

/** How long after midnight Pacific a run of the day before can still be sent. */
const LATE_GRACE_MS = 60 * 60 * 1000

/**
 * The day a run counts for: today, or yesterday when it is sent within an hour of midnight, so a
 * run started at 11:55 PM still counts for the cube it was played on.
 */
function scoreDay(sent: string): string {
  const day = today()
  if (sent === day) return day
  const graceDay = dayKey(new Date(clock.now().getTime() - LATE_GRACE_MS))
  if (sent === addDays(day, -1) && sent === graceDay) return sent
  throw new HttpError(409, "That was yesterday's cube. Today's is ready.")
}

async function routeScore(
  req: ScoreReq,
  journeyId: string | undefined,
): Promise<ScoreRsp> {
  const uid = await needUser()
  const day = scoreDay(req.day)
  if (onDemoDaily() || (await asNewSince(uid)))
    return scoreDemoRun(req, uid, day)
  let rec = await getDayRecord(day, uid)
  // a run played logged out, claimed after signing up: it takes today's place as if
  // started at the logged-out start, so the timing checks still hold
  if (rec.tier === undefined && typeof req.guest === 'string') {
    const g = await takeGuest(day, req.guest)
    if (!g) throw new HttpError(409, 'That run has expired.')
    await lockTier(day, uid, g.tier, g.started)
    rec = await getDayRecord(day, uid)
  }
  if (rec.tier === undefined) throw new HttpError(409, 'Press Play first.')
  const tier = Number(rec.tier)
  if (req.tier !== tier)
    throw new HttpError(
      409,
      `Today is set to ${tier} turn${tier === 1 ? '' : 's'}.`,
    )
  const {level, helps} = await dayInfo(day)
  const penalty = Number(rec.retries ?? 0) > 0 ? RETRY_MULT : 1
  if (req.forfeit) {
    // giving up uses today's run: nothing on the boards, and no later run counts
    await markScored(day, uid, 0, 0)
    await markForfeit(day, uid)
    await settleDuels(day, uid)
    await journey.end(journeyId, false, {win: false, score: 0})
    const fresh = await getDayRecord(day, uid)
    const boards = await dayBoards(day, uid)
    return {
      counted: false,
      breakdown: scoreRun(level, tier, ZERO_RUN),
      total: Number(fresh.score ?? 0),
      rawTotal: 0,
      penalty,
      beatPct: 0,
      stats: await getDayStats(day),
      streak: await getStreak(day, uid),
      boards,
      event: await eventFor(day, uid),
      preview: undefined,
      duels: await duelsFor(day, uid),
      crew: await crewInfo(day, uid),
    }
  }
  const puzzle = await dayPuzzle(day, tier)
  const elapsed = (clock.now().getTime() - Number(rec.started ?? 0)) / 1000
  const stats = checkStats(req.stats, blanksOf(puzzle), elapsed, helps)
  // only a run whose move log replays to these numbers reaches the boards, the streak and flair
  const log = req.log
  const bad = log ? checkLog(puzzle, stats, log) : 'missing'
  if (bad || !log) {
    console.warn(`score refused for ${uid} on ${day}: move log ${bad}`)
    throw new HttpError(
      422,
      "This run couldn't be checked, so it can't go on the boards.",
    )
  }
  const breakdown = scoreRun(level, tier, stats)
  const total = Math.round(breakdown.total * penalty)

  const counted = await markScored(day, uid, total, stats.starsWon)
  const event = await activeEvent(day)
  let streak: Streak
  let dayStats: DayStats
  if (counted) {
    await addToBoards(day, uid, total)
    await noteRunTime(day, uid, stats.t1 + stats.t2)
    if (event) await addToEvent(event, uid, total)
    streak = await bumpStreak(day, uid)
    await noteBestStreak(uid, streak.best)
    const run = {
      score: total,
      tier,
      time: stats.t1 + stats.t2,
      stars: stats.starsWon,
      wrong: stats.wrong,
    }
    await saveRunLog(day, uid, {...run, log})
    await noteSolve(day, uid, run)
    await flairSolve(day, uid, streak)
    dayStats = await addSolve(day, stats.t1 + stats.t2, tier, total)
    await settleDuels(day, uid)
    await addToCrew(day, uid)
    // the journey ends here, with the total the server worked out, not the browser's
    await journey.end(journeyId, true, {win: true, score: total})
  } else {
    streak = await getStreak(day, uid)
    dayStats = await getDayStats(day)
    await journey.end(journeyId, true, {win: true, score: 0})
  }
  const shown = await demoDaily(
    await demoMe(uid, day, counted ? total : Number(rec.score ?? total)),
  )
  const boards = shown?.boards ?? (await dayBoards(day, uid))
  const me = boards.day.me
  return {
    counted,
    breakdown,
    total: counted ? total : Number(rec.score ?? total),
    rawTotal: breakdown.total,
    penalty,
    beatPct: me ? beatPct(me.rank, boards.day.players) : 0,
    stats: dayStats,
    streak,
    boards,
    event: event ? await eventState(event, day, uid) : undefined,
    preview: await previewFor(day, uid),
    duels: shown?.duels ?? (await duelsFor(day, uid)),
    crew: shown?.crew ?? (await crewInfo(day, uid)),
  }
}

/**
 * A run played in demo mode: scored like any other and kept on the demo copy of the day, with
 * the sample boards, crew and challenges. The real boards, streak and day's numbers stay as they are.
 */
async function scoreDemoRun(
  req: ScoreReq,
  uid: string,
  day: string,
): Promise<ScoreRsp> {
  const demoPost = onDemoDaily()
  const id = demoPost ? demoPostRun(uid) : runId(uid, 1)
  const rec = await getDayRecord(day, id)
  if (rec.tier === undefined) throw new HttpError(409, 'Press Play first.')
  const tier = Number(rec.tier)
  if (req.tier !== tier)
    throw new HttpError(
      409,
      `Today is set to ${tier} turn${tier === 1 ? '' : 's'}.`,
    )
  const {level, helps} = await dayInfo(day)
  const penalty = Number(rec.retries ?? 0) > 0 ? RETRY_MULT : 1
  const run = req.forfeit
    ? ZERO_RUN
    : checkStats(
        req.stats,
        blanksOf(await dayPuzzle(day, tier)),
        (clock.now().getTime() - Number(rec.started ?? 0)) / 1000,
        helps,
      )
  const breakdown = scoreRun(level, tier, run)
  const total = req.forfeit ? 0 : Math.round(breakdown.total * penalty)
  const counted = await markScored(day, id, total, run.starsWon)
  const score = counted ? total : Number(rec.score ?? total)
  const shown = await demoDaily(await demoMe(uid, day, score))
  const boards = shown?.boards ?? (await dayBoards(day, uid))
  const me = boards.day.me
  return {
    counted: counted && !req.forfeit,
    breakdown,
    total: score,
    rawTotal: req.forfeit ? 0 : breakdown.total,
    penalty,
    beatPct: me ? beatPct(me.rank, boards.day.players) : 0,
    stats: DEMO_STATS,
    streak: demoPost
      ? demoStreak(req.forfeit ? undefined : score)
      : req.forfeit
        ? NO_STREAK
        : {current: 1, best: 1, played: 1},
    boards,
    event: undefined,
    preview: undefined,
    duels: shown?.duels ?? [],
    crew: shown?.crew ?? (await crewInfo(day, uid)),
  }
}

/**
 * Challenges a player to beat the asker's score on today's cube, and tags them in a
 * comment on this post. The asker must have finished today; the score is the server's.
 */
async function routeChallenge(req: ChallengeReq): Promise<ChallengeRsp> {
  const uid = await needUser()
  const day = today()
  const rec = await getDayRecord(day, uid)
  const score = rec.score
  if (score === undefined)
    throw new HttpError(409, "Finish today's cube first.")
  if (rec.forfeit === '1')
    throw new HttpError(
      409,
      "You gave up today's cube, so there's no score to beat. Challenge someone tomorrow.",
    )
  const msLeft = msUntilNextDay(clock.now())
  if (!challengesOpen(msLeft))
    throw new HttpError(
      409,
      "Challenges close an hour before midnight Pacific, so there's time to play. Send one tomorrow.",
    )
  const name = cleanName(req.name)
  if (!name) throw new HttpError(400, "That isn't a Reddit username.")
  if (name.toLowerCase() === (context.username ?? '').toLowerCase())
    throw new HttpError(400, "You can't challenge yourself.")
  const them = await reddit.getUserByUsername(name).catch(() => undefined)
  if (!them) throw new HttpError(404, `There's no u/${name} on Reddit.`)
  if (them.id === uid) throw new HttpError(400, "You can't challenge yourself.")
  await rememberName(them.id, them.username)
  if ((await getDayRecord(day, them.id)).score !== undefined)
    throw new HttpError(
      409,
      `u/${them.username} has already played today's cube. Challenge them tomorrow.`,
    )
  const added = await addDuel(day, uid, them.id)
  if (added === 'again')
    throw new HttpError(
      409,
      `You and u/${them.username} already have a challenge today.`,
    )
  if (added === 'full')
    throw new HttpError(
      429,
      `That's ${MAX_CHALLENGES} challenges today. Try again tomorrow.`,
    )
  const postId = context.postId
  if (postId)
    await reddit
      .submitComment({
        id: postId as `t3_${string}`,
        text: challengeText(
          context.username ?? 'someone',
          them.username,
          Number(score),
          cubeNumber(day),
          msLeft,
        ),
      })
      .catch(err => console.warn(`challenge comment failed: ${err}`))
  return {duels: await duelsFor(day, uid)}
}

/** Accepts or declines a challenge. It has to be before playing, so nobody accepts a sure win. */
async function routeAnswer(req: AnswerReq): Promise<ChallengeRsp> {
  const uid = await needUser()
  const day = today()
  const r = await answerDuel(day, uid, String(req.from), req.accept === true)
  if (r === 'none') throw new HttpError(404, 'No such challenge today.')
  if (r === 'played')
    throw new HttpError(409, 'Challenges are accepted before you play.')
  if (r === 'answered')
    throw new HttpError(409, "You've already answered that challenge.")
  return {duels: await duelsFor(day, uid)}
}

// ---------- crews ----------

const CREW_ERRORS: Record<CrewError, [number, string]> = {
  'in-crew': [409, "You're already in a crew. Leave it first."],
  'no-crew': [409, "You're not in a crew."],
  full: [409, `That crew already has ${CREW_SIZE} players.`],
  'no-invite': [404, 'That invitation has gone.'],
  'too-many': [
    429,
    `That's ${MAX_CREW_INVITES} invites today. Try again tomorrow.`,
  ],
  played: [409, "They've already played today."],
  nudged: [409, 'They were already nudged today.'],
  'nudges-off': [409, 'They turned crew nudges off.'],
  'not-quiet': [
    409,
    `A seat opens after ${QUIET_DAYS} days in a row without playing.`,
  ],
  'not-all-played': [409, 'Post the crew result once everyone has played.'],
  posted: [409, "Your crew's result is already posted today."],
}

function crewFail(e: CrewError): never {
  const [status, msg] = CREW_ERRORS[e]
  throw new HttpError(status, msg)
}

/**
 * Invites players by username and tags them in one comment on this post. Returns a
 * note for the names that didn't work; throws if none did.
 */
async function invite(
  day: string,
  uid: string,
  raw: unknown,
): Promise<string | undefined> {
  const list = (Array.isArray(raw) ? raw : []).slice(0, CREW_SIZE - 1)
  const sent: string[] = []
  const problems: string[] = []
  let crew = ''
  for (const r of list) {
    if (typeof r === 'string' && !r.trim()) continue
    const name = cleanName(r)
    if (!name) {
      problems.push(`"${String(r).slice(0, 24)}" isn't a Reddit username.`)
      continue
    }
    const them = await reddit.getUserByUsername(name).catch(() => undefined)
    if (!them) {
      problems.push(`There's no u/${name} on Reddit.`)
      continue
    }
    if (them.id === uid) {
      problems.push("You can't invite yourself.")
      continue
    }
    await rememberName(them.id, them.username)
    const r2 = await inviteToCrew(day, uid, them.id)
    if (typeof r2 === 'string') {
      if (r2 === 'in-crew')
        problems.push(`u/${them.username} is already in a crew.`)
      else problems.push(CREW_ERRORS[r2][1])
      continue
    }
    crew = r2.crew
    sent.push(them.username)
  }
  const postId = context.postId
  if (sent.length && postId)
    await reddit
      .submitComment({
        id: postId as `t3_${string}`,
        text: crewInviteText(context.username ?? 'someone', sent, crew),
      })
      .catch(err => console.warn(`crew invite comment failed: ${err}`))
  if (!problems.length) return
  if (!sent.length && list.length) throw new HttpError(400, problems.join(' '))
  return problems.join(' ')
}

const withNote = (info: CrewInfo, note: string | undefined): CrewRsp =>
  note ? {...info, note} : info

async function routeCrewCreate(req: CrewCreateReq): Promise<CrewRsp> {
  const uid = await needUser()
  const day = today()
  const name = cleanCrewName(req.name)
  if (!name && typeof req.name === 'string' && isOffensive(req.name))
    throw new HttpError(
      400,
      "That crew name can't be posted here. Pick another.",
    )
  if (!name)
    throw new HttpError(
      400,
      'Give the crew a name of 2 to 24 letters, numbers or spaces.',
    )
  const made = await createCrew(day, uid, name)
  if (made === 'in-crew') crewFail(made)
  let note: string | undefined
  try {
    note = await invite(day, uid, req.invite)
  } catch (err) {
    // the crew stands; the invites can be sent again from the crew row
    note = err instanceof Error ? err.message : String(err)
  }
  return withNote(await crewInfo(day, uid), note)
}

async function routeCrewInvite(req: CrewInviteReq): Promise<CrewRsp> {
  const uid = await needUser()
  const day = today()
  if (!(await crewOf(uid))) crewFail('no-crew')
  const note = await invite(day, uid, req.names)
  return withNote(await crewInfo(day, uid), note)
}

async function routeCrewAnswer(req: CrewAnswerReq): Promise<CrewRsp> {
  const uid = await needUser()
  const day = today()
  const r = await answerInvite(
    day,
    uid,
    String(req.crewId),
    req.accept === true,
  )
  if (r !== 'ok') crewFail(r)
  return crewInfo(day, uid)
}

async function routeCrewLeave(): Promise<CrewRsp> {
  const uid = await needUser()
  const day = today()
  const r = await leaveCrew(day, uid)
  if (r !== 'ok') crewFail(r)
  return crewInfo(day, uid)
}

/** Sends a crewmate who hasn't played today a private message, once a day at most. */
async function routeCrewNudge(req: CrewNudgeReq): Promise<CrewRsp> {
  const uid = await needUser()
  const day = today()
  const them = String(req.to)
  const r = await nudge(day, uid, them)
  if (typeof r === 'string') crewFail(r)
  const [name] = await namesOf([them])
  if (name)
    await reddit
      .sendPrivateMessage({
        to: name,
        ...nudgeText(context.username ?? 'A crewmate', r.crew, r.played, r.of),
      })
      .catch(err => console.warn(`nudge failed: ${err}`))
  return crewInfo(day, uid)
}

/** Opens a quiet crewmate's seat, and lets them know by private message. */
async function routeCrewSeat(req: CrewSeatReq): Promise<CrewRsp> {
  const uid = await needUser()
  const day = today()
  const them = String(req.to)
  const r = await openSeat(day, uid, them)
  if (typeof r === 'string') crewFail(r)
  const [name] = await namesOf([them])
  if (name)
    await reddit
      .sendPrivateMessage({to: name, ...seatText(r.crew)})
      .catch(err => console.warn(`seat message failed: ${err}`))
  return crewInfo(day, uid)
}

async function routeCrewNudges(req: CrewNudgesReq): Promise<CrewRsp> {
  const uid = await needUser()
  await setNudges(uid, req.on === true)
  return crewInfo(today(), uid)
}

/** Posts the crew's result for today as a comment on this post, once a crew, once everyone has played. */
async function routeCrewPost(): Promise<CrewRsp> {
  const uid = await needUser()
  const day = today()
  const postId = context.postId
  if (!postId) throw new HttpError(409, 'Open the daily post to share.')
  if (onDemoDaily())
    throw new HttpError(409, 'This is a demo post, so results stay off it.')
  const r = await claimCrewPost(day, uid)
  if (typeof r === 'string') crewFail(r)
  await reddit
    .submitComment({
      id: postId as `t3_${string}`,
      text: crewResultText(r.name, r.today, r.of, r.streak),
    })
    .catch(err => console.warn(`crew result comment failed: ${err}`))
  return crewInfo(day, uid)
}

/**
 * Posts the asker's result for today as their own comment on this post, once a day. The text
 * is built here from the server's record, so nothing the browser sends ends up in it.
 */
async function routeResultComment(): Promise<ResultCommentRsp> {
  const uid = await needUser()
  const day = today()
  const postId = context.postId
  if (!postId) throw new HttpError(409, 'Open the daily post to share.')
  if (onDemoDaily())
    throw new HttpError(409, 'This is a demo post, so results stay off it.')
  const rec = await getDayRecord(day, uid)
  if (rec.score === undefined || rec.time === undefined)
    throw new HttpError(409, "Finish today's cube first.")
  if (!(await claimComment(day, uid)))
    throw new HttpError(409, "You've already posted today's result.")
  const board = await readBoard(boardKey.day(day), 'Today', uid, 0)
  const text = resultCommentText({
    cubeNo: cubeNumber(day),
    tier: Number(rec.tier ?? 0),
    time: Number(rec.time),
    points: Number(rec.score),
    stars: Number(rec.stars ?? 0),
    rank: board.me?.rank,
    players: board.players,
  })
  try {
    await reddit.submitComment({
      id: postId as `t3_${string}`,
      text,
      runAs: 'USER',
    })
  } catch (err) {
    console.warn(`result comment failed: ${err}`)
    await releaseComment(day, uid)
    throw new HttpError(502, "Reddit didn't take the comment. Try again.")
  }
  return {commented: true}
}

/** Uses today's one retry. The run restarts on the same cube and tier. */
async function routeRetry(): Promise<RetryRsp> {
  const uid = await playId(await needUser())
  const day = today()
  const rec = await getDayRecord(day, uid)
  if (rec.tier === undefined) throw new HttpError(409, 'Press Play first.')
  if (rec.score !== undefined)
    throw new HttpError(409, 'Today is already done.')
  const used = await useRetry(day, uid)
  if (!used) throw new HttpError(409, "You've used today's retry.")
  return {retries: used, penalty: RETRY_MULT}
}

/** Turns the "new cube is out" push notification on or off. */
/** Lets a player switch off (or back on) being featured as the play of the week. */
async function routeFeature(req: FeatureReq): Promise<FeatureRsp> {
  const uid = await needUser()
  if (typeof req?.on !== 'boolean') throw new HttpError(400, 'bad switch')
  await setFeature(uid, req.on)
  return {feature: req.on}
}

/** A weekly top nine post's race. The week comes from the post. */
async function routeRace(): Promise<RaceRsp> {
  if (demoKindOf(context.postData) === 'race')
    return {race: demoRace(today(), context.username)}
  const d = context.postData as
    | {race?: unknown; from?: unknown; final?: unknown}
    | undefined
  const todayPost = (await redis.hGet(DAILY_POSTS, today())) ?? ''
  if (typeof d?.race !== 'string' || typeof d.from !== 'string')
    return {race: undefined, todayPost}
  return {
    race: await weekRace(d.race, d.from, d.final === true, context.userId),
    todayPost,
  }
}

/** A play of the week post's run: the week comes from the post, the run was fixed when it went up. */
async function routeReplay(): Promise<ReplayRsp> {
  const todayPost = (await redis.hGet(DAILY_POSTS, today())) ?? ''
  if (demoKindOf(context.postData) === 'replay')
    return {play: demoPlay(today()), todayPost}
  const week = (context.postData as {play?: unknown} | undefined)?.play
  const play = typeof week === 'string' ? await playOfWeek(week) : undefined
  if (!play) return {play: undefined, todayPost}
  const p = await dayPuzzle(play.day, play.tier)
  return {
    play: {
      name: play.name,
      day: play.day,
      cubeNo: cubeNumber(play.day),
      level: (await dayInfo(play.day)).level,
      tier: play.tier,
      score: play.score,
      time: play.time,
      stars: play.stars,
      wrong: play.wrong,
      log: play.log,
      start: p.start,
      layout: p.layout ?? 'mirror',
    },
    todayPost,
  }
}

/**
 * Posts the week's best run as a replay: an interactive post that plays it back. Players who
 * switched featuring off are skipped, and so are runs without a checked move log. Returns the
 * post's link, or undefined when no run qualifies.
 */
async function postPlayOfWeek(week: string): Promise<string | undefined> {
  const play = await pickPlayOfWeek(week)
  if (!play) return
  await keepPlayOfWeek(week, play)
  const time = clockTime(play.time)
  const post = await reddit.submitCustomPost({
    title: `Nonet · play of the week · u/${play.name} on cube #${cubeNumber(play.day)} · ${play.score.toLocaleString('en-GB')} points`,
    entry: 'replay',
    postData: {play: week},
    textFallback: {
      text: `The week's best run: u/${play.name} scored ${play.score.toLocaleString('en-GB')} on ${shortDate(play.day)} (cube #${cubeNumber(play.day)}) in ${time}. Open the post in the Reddit app or on the new site to watch it played back.`,
    },
  })
  await flairPost(post.id, 'play')
  return post.url
}

// the weekly posts only ever show a week no one can play any more (lastClosedWeek)
async function routeMenuReplayPost(): Promise<UiResponse> {
  const url = await postPlayOfWeek(lastClosedWeek(today()).week)
  return url
    ? {
        showToast: {
          text: 'The play of the week is posted.',
          appearance: 'success',
        },
        navigateTo: url,
      }
    : {
        showToast:
          'No run to show for last week: none with a replay from a player who allows it.',
      }
}

async function routeNotify(req: NotifyReq): Promise<NotifyRsp> {
  const uid = await needUser()
  const r = req.on
    ? await notifications.optInCurrentUser()
    : await notifications.optOutCurrentUser()
  if (!r.success)
    throw new HttpError(502, r.message ?? 'Notifications are unavailable.')
  return {
    notify: await notifications
      .isOptedIn(uid as `t2_${string}`)
      .catch(() => req.on),
  }
}

async function routeJoinSub(): Promise<JoinRsp> {
  await needUser()
  await reddit.subscribeToCurrentSubreddit()
  return {joined: true}
}

async function routeJoinTeam(req: JoinTeamReq): Promise<JoinTeamRsp> {
  const uid = await needUser()
  const e = eventsSwitch.on ? await getEvent(String(req.eventId)) : undefined
  const day = today()
  if (!e || day > e.end) throw new HttpError(404, 'That event is over.')
  try {
    await joinTeam(e, uid, String(req.team))
  } catch {
    throw new HttpError(400, 'No such team.')
  }
  return {event: await eventState(e, day, uid)}
}

async function routeBoard(req: BoardReq): Promise<BoardRsp> {
  const uid = await who()
  const day = today()
  if (onDemoDaily()) return demoBoard(req, uid, day)
  switch (req.kind) {
    case 'day': {
      const d = req.key ?? day
      return {board: await readBoard(boardKey.day(d), d, uid)}
    }
    case 'week': {
      const wk = req.key ?? weekKey(day)
      return {board: await readBoard(boardKey.week(wk), wk, uid)}
    }
    case 'all':
      return {board: await readBoard(boardKey.all, 'All time', uid)}
    case 'event': {
      const e = !eventsSwitch.on
        ? undefined
        : req.key
          ? await getEvent(req.key)
          : await activeEvent(day)
      if (!e) throw new HttpError(404, 'No such event.')
      return {board: await readBoard(boardKey.event(e.id), e.title, uid)}
    }
    default:
      throw new HttpError(400, 'Unknown board.')
  }
}

/**
 * Updates the player's flair after a counted run: their streak, their founder number if they were
 * among the first to play here, and their crew's name when the subreddit turned crew flair on. A
 * failure never stops the score.
 */
async function flairSolve(day: string, uid: string, st: Streak): Promise<void> {
  const sub = context.subredditName
  const name = context.username
  if (!sub || !name) return
  const streaks = await setting('streakFlair')
  const founder = (await setting('founderFlair'))
    ? await claimFounder(uid)
    : undefined
  const crewId = (await setting('crewFlair')) ? await crewOf(uid) : undefined
  const crew = crewId ? (await crewInfo(day, uid)).crew?.name : undefined
  if (!streaks && !crew && !founder) return
  const shown: Streak = streaks ? st : {...st, current: 0, best: 0}
  const wrap = crew
    ? (text: string | undefined): string => crewFlair(crew, text)
    : undefined
  await flairAfterSolve(day, uid, name, sub, shown, wrap, founder).catch(err =>
    console.warn(`flair failed: ${err}`),
  )
}

// ---------- posts ----------

/** A yes/no subreddit setting; on unless a moderator turned it off. */
async function setting(
  name:
    | 'autoPost'
    | 'pinPosts'
    | 'streakFlair'
    | 'crewFlair'
    | 'founderFlair'
    | 'postFlair'
    | 'playPost',
): Promise<boolean> {
  const v = await settings.get<boolean>(name).catch(() => undefined)
  // crew flair is opt-in; the rest are on unless a moderator turned them off
  return name === 'crewFlair' ? v === true : v !== false
}

/** The app's post flairs, so players can filter the subreddit by kind of post. */
export const POST_FLAIRS = {
  daily: {text: 'Daily cube', backgroundColor: '#f5c12e', textColor: 'dark'},
  week: {
    text: 'Weekly top nine',
    backgroundColor: '#121316',
    textColor: 'light',
  },
  event: {
    text: 'Event results',
    backgroundColor: '#121316',
    textColor: 'light',
  },
  play: {
    text: 'Play of the week',
    backgroundColor: '#121316',
    textColor: 'light',
  },
} as const
const postFlairKey = 'postFlair'

/**
 * The id of one of the app's post flair templates: a mod-only template the app makes the first
 * time, so it shows in the subreddit's flair filter. `fresh` looks it up again instead of
 * trusting the saved id.
 */
async function postFlairId(
  sub: string,
  kind: keyof typeof POST_FLAIRS,
  fresh = false,
): Promise<string> {
  const f = POST_FLAIRS[kind]
  const saved = fresh ? undefined : await redis.hGet(postFlairKey, kind)
  if (saved) return saved
  const all = await reddit.getPostFlairTemplates(sub)
  const id =
    all.find(t => t.text === f.text)?.id ??
    (
      await reddit.createPostFlairTemplate({
        subredditName: sub,
        ...f,
        modOnly: true,
      })
    ).id
  await redis.hSet(postFlairKey, {[kind]: id})
  return id
}

/** Tags one of the app's posts with its post flair, if the subreddit wants that. */
async function flairPost(
  postId: string,
  kind: keyof typeof POST_FLAIRS,
): Promise<void> {
  const sub = context.subredditName
  if (!sub || !(await setting('postFlair'))) return
  try {
    await reddit.setPostFlair({
      subredditName: sub,
      postId: postId as `t3_${string}`,
      flairTemplateId: await postFlairId(sub, kind),
    })
  } catch (err) {
    // a template a mod deleted: forget it, so the next post makes it again
    await redis.hDel(postFlairKey, [kind])
    console.warn(`post flair failed: ${err}`)
  }
}

/**
 * Adds or updates the sidebar widgets: a button to the Nonet wiki, and when post flair is on, a
 * list of the app's post flairs that filters the subreddit by each.
 */
async function writeWidgets(): Promise<void> {
  const sub = context.subredditName
  if (!sub) return
  const specs: Parameters<typeof syncWidgets>[1] = [['wiki', wikiWidget(sub)]]
  if (await setting('postFlair')) {
    const kinds = Object.keys(POST_FLAIRS) as (keyof typeof POST_FLAIRS)[]
    await Promise.all(kinds.map(k => postFlairId(sub, k, true)))
      .then(ids => specs.push(['flair', flairWidget(sub, ids)]))
      .catch(err => console.warn(`flair widget failed: ${err}`))
  }
  await syncWidgets(sub, specs).catch(err =>
    console.warn(`widgets failed: ${err}`),
  )
}

/** Pins a post as a community highlight, if the subreddit wants that. */
async function pin(
  post: {sticky(position?: 1 | 2): Promise<void>},
  slot: 1 | 2,
): Promise<void> {
  if (!(await setting('pinPosts'))) return
  await post.sticky(slot).catch(err => console.warn(`pin failed: ${err}`))
}

export function dailyTitle(day: string, e: GameEvent | undefined): string {
  const date = shortDate(day)
  if (e?.postTitle) return `${e.postTitle} · ${date}`
  if (e) return `Nonet · ${e.title} · ${date}`
  return `Nonet: today's cube · ${date}`
}

async function postDaily(day: string): Promise<{url: string; id: string}> {
  const e = await activeEvent(day)
  const post = await reddit.submitCustomPost({
    title: dailyTitle(day, e),
    postData: {day},
  })
  await redis.hSet(DAILY_POSTS, {[day]: post.id})
  await flairPost(post.id, 'daily')
  await pin(post, 1)
  return {url: post.url, id: post.id}
}

/** Tells everyone who opted in that today's cube is out, linking to its post. */
async function notifyNewCube(day: string, post: {id: string}): Promise<void> {
  const n = cubeNumber(day)
  let after: string | undefined
  for (let page = 0; page < 50; page++) {
    const list = await notifications
      .listOptedInUsers({limit: 1000, after})
      .catch(() => undefined)
    if (!list?.userIds.length) return
    await notifications
      .enqueue({
        title: `Nonet #${n} is out`,
        body: 'A new cube is ready. Keep your streak going.',
        recipients: list.userIds.map(userId => ({
          userId: userId as `t2_${string}`,
          link: post.id as `t3_${string}`,
          data: {},
        })),
      })
      .catch(err => console.warn(`notify failed: ${err}`))
    if (!list.next) return
    after = list.next
  }
}

/** Claims a once-only job, such as today's post. True for the first caller. */
async function claim(what: string, id: string): Promise<boolean> {
  return (await redis.hSetNX(`once:${what}`, id, '1')) === 1
}

/** Gives a claim back after the job failed, so the next run tries again. */
async function unclaim(what: string, id: string): Promise<void> {
  await redis.hDel(`once:${what}`, [id])
}

/**
 * Runs a once-only job. A job that throws gives its claim back and is logged, so the next cron
 * run tries again. True when the job has run, now or before.
 */
async function runOnce(
  what: string,
  id: string,
  job: () => Promise<unknown>,
): Promise<boolean> {
  if (!(await claim(what, id))) return true
  try {
    await job()
    return true
  } catch (err) {
    await unclaim(what, id)
    console.warn(`${what} ${id} failed: ${err}`)
    return false
  }
}

async function routeMenuNewPost(): Promise<UiResponse> {
  const day = today()
  await ensureDay(day)
  const {url} = await postDaily(day)
  await claim('post', day)
  return {
    showToast: {text: "Today's cube is posted.", appearance: 'success'},
    navigateTo: url,
  }
}

async function routeAppInstall(): Promise<TriggerResponse> {
  const day = today()
  await ensureDay(day)
  if (await claim('post', day)) await postDaily(day)
  await writeWiki(day).catch(err => console.warn(`wiki failed: ${err}`))
  await writeWidgets()
  return {}
}

async function writeWiki(day: string): Promise<string | undefined> {
  const sub = context.subredditName
  if (!sub) return
  await publishWiki(
    day,
    sub,
    await setting('streakFlair'),
    await setting('founderFlair'),
    await redis.hGet(DAILY_POSTS, day),
  )
  return wikiUrl(sub)
}

function boardText(b: Board): string {
  if (!b.top.length) return 'Nobody played.'
  return b.top
    .map(r => `${r.rank}. u/${r.name} · ${r.score.toLocaleString('en-GB')}`)
    .join('\n\n')
}

export function crewsText(
  crews: {name: string; points: number; members: string[]}[],
): string {
  if (!crews.length) return ''
  const rows = crews
    .map((c, i) => crewRowText(i + 1, c.name, c.points, c.members))
    .join('\n\n')
  return `The top crews:\n\n${rows}`
}

/**
 * The week's top nine and its solve of the week, pinned second. `final` is a week that has closed,
 * which is all this posts now; an empty week so far is posted by postEmptyWeek. Returns the post's
 * link, or undefined when nobody played that week and nothing was posted.
 */
async function postWeekResults(
  week: string,
  from: string,
  final: boolean,
): Promise<string | undefined> {
  const b = await readBoard(boardKey.week(week), week, undefined)
  // a week nobody played isn't posted: an empty board in the feed only says the game is quiet
  if (!b.players) {
    console.log(`week ${week}: nobody played, so no weekly top nine post`)
    return
  }
  const spot = await getSpot(week)
  const crews = crewsText(await topCrews(week, BOARD_TOP))
  const sub = context.subredditName
  const text = [
    `The week's top nine${final ? '' : ' so far'}, from ${b.players.toLocaleString('en-GB')} players.`,
    boardText(b),
    crews,
    spot ? `**Solve of the week.** ${spotText(spot)}` : '',
    final
      ? "A new week starts today. Every day's cube adds to your total."
      : 'The week ends Sunday at midnight Pacific time.',
    sub
      ? `Rules, records and past weeks are on [the Nonet wiki](${wikiUrl(sub)}).`
      : '',
  ]
  // an interactive post that plays the week back; old Reddit and other apps show the text
  const post = await reddit.submitCustomPost({
    title: `Nonet · weekly top nine${final ? '' : ' so far'} · week of ${shortDate(from)}`,
    entry: 'race',
    postData: {race: week, from, final},
    textFallback: {text: text.filter(Boolean).join('\n\n')},
  })
  await flairPost(post.id, 'week')
  await pin(post, 2)
  return post.url
}

/**
 * Midweek, when nobody has played this week yet: a week-so-far top nine post, which shows "The
 * board is waiting." and a Play button until someone plays, then the live board. Returns the
 * post's link, or undefined when someone has played and nothing was posted.
 */
async function postEmptyWeek(
  week: string,
  from: string,
): Promise<string | undefined> {
  const b = await readBoard(boardKey.week(week), week, undefined)
  if (b.players) return
  const sub = context.subredditName
  const text = [
    "Nobody has made this week's top nine yet. Play today's cube and you're on it.",
    'The week ends Sunday at midnight Pacific time.',
    sub
      ? `Rules, records and past weeks are on [the Nonet wiki](${wikiUrl(sub)}).`
      : '',
  ]
  const post = await reddit.submitCustomPost({
    title: `Nonet · the weekly top nine is waiting · week of ${shortDate(from)}`,
    entry: 'race',
    postData: {race: week, from, final: false},
    textFallback: {text: text.filter(Boolean).join('\n\n')},
  })
  await flairPost(post.id, 'week')
  return post.url
}

async function postEventResults(e: GameEvent): Promise<void> {
  const st = await eventState(e, e.end, undefined)
  const per = e.teamScoring === 'avg' ? ' a player' : ''
  const teams = st.teams.length
    ? `${st.teams
        .map(
          t =>
            `${t.rank}. ${t.team.name} · ${t.score.toLocaleString('en-GB')}${per} (${t.players} players)`,
        )
        .join('\n\n')}\n\n`
    : ''
  const post = await reddit.submitPost({
    title: `Nonet · ${e.title}: results`,
    text: `${e.tagline ? `${e.tagline}\n\n` : ''}${teams}Top players:\n\n${boardText(st.board)}`,
  })
  await flairPost(post.id, 'event')
}

async function routeMenuWeekPost(): Promise<UiResponse> {
  const {week, from} = lastClosedWeek(today())
  const url = await postWeekResults(week, from, true)
  if (!url)
    return {
      showToast: "Nobody played last week, so there's no board to post.",
    }
  return {
    showToast: {text: "Last week's board is posted.", appearance: 'success'},
    navigateTo: url,
  }
}

/** Sends the mod who asked a private message with the stored cubes. Players never see it. */
async function routeMenuCubes(): Promise<UiResponse> {
  const name = context.username
  if (!name) return {showToast: 'Log in to get the cube list.'}
  try {
    await reddit.sendPrivateMessage({to: name, ...(await cubeList())})
    return {
      showToast: {
        text: 'Sent: check your Reddit messages.',
        appearance: 'success',
      },
    }
  } catch (err) {
    console.warn(`cube list failed: ${err}`)
    return {showToast: "The cube list couldn't be sent."}
  }
}

/** Demo mode also shows the game as a new player would see it, for the same hour. */
const tryNewKey = (uid: string): string => `trynew:${uid}`

/**
 * When demo mode started for this player, or undefined when it is off. While it is on they
 * play today's cube as a new player: on a day record of its own, apart from their real one,
 * so their real score, streak and the boards are left alone.
 */
async function asNewSince(
  uid: string | undefined,
): Promise<number | undefined> {
  if (!uid) return
  const v = await redis.get(tryNewKey(uid))
  if (!v) return
  return Number(v) || 1
}
/** The id today's run is kept under: the demo copy while demo mode is on. */
const runId = (uid: string, asNew: number | undefined): string =>
  asNew ? `demo-new:${uid}` : uid

/** The asker as demo mode needs them: their name, and their real scores today and this week. */
async function demoMe(
  uid: string,
  day: string,
  score: number | undefined,
): Promise<DemoMe> {
  // on a demo post the asker is a regular: the earlier days of their week are made up too
  if (onDemoDaily())
    return {
      id: uid,
      name: context.username ?? 'you',
      day,
      score,
      week: DEMO_WEEK + (score ?? 0),
      post: true,
    }
  const week = await redis.zScore(boardKey.week(weekKey(day)), uid)
  return {
    id: uid,
    name: context.username ?? 'you',
    day,
    score,
    week: week === undefined ? undefined : Math.round(week),
  }
}

/** What demo mode replaces in today's response: the boards, crew, challenges and the day's numbers. */
async function demoView(uid: string, day: string, score: number | undefined) {
  const shown = await demoDaily(await demoMe(uid, day, score))
  return shown ? {...shown, stats: DEMO_STATS} : undefined
}

/** A crew or challenge request answered from the asker's demo copy, when demo mode is on. */
async function demo(
  endpoint: Endpoint,
  body: unknown,
): Promise<AnyRsp | undefined> {
  const uid = context.userId
  if (!uid) return
  const day = today()
  const id = await playId(uid)
  const me = await demoMe(uid, day, (await getMyDay(day, id)).score)
  return (await demoRoute(endpoint, body, me)) as AnyRsp | undefined
}

/** A moderator sees the post busy with sample players for an hour. */
async function routeMenuDemo(): Promise<UiResponse> {
  const uid = await who()
  if (!uid) return {showToast: 'Log in to turn on demo mode.'}
  const day = today()
  await startDemo(uid, day, undefined)
  // a fresh start each time: the demo copy of today's run is cleared
  await clearDay(day, runId(uid, 1))
  await redis.set(tryNewKey(uid), String(Date.now()), {
    expiration: new Date(Date.now() + DEMO_SECONDS * 1000),
  })
  const post = await redis.hGet(DAILY_POSTS, day)
  const sub = context.subredditName
  return {
    showToast: {
      text: 'Demo mode is on for an hour: you start as a new player, with sample boards, a crew invite and challenges. Only you see it.',
      appearance: 'success',
    },
    ...(post && sub
      ? {
          navigateTo: `https://www.reddit.com/r/${sub}/comments/${post.replace(/^t3_/, '')}/`,
        }
      : {}),
  }
}

async function routeMenuWiki(): Promise<UiResponse> {
  try {
    const url = await writeWiki(today())
    // the sidebar's wiki button and flair list; failures are logged, the wiki is what matters here
    await writeWidgets()
    return {
      showToast: {
        text: 'The Nonet wiki page is up to date.',
        appearance: 'success',
      },
      ...(url ? {navigateTo: url} : {}),
    }
  } catch (err) {
    console.warn(`wiki failed: ${err}`)
    return {
      showToast: "The wiki couldn't be written. Check the app can edit it.",
    }
  }
}

/** The day of the week (Monday is 1) for the empty-week post: Thursday. */
const MIDWEEK_DAY = 4

/**
 * Runs just after midnight Pacific (the cron fires at 07:01 and 08:01 UTC to cover summer
 * time, and the once-only claims make the second run a no-op): makes today's and tomorrow's cubes,
 * moves lapsed streak flair to best, posts today's cube, and on the right days posts week and
 * event results. On Mondays it also saves last week's records and rewrites the wiki, and on
 * Thursdays it posts the weekly top nine so far if nobody has played yet that week.
 */
export async function runDaily(): Promise<void> {
  const day = today()
  await ensureDay(day)
  await ensureDay(addDays(day, 1))
  const sub = context.subredditName
  if (sub && (await setting('streakFlair')))
    await lapseFlair(day, sub, await setting('founderFlair')).catch(err =>
      console.warn(`flair failed: ${err}`),
    )
  const auto = await setting('autoPost')
  if (auto && (await claim('post', day))) {
    // a failed post gives the claim back, so the second cron run an hour later tries again
    const made = await postDaily(day).catch(async err => {
      await unclaim('post', day)
      console.warn(`daily post failed: ${err}`)
      return undefined
    })
    if (made)
      await notifyNewCube(day, made).catch(err =>
        console.warn(`notify failed: ${err}`),
      )
  }
  const yesterday = addDays(day, -1)
  const lastWeek = weekKey(yesterday)
  // each Monday job has its own claim, so one failure doesn't stop the others, and the second
  // cron run retries only what failed
  if (weekday(day) === 1) {
    const from = addDays(day, -7)
    const saved = await runOnce('week', lastWeek, () =>
      saveWeek(lastWeek, from),
    )
    if (saved && auto) {
      await runOnce('weekPost', lastWeek, () =>
        postWeekResults(lastWeek, from, true),
      )
      if (await setting('playPost'))
        await runOnce('playPost', lastWeek, () => postPlayOfWeek(lastWeek))
    }
    await runOnce('wiki', day, () => writeWiki(day))
  }
  // Thursday: if nobody has played since Monday, a week-so-far post invites them to
  if (auto && weekday(day) === MIDWEEK_DAY) {
    const week = weekKey(day)
    await runOnce('midweekPost', week, () =>
      postEmptyWeek(week, addDays(day, 1 - MIDWEEK_DAY)),
    )
  }
  if (!auto) return
  if (!eventsSwitch.on) return
  for (const e of await listEvents())
    if (e.end === yesterday)
      await runOnce('event', e.id, () => postEventResults(e))
}

// ---------- moderator tools ----------

const NEW_EVENT_FORM = 'newEvent'
const END_EVENT_FORM = 'endEvent'

function routeMenuNewEvent(): UiResponse {
  const day = today()
  return {
    showForm: {
      name: NEW_EVENT_FORM,
      form: {
        title: 'New Nonet event',
        description:
          'An event has its own board for its dates. Add teams to make it side against side: each player picks a side once, and their points count for it.',
        acceptLabel: 'Create event',
        fields: [
          {type: 'string', name: 'title', label: 'Title', required: true},
          {
            type: 'string',
            name: 'tagline',
            label: 'Tagline',
            helpText: 'One line shown under the title.',
          },
          {
            type: 'string',
            name: 'start',
            label: 'First day (Pacific)',
            defaultValue: day,
            helpText: 'Year-month-day, like 2027-02-07.',
          },
          {
            type: 'string',
            name: 'end',
            label: 'Last day (Pacific)',
            defaultValue: addDays(day, 6),
          },
          {
            type: 'paragraph',
            name: 'teams',
            label: 'Teams',
            helpText:
              'One per line, with an optional colour: "Chiefs #E31837". Leave empty for a solo event.',
          },
          {
            type: 'select',
            name: 'teamScoring',
            label: 'Rank teams by',
            options: [
              {
                label: 'Average points a player (fair to smaller sides)',
                value: 'avg',
              },
              {label: 'Total points (rewards bringing fans)', value: 'sum'},
            ],
            defaultValue: ['avg'],
          },
          {
            type: 'string',
            name: 'accent',
            label: 'Accent colour',
            helpText: 'A hex colour for the event look, like #d50a0a.',
          },
          {
            type: 'number',
            name: 'bonusMult',
            label: 'Event points multiplier',
            defaultValue: 1,
            helpText: '1 is normal. 2 doubles points on the event board.',
          },
          {
            type: 'string',
            name: 'postTitle',
            label: 'Daily post title during the event',
            helpText: 'Optional. The date is added on the end.',
          },
        ],
      },
    },
  }
}

function formValues(body: unknown): Record<string, unknown> {
  const b = (body ?? {}) as Record<string, unknown>
  const inner = b.values
  return inner && typeof inner === 'object'
    ? (inner as Record<string, unknown>)
    : b
}

async function routeFormNewEvent(body: unknown): Promise<UiResponse> {
  const made = eventFromForm(formValues(body) as EventForm, today())
  if (typeof made === 'string')
    return {showToast: {text: made, appearance: 'neutral'}}
  await saveEvent(made)
  const sides = made.teams.length
    ? ` ${made.teams.map(t => t.name).join(' v ')}.`
    : ''
  return {
    showToast: {
      text: `${made.title} runs ${made.start} to ${made.end}.${sides}`,
      appearance: 'success',
    },
  }
}

async function routeMenuEndEvent(): Promise<UiResponse> {
  const day = today()
  const open = (await listEvents()).filter(e => e.end >= day)
  if (!open.length) return {showToast: 'No running or planned events.'}
  return {
    showForm: {
      name: END_EVENT_FORM,
      form: {
        title: 'End an event',
        description:
          'Ending makes today its last day. Its board stays, and the results post goes up tomorrow.',
        acceptLabel: 'End event',
        fields: [
          {
            type: 'select',
            name: 'id',
            label: 'Event',
            required: true,
            options: open.map(e => ({
              label: `${e.title} (${e.start} to ${e.end})`,
              value: e.id,
            })),
          },
        ],
      },
    },
  }
}

async function routeFormEndEvent(body: unknown): Promise<UiResponse> {
  const v = formValues(body)
  const id = Array.isArray(v.id) ? String(v.id[0]) : String(v.id ?? '')
  const ok = await endEvent(id, today())
  return {
    showToast: ok
      ? {text: 'The event ends today.', appearance: 'success'}
      : 'That event was not found.',
  }
}

// ---------- http ----------

async function readJson<T>(reqMsg: IncomingMessage): Promise<T> {
  const chunks: Uint8Array[] = []
  reqMsg.on('data', chunk => chunks.push(chunk))
  await once(reqMsg, 'end')
  const text = `${Buffer.concat(chunks)}`
  if (!text) return {} as T
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw new HttpError(400, 'bad JSON')
  }
  // every request body is an object; null, a list or a bare value is never one we sent
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new HttpError(400, 'bad request')
  return body as T
}

function writeJson<T extends PartialJsonValue>(
  status: number,
  json: Readonly<T>,
  rsp: ServerResponse,
): void {
  const body = JSON.stringify(json)
  const len = Buffer.byteLength(body)
  rsp.writeHead(status, {
    'Content-Length': len,
    'Content-Type': 'application/json',
  })
  rsp.end(body)
}

// ---------- demo posts ----------

/** True on a demo daily post (demoposts.ts): every viewer sees the sample, as a regular. */
const onDemoDaily = (): boolean => demoKindOf(context.postData) === 'daily'

/** The id a run on a demo daily post is kept under, apart from the player's real run. */
const demoPostRun = (uid: string): string => `demo-post:${uid}`

/** The id the asker's run today is kept under: their own, or a demo copy. */
async function playId(uid: string): Promise<string> {
  if (onDemoDaily()) return demoPostRun(uid)
  return runId(uid, await asNewSince(uid))
}

/** A regular's week before today, on a demo post. */
const DEMO_WEEK = 4815

/** A regular's streak on a demo post: twelve days, and thirteen once today is done. */
const demoStreak = (score: number | undefined): Streak =>
  score === undefined
    ? {current: 12, best: 19, played: 41}
    : {current: 13, best: 19, played: 42}

/** The sample boards for a logged-out viewer of a demo post. */
const NO_ONE = {name: '', today: undefined, week: undefined}

/** A board asked for on a demo daily post: the sample one, never a real one. */
async function demoBoard(
  req: BoardReq,
  uid: string | undefined,
  day: string,
): Promise<BoardRsp> {
  const me = uid
    ? await demoMe(uid, day, (await getMyDay(day, demoPostRun(uid))).score)
    : undefined
  const b = demoBoards(
    day,
    me ? {name: me.name, today: me.score, week: me.week} : NO_ONE,
  )
  switch (req.kind) {
    case 'day':
      return {board: b.day}
    case 'week':
      return {board: b.week}
    case 'all':
      return {
        board: demoAllBoard(day, {name: me?.name ?? '', score: me?.week}),
      }
    default:
      throw new HttpError(404, 'No such board on a demo post.')
  }
}

const DEMO_TITLES: Record<DemoKind, (day: string) => string> = {
  daily: day =>
    `Nonet demo · today's cube with sample players · ${shortDate(day)}`,
  race: day =>
    `Nonet demo · weekly top nine · week of ${shortDate(lastWeekFrom(day))}`,
  replay: () => 'Nonet demo · play of the week',
}

/**
 * Posts a demo of one kind of post, full of sample players, for a review or screenshots. It
 * isn't pinned, flaired or listed as the day's post, and nothing real is written for it.
 */
async function routeMenuDemoPost(kind: DemoKind): Promise<UiResponse> {
  const day = today()
  if (kind === 'daily') await ensureDay(day)
  const post = await reddit.submitCustomPost({
    title: DEMO_TITLES[kind](day),
    ...(kind === 'daily' ? {} : {entry: kind}),
    postData: {demo: kind},
    textFallback: {
      text: 'A Nonet demo post with sample players. Open it in the Reddit app or on the new site.',
    },
  })
  await noteDemoPost(post.id, kind)
  return {
    showToast: {
      text: 'The demo post is up. "Nonet demo: remove the demo posts" takes it down.',
      appearance: 'success',
    },
    navigateTo: post.url,
  }
}

/** Deletes every demo post. One that can't be deleted stays on the list, to try again. */
async function routeMenuDemoClear(): Promise<UiResponse> {
  const ids = await demoPosts()
  if (!ids.length) return {showToast: 'There are no demo posts to remove.'}
  const gone: string[] = []
  for (const id of ids) {
    try {
      const post = await reddit.getPostById(id as `t3_${string}`)
      await post.delete()
      gone.push(id)
    } catch (err) {
      console.warn(`demo post ${id} not removed: ${err}`)
    }
  }
  await forgetDemoPosts(gone)
  const left = ids.length - gone.length
  return {
    showToast: {
      text: `Removed ${gone.length} demo post${gone.length === 1 ? '' : 's'}.${left ? ` ${left} couldn't be removed; try again.` : ''}`,
      appearance: left ? 'neutral' : 'success',
    },
  }
}
