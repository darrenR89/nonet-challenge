// Nonet: rendering, input, stages and scoring.
import {F,k3,key,cells,idx,faceOfNormal,axisOf,groups,lines,N,peers,lineIdxOf,ringOf,ringCells,isOverlap,shuffle,solveCount,rotV,rotCell,turnArr,randomTurn,TIERS,sameLayer,makePuzzle,singlesOrder,PRACTICE,setLayout} from '../../shared/model.js';
import {helpsAt} from '../../shared/difficulty.ts';
import './style.css';
import {makeTransitions} from './transitions.js';
import {makeRoom} from './room.js';
import {getDaily,startDay,sendScore,joinTeam,useRetry,setNotify,setFeature,joinSub,postResult,lastError,lastStatus} from '../api.ts';
import {resultCommentText} from '../../shared/result.ts';
import {code as logCode} from '../../shared/replay.ts';
import {journey} from '../journey.ts';
import {music} from '../music.ts';
import {digitSVG} from '../digits.ts';
import {duelsHTML,wireDuels,splashDuelsHTML,wireAnswers} from '../duels.ts';
import {crewTitle,crewSummary,crewButton,crewShareLine,crewCard,crewPanelHTML,wireCrew} from '../crew.ts';
import {context,exitExpandedMode,navigateTo,navigateToPost,showLoginPrompt,showShareSheet} from '@devvit/web/client';
import {renderCard,shareImage,saveImage,postUrl,shareText} from '../share.ts';
import {celebrate,PARTY} from '../confetti.ts';
import {RETRY_MULT} from '../../shared/api.ts';
import {scoreRun,dayKey,msUntilNextDay,levelOf,multOf,maxTurns,tierAllowed,LEVEL_NAMES,kanjiNo} from '../../shared/scoring.ts';

// digits are drawn in cells, 3 wide and 5 tall, like the wordmark (shared with the replay)

let lc=0,lastStage=0,flashT=0; // which overlapping line is shown when a square is tapped again
const cubeEl=document.getElementById('cube');
const stickers=cells.map(()=>[]);const faceEls=[];
F.forEach((f,fi)=>{
  const el=document.createElement('div');el.className='face';el.style.transform=f.t;
  const n=f.map(1,1);
  for(let j=0;j<3;j++)for(let i=0;i<3;i++){
    const ci=idx.get(key(n,f.map(i,j)));const s=document.createElement('div');
    s.className='st';s.dataset.i=i;s.dataset.j=j;s.style.left=(i*60+5)+'px';s.style.top=(j*60+5)+'px';s.style.background='var(--shade)';s.dataset.c=ci;s.dataset.f=fi;el.appendChild(s);stickers[ci].push(s);
  }
  cubeEl.appendChild(el);faceEls.push(el);
});
// a solid core just inside the faces, with square corners, so the rounded faces leave no gap where three meet.
// It comes after the faces, so .face:nth-child still counts faces only.
F.forEach(f=>{const c=document.createElement('div');c.className='core';c.style.transform=f.t.replace('translateZ(var(--h))','translateZ(calc(var(--h) - 4px))');cubeEl.appendChild(c)});
// the cube scales with its area; on the shortest phones it may go down to 45% so it never runs under the controls
// helps a run gets: today's number from the server (the subreddit's settings), else the level's default
const helpsMax=()=>tier!==PRACTICE&&typeof D?.helps==='number'?D.helps:helpsAt(P?.level??level);
let scaleK=1;const setH=()=>{const st=document.getElementById('stage');scaleK=Math.max(.45,Math.min(1.7,Math.min(st.clientWidth,st.clientHeight)/290));apply()};
const $=id=>document.getElementById(id);

// ---------- state ----------
let tier=1,P,vals,locked,pm,sel=-1,selFace=-1,hintCell=-1,stage=1,turns=0,playerMoves=[],moveLog=[],hintsLeft=3,hintsUsed=0,hintArrow=null;
let stars=new Set(),starWon=new Set(),regularLocked=false;
// each face's squares, to buzz when a face is finished
const faceOfCell=i=>faceOfNormal.get(k3(cells[i].n));
const faceCells=F.map((_,fi)=>cells.map((_,i)=>i).filter(i=>faceOfCell(i)===fi));
let flatOn=false; // the flattened net is showing
let hold=false; // the clock is held during the intro animation and countdown
let t0=0,t1=0,t2=0,wrong=0,blanks=0,penMode=false,gaveUp=false,aligned=false;
const alignMemo=new Map();
const clueGrid=()=>vals.map((v,i)=>locked[i]?v:0);
function computeAligned(){const g=clueGrid(),k=g.join();if(!alignMemo.has(k))alignMemo.set(k,solveCount(g,1,60000)[0]>0);return alignMemo.get(k)}
// an unscored cube: random, made here, never sent
// (if today's cube arrives first, it wins: the stand-in is dropped)
function newGame(){daily=false;$('status').textContent='Building a cube…';setTimeout(()=>{if(daily)return;P=makePuzzle(tier,level);restart();splashReady()},20)}
// Practice is a guided walkthrough, outside the day: one turn to undo, then a half-filled cube
const isPrac=()=>!!P&&P.tier===PRACTICE;
// ---------- today's cube, from the server ----------
// Everyone gets the same cube each day. How far it's turned is picked once a day:
// pressing Play sets it until tomorrow (Practice sits outside the board).
// With no server or no login the game still plays, unscored, on a cube made here.
let D=null,online=false,daily=false,sent=false,tkUsed=false;
// guest: the server answered but there's no Reddit account. Guests play today's cube like everyone,
// and at the end are asked to sign up to save the run; it's kept here and claimed after the reload.
let guest=false,guestId=null;
const PENDING='nonet-pending';
const readPending=()=>{try{const v=JSON.parse(localStorage.getItem(PENDING)||'null');return v&&v.day===today?v:null}catch(e){return null}};
const clearPending=()=>{try{localStorage.removeItem(PENDING)}catch(e){}};
// a finished run that hasn't reached the server yet: kept until it lands, so a dropped connection doesn't lose it
const UNSENT='nonet-unsent';
const readUnsent=()=>{try{const v=JSON.parse(localStorage.getItem(UNSENT)||'null');return v&&v.day===today?v:null}catch(e){return null}};
const keepUnsent=req=>{try{localStorage.setItem(UNSENT,JSON.stringify(req))}catch(e){}};
const clearUnsent=()=>{try{localStorage.removeItem(UNSENT)}catch(e){}};
// sends a run, trying twice more after a short wait when the server can't be reached or fails;
// a refusal (4xx) is final. Returns the response, or null with lastError and lastStatus set
async function sendWithRetry(req){
  for(let i=0;i<3;i++){
    if(i)await new Promise(r=>setTimeout(r,i===1?1500:4000));
    const r=await sendScore(req,journey.id());
    if(r)return r;
    if(lastStatus>=400&&lastStatus<500&&lastStatus!==429)return null}
  return null}
let paused=false,pausedAt=0,retries=0,lastScore=null;
let today=dayKey();
let twistDay=null;
// today's fill difficulty: 0 Easy, 1 Medium, 2 Hard. The server sends it; offline it comes from the week's shuffle
let level=levelOf(today);
const offlineTwist=()=>{try{const v=JSON.parse(localStorage.getItem('nonet-twist')||'null');if(v&&v.d===today&&tierAllowed(level,v.t))return v.t}catch(e){}return null};
function lockTwist(t){twistDay=t;if(!online){try{localStorage.setItem('nonet-twist',JSON.stringify({d:today,t}))}catch(e){}}applyTwistLock()}
// opens today's cube at tier t: the server locks the tier for the day and sends its cube
async function playDaily(t){
  if(!online&&!guest){lockTwist(t);tier=t;newGame();return}
  $('status').textContent='Getting today\'s cube…';
  const r=await startDay({tier:t});
  if(!r){tier=t;newGame();setTimeout(()=>{$('status').textContent=(lastError||'Could not reach the server.')+' This cube is unscored.'},40);return}
  tier=r.tier;lockTwist(r.tier);P=r.puzzle;daily=true;sent=false;guestId=r.guest||null;
  document.querySelectorAll('#tierSeg button').forEach(x=>x.setAttribute('aria-pressed',+x.dataset.t===tier));
  restart();
}
// today's cube as you left it: every square filled and locked, the clock off. Nothing is sent.
function showSolvedDay(){P=D.puzzle;daily=true;sent=true;tier=P.tier;restart();vals=P.sol.slice();locked=vals.map(Boolean);stage=3;sel=-1;render();updateRunButtons();
  const b=$('showRes');b.textContent='Back to today';b.hidden=false}
async function loadDaily(){
  const r=await getDaily();
  if(r&&r.loggedIn){D=r;online=true;today=r.day;level=r.level??levelOf(today);twistDay=r.my.tier??null;retries=r.my.retries||0}
  else if(r){D=r;guest=true;online=false;today=r.day;level=r.level??levelOf(today);twistDay=offlineTwist()}
  else{online=false;level=levelOf(today);twistDay=offlineTwist()}
  if(online){void claimPending(r);void claimUnsent(r)}
  if(D&&D.asNew)asNewOnce(D.asNew);
  if(!tierAllowed(level,tier)&&tier!==PRACTICE)tier=Math.min(1,maxTurns(level));
  // a first visit starts on 0 turns, just the fill-in, so the first scored cube teaches one thing at a time
  if(twistDay===null&&!(D&&D.streak&&D.streak.played))tier=0;
  if(twistDay!==null)tier=twistDay;
  applyTwistLock();
  // locked in earlier today: today's cube waits behind the start screen, paused,
  // and picks up where you left it if this device saved a run
  if(online&&r.puzzle){if(r.my.score!==undefined)showSolvedDay();else{P=r.puzzle;daily=true;sent=false;restart();restoreRun();pauseNow()}}
  renderSplashExtras();splashTwist();openFromCard();
  $('spPlay').disabled=false;$('splash').classList.remove('is-loading');
  journey.ready();
}
function applyTwistLock(){
  const lk=twistDay!==null;
  // Hard days stop at 2 turns; each button shows today's multiplier for its turns
  document.querySelectorAll('#spTwists button').forEach(x=>{const t=+x.dataset.t;x.hidden=!tierAllowed(level,t);x.disabled=lk&&t!==twistDay;x.querySelector('b').textContent=`×${multOf(level,t)}`});
  document.querySelectorAll('#tierSeg button').forEach(x=>{const t=+x.dataset.t;x.hidden=t!==PRACTICE&&!tierAllowed(level,t);x.disabled=lk&&t!==twistDay&&t!==PRACTICE;x.setAttribute('aria-pressed',t===tier)});
}
// splash: your place on this week's board. One cube a day; more turns, bigger multiplier; the top nine go up each Monday.
let splashUp=true;
const ord=n=>n+(n%100>10&&n%100<14?'th':['th','st','nd','rd'][n%10]||'th');
const num=n=>Math.round(n).toLocaleString('en-GB');
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[c]);
// the start screen, and the pause screen: a cover read from the right. The spine has the cube number and date;
// the issue box has the number, the most a run can score today and the difficulty; the Play block picks the rotations.
const longDate=d=>new Date(d+'T00:00:00Z').toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
const rotName=t=>`${t} turn${t===1?'':'s'}`;
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'],WDAYS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
// the most a run can score today: every point on offer at the most rotations, all three ★
const maxScore=lv=>{const t=maxTurns(lv);return scoreRun(lv,t,{turns:t,t1:0,t2:0,blanks:1,wrong:0,hintsUsed:0,starsWon:3}).total};
function splashTwist(){
  const d=new Date(today+'T12:00:00Z');
  $('spDate').innerHTML=`${WDAYS[d.getUTCDay()]} <span class="cv-dm"><span class="cv-tcy">${d.getUTCDate()}</span> ${MONTHS[d.getUTCMonth()]}</span> <span class="cv-yr">${d.getUTCFullYear()}</span>`;
  $('spNo').textContent=D?String(D.cubeNo):'–';
  $('spKanji').replaceChildren(...[...(D?kanjiNo(D.cubeNo):'〇〇〇')].map(c=>{const s=document.createElement('span');s.textContent=c;return s}));
  $('spLevel').textContent=LEVEL_NAMES[level];$('cvLevel').textContent=LEVEL_NAMES[level];
  for(const id of ['spPips','cvPips'])$(id).querySelectorAll('i').forEach((x,k)=>x.classList.toggle('on',k<=level));
  $('spMax').textContent=num(maxScore(level));
  $('spIssue').setAttribute('aria-label',`${D?`Cube ${D.cubeNo}, `:''}${longDate(today)}. ${LEVEL_NAMES[level]}.`);
  $('suGuest').hidden=!guest;
  $('suNo').textContent=D?String(D.cubeNo):'–';$('suDate').textContent=longDate(today);
  // what everyone else did with each choice today
  const tiers=(D&&D.stats&&D.stats.tiers)||[];
  document.querySelectorAll('#spTwists button').forEach(x=>{const ts=tiers.find(r=>r.tier===+x.dataset.t);
    let el=x.querySelector('.ts');if(!el){el=document.createElement('span');el.className='ts';x.appendChild(el)}
    el.textContent=!D?'':!ts||!ts.picks?'No one yet':ts.solves?`${num(ts.picks)} picked · avg ${fmt(ts.avgTime)} · best ${num(ts.best)}`:`${num(ts.picks)} picked · no solves yet`});
  const lk=twistDay!==null;
  $('spScrCap').textContent=lk?`Set for today · ${rotName(twistDay)} · ×${multOf(level,twistDay)}`:'Turn multiplier';
  const done=online&&D&&D.my.score!==undefined&&!firstTimer(),isPaused=paused&&!sent&&stage<3;
  $('splash').classList.toggle('is-paused',isPaused);
  const first=firstTimer();$('spSkip').hidden=!first;$('spPractice').parentElement.hidden=first; // Learn to play stands in for Practice
  $('spPlay').textContent=isPaused?'Resume':done?'See your solved cube':first?'Learn to play · 1 min':'Play today\'s cube';
  let sub='';
  if(first)sub='New to Nonet? A guided practice cube shows you how to play, one step at a time. No clock and no score.';
  else if(guest)sub='Play free, no account needed. Sign up at the end to save your score, join a crew, and start a streak.';
  else if(!online)sub='Log in to Reddit to play for points. Until then cubes are unscored.';
  else if(isPaused)sub=`Paused at ${fmt(nowSec()+(stage===2?t1:0))}. The clock is stopped.`;
  $('spSub').textContent=sub;
  const st=D&&D.stats;
  // the numbers under today's number, or an invitation before anyone has played
  const played=st?(st.tiers||[]).reduce((n,t)=>n+t.picks,0)||st.solves:0;
  $('spStats').hidden=!D||!played;$('spFirst').hidden=!D||!!played;
  if(D&&played)$('spStats').innerHTML=`<div><dt>Played today</dt><dd>${num(played)}</dd></div>${st.solves?`<div><dt>Fastest</dt><dd>${fmt(st.fastest)}</dd></div>`:''}`;
  document.querySelectorAll('#spTwists button').forEach(x=>x.setAttribute('aria-pressed',+x.dataset.t===tier));
}
// time until midnight Pacific, when the next cube comes
function untilNext(){const m=msUntilNextDay(),h=Math.floor(m/3600000),mi=Math.floor(m%3600000/60000);return h?`${h}h ${mi}m`:`${mi}m`}
// a face-by-face look at a cube's clues: six 3×3 faces, digits where the clues are
function cluesNet(given){let h='<div class="net">';for(let f=0;f<6;f++){h+='<div class="nf">';for(let k=0;k<9;k++){const v=given[f*9+k];h+=`<span>${v||''}</span>`}h+='</div>'}return h+'</div>'}
function peekHTML(p){return `<h3>Tomorrow's clues</h3><p>You locked all three ★ lock-first squares, so here's tomorrow's cube, already sorted. Tomorrow it starts turned.</p>${cluesNet(p.given)}`}
function eventHTML(es){const e=es.event,teams=es.teams;
  let h=`<h3>${esc(e.title)}</h3>${e.tagline?`<p>${esc(e.tagline)}</p>`:''}<p class="meta">Day ${es.dayOf} of ${es.days}${e.bonusMult>1?` · ×${e.bonusMult} event points`:''}</p>`;
  if(teams.length){
    if(!es.myTeam&&online)h+=`<p>Pick your side. It holds for the whole event.</p><div class="sides">${teams.map(t=>`<button data-team="${esc(t.team.id)}" style="--side:${esc(t.team.color||'var(--washi)')}">${esc(t.team.name)}</button>`).join('')}</div>`;
    h+=`<ol class="teams">${teams.map(t=>`<li${t.team.id===es.myTeam?' class="mine"':''} style="--side:${esc(t.team.color||'var(--washi)')}"><b>${esc(t.team.name)}</b><span>${num(t.score)}${e.teamScoring==='avg'?' a player':''} · ${t.players} playing</span></li>`).join('')}</ol>`;
  }
  const b=es.board;if(b.top.length)h+=`<ol class="mini">${b.top.slice(0,3).map(r=>`<li><span>${r.rank}. ${esc(r.name)}</span><span>${num(r.score)}</span></li>`).join('')}${b.me&&b.me.rank>3?`<li class="mine"><span>${b.me.rank}. you</span><span>${num(b.me.score)}</span></li>`:''}</ol>`;
  return h}
// on the start screen the event is one line until tapped
function eventLine(es){const e=es.event,mine=es.teams.find(t=>t.team.id===es.myTeam);
  return `<button class="chip" type="button" aria-expanded="false"><b>${esc(e.title)}</b><span>Day ${es.dayOf} of ${es.days}${mine?` · you're ${esc(mine.team.name)}, #${mine.rank}`:es.teams.length&&online?' · pick your side':''}</span></button><div class="more" hidden>${eventHTML(es)}</div>`}
function wireChip(root){const c=root.querySelector('.chip');if(c)c.onclick=()=>{const m=root.querySelector('.more'),open=m.hidden;m.hidden=!open;c.setAttribute('aria-expanded',open);if(open)journey.interaction('view_event')}}
function wireSides(root){root.querySelectorAll('.sides button').forEach(b=>b.onclick=async()=>{b.disabled=true;
  const r=await joinTeam({eventId:D.event.event.id,team:b.dataset.team});if(r){D.event=r.event;journey.interaction('pick_team',b.dataset.team);renderSplashExtras();if(lastScore)renderEndCard()}else{b.disabled=false;b.textContent=lastError||'Try again'}})}
function renderSplashExtras(){
  const s=D&&!firstTimer()&&D.streak;$('spStreak').hidden=!(online&&s&&s.current);
  if(online&&s&&s.current)$('spStreak').innerHTML=`<svg viewBox="0 0 16 20" aria-hidden="true"><path d="M8 1c.6 3-1.2 4.6-2.6 6.2C4 8.8 3 10.4 3 12.6 3 16 5.3 19 8 19s5-3 5-6.4c0-2.3-1-3.9-2-5-.2 1.5-.9 2.6-2 3.1.4-2.6.2-6.4-1-9.7Z" fill="#23252b"/><path d="M8 18c-1.4 0-2.4-1.2-2.4-2.7 0-1.4.9-2.3 1.7-3.2.1 1 .6 1.6 1.3 1.8.1-.9.5-1.6 1.1-2.1.6.9 1 1.9 1 3.3C10.7 16.7 9.5 18 8 18Z" fill="#f5c12e"/></svg><span>${s.current}-day streak</span>`,$('spStreak').title=`${s.current} day${s.current===1?'':'s'} in a row · best ${s.best}`;
  const ev=D&&D.event;$('spEvent').hidden=!ev;
  if(ev){const m0=$('spEvent').querySelector('.more'),open=m0?!m0.hidden:false;$('spEvent').innerHTML=eventLine(ev);if(open&&$('spEvent').querySelector('.more'))$('spEvent').querySelector('.more').hidden=false;wireChip($('spEvent'));wireSides($('spEvent'));document.documentElement.style.setProperty('--event',ev.event.accent||'var(--yellow)')}
  {const h=online&&D?splashDuelsHTML(D.duels||[]):'';let el=$('spDuels');if(!el&&h){el=document.createElement('section');el.id='spDuels';el.className='duelsSplash';$('spPeek').after(el)}if(el){el.hidden=!h;el.innerHTML=h;wireAnswers(el,d=>{if(D)D.duels=d;journey.interaction('answer_challenge',String(d.length));renderSplashExtras()})}}
  $('spPeek').hidden=!(D&&D.preview);
  for(const k in dnPanels)delete dnPanels[k];renderDone();renderCrewRow();refreshPanel();
  if(D&&D.preview){$('spPeek').innerHTML=`<button class="chip" type="button" aria-expanded="false"><b>Tomorrow's clues</b><span>unlocked with all three ★</span></button><div class="more" hidden>${cluesNet(D.preview.given)}</div>`;wireChip($('spPeek'))}
}
// once today is done the cover turns to how you did, and what to do next: challenge someone,
// the team challenge, the boards. Each opens in place; the feed card can ask for one.
function dnLink(k,label,sub){return `<div class="dn-row"><button type="button" class="dn-chip dn-go" data-dn="${k}"><b>${label}</b><span>${sub}</span></button></div>`}
// each next step opens in a modal over the cover, so the cover keeps its size
const dnPanels={};let dnOpen=null;
function dnRow(k,label,sub,body,title){dnPanels[k]={title:title||label.replace(/<[^>]*>/g,'').trim(),body};
  return `<div class="dn-row"><button type="button" class="dn-chip dn-go" data-dn="${k}" aria-haspopup="dialog"><b>${label}</b><span>${sub}</span></button></div>`}
function openPanel(k){const p=dnPanels[k];if(!p)return;ask(p.title,`<div class="dn-panel">${p.body}</div>`,[['Done',null,'primary']]);dnOpen=k;wirePanel();journey.interaction('cover_'+k)}
function wirePanel(){const box=$('modalBody');
  wireDuels(box,d=>{D.duels=d;journey.interaction('challenge',String(d.length));renderSplashExtras()});wireSides(box);wireCrew(box,crewChanged);wireResult(box)}
// after a change, the open modal shows the new state
function refreshPanel(){if(!dnOpen||$('modal').hidden)return;const p=dnPanels[dnOpen];if(!p){$('modal').hidden=true;return}
  $('modalTitle').textContent=p.title;$('modalBody').innerHTML=`<div class="dn-panel">${p.body}</div>`;wirePanel()}
function wireDnRows(el){el.querySelectorAll('.dn-go').forEach(b=>b.onclick=()=>{if(b.dataset.dn==='boards'){journey.interaction('cover_boards');showBoards(D.boards,{kicker:`Nonet No.${D.cubeNo}`})}else openPanel(b.dataset.dn)})}
function renderDone(){const el=$('spDone'),done=online&&D&&D.my.score!==undefined&&!firstTimer();el.hidden=!done;$('splash').classList.toggle('is-done',!!done);if(!done)return;
  const me=D.boards.day.me,st=D.streak,ev=D.event,mine=ev&&ev.teams.find(t=>t.team.id===ev.myTeam);
  const side=(me?`<span class="dn-rank">#${me.rank} today</span>`:'')+(st&&st.current?`<span class="dn-streak">${st.current}-day streak</span>`:'')+(D.my.starsWon?`<span class="dn-streak">${'★'.repeat(D.my.starsWon)}</span>`:'');
  const sent=(D.duels||[]).filter(d=>d.sent).length,duelBox=duelsHTML(D.duels||[],!D.my.forfeit);
  el.innerHTML=`<div class="dn-res"><div class="dn-main"><p class="dn-cap">Your cube today</p><p class="dn-score"><b>${num(D.my.score)}</b> points</p></div>${side?`<div class="dn-side">${side}</div>`:''}</div>
    <div class="dn-acts">${resultRow()}${duelBox?dnRow('challenge','Challenge someone',sent?`${sent} sent today`:`Dare them to beat ${num(D.my.score)}`,duelBox):''}
    ${ev&&ev.teams.length?dnRow('team','Team challenge',`${esc(ev.event.title)} · ${mine?`you're ${esc(mine.team.name)}, #${mine.rank}`:'pick a side'}`,`<div class="event">${eventHTML(ev)}</div>`):''}
    ${D.crew?dnRow('crew',crewTitle(D.crew),crewSummary(D.crew),crewPanelHTML(D.crew)):''}
    ${dnLink('boards','Leaderboards',me?`You're #${me.rank} today`:'Today and this week')}</div>
    <p class="dn-next">Next cube in <b>${untilNext()}</b></p>`;
  wireDnRows(el)}
// your crew on the cover before today is done: one row, open to see who has played, nudge, invite or leave
function renderCrewRow(){const el=$('spCrew'),done=online&&D&&D.my.score!==undefined,show=online&&D&&D.crew&&!done&&!firstTimer();el.hidden=!show;if(!show)return;
  el.innerHTML=`<div class="dn-acts">${dnRow('crew',crewTitle(D.crew),crewSummary(D.crew),crewPanelHTML(D.crew))}</div>`;
  wireDnRows(el)}
// any change to the crew, from the cover or the end card: keep it and redraw both
function crewChanged(info,what){if(!D)return;D.crew=info;journey.interaction(what);renderSplashExtras();if(runScore&&!$('results').hidden)renderEndCard()}
// the feed card's buttons ask for one of those to be open when the game comes up
// which one comes from this page's own name (open-practice.html and so on); the prototype passes it in storage
const openedAs=(location.pathname.match(/open-([a-z]+)\.html$/)||location.hash.match(/^#open-([a-z]+)$/)||[])[1]||null;let openedDone=false;
function openFromCard(){let k=null;try{k=localStorage.getItem('nonet-open');if(k)localStorage.removeItem('nonet-open')}catch(e){}
  if(!k&&openedAs&&!openedDone){k=openedAs;openedDone=true}
  if(!k)return;if(k==='rules'){showRules();return}
  if(k==='pastboard'){if(D&&D.pastBoards)showBoards(D.pastBoards,{kicker:'Final standings',back:ev=>{try{exitExpandedMode(ev)}catch(e){}}});return}if(k==='practice'){$('spPractice').click();return}
  if(k==='boards'&&D){showBoards(D.boards,{kicker:`Nonet No.${D.cubeNo}`});return}openPanel(k)}
addEventListener('storage',e=>{if(e.key==='nonet-open'&&e.newValue)openFromCard()});
function splashReady(){if(!splashUp)return;splashTwist()}
document.querySelectorAll('#spTwists button').forEach(b=>b.onclick=()=>{if(twistDay!==null)return;tier=+b.dataset.t;splashTwist();
  document.querySelectorAll('#tierSeg button').forEach(x=>x.setAttribute('aria-pressed',+x.dataset.t===tier));journey.interaction('pick_turns',String(tier))});
function hideSplash(){splashUp=false;$('splash').classList.add('out');setTimeout(()=>{if(!splashUp)$('splash').hidden=true},400)}
function hideSplashNow(){splashUp=false;const sp=$('splash');sp.classList.add('out');sp.hidden=true}
function showSplash(){if(stage===3)music.leave();splashUp=true;$('splash').hidden=false;requestAnimationFrame(()=>$('splash').classList.remove('out'));splashTwist();renderSplashExtras()}
// Play and Resume: cells cover the screen, become the cube and fold together; the clock starts after
// each daily post is fixed to its own day: an older post sends players on to today's
function goToday(){let sub='';try{sub=context.subredditName??''}catch(e){}
  if(D.todayPost)navigateToPost(D.todayPost);else navigateTo(`https://www.reddit.com/r/${sub}/`)}
// a first-time player: Play starts the guided practice, with a way to skip straight to the day
const PRACTICED='nonet-practiced';
// also kept for this visit, in case storage is blocked or demo mode's reset lands after the practice started
let practicedNow=false;
function practiced(){if(practicedNow)return true;try{return !!localStorage.getItem(PRACTICED)}catch(e){return false}}
function notePracticed(){practicedNow=true;try{localStorage.setItem(PRACTICED,'1')}catch(e){}}
// demo mode: each time a mod turns it on, they start over as a new player, practice and all
function asNewOnce(at){try{if(localStorage.getItem('nonet-as-new-at')!==String(at)){localStorage.removeItem(PRACTICED);localStorage.setItem('nonet-as-new-at',String(at))}}catch(e){}}
function firstTimer(){return !practiced()&&twistDay===null&&!paused&&!(daily&&P)&&!(D&&(D.past||D.my&&D.my.score!==undefined||D.streak&&D.streak.played))}
$('suInfo').onclick=()=>{journey.interaction('turns_info');explainTurns()};
$('spSkip').onclick=()=>{notePracticed();journey.interaction('skip_practice');splashTwist();$('spPlay').click()};
$('spPlay').onclick=()=>{
  if(tx.busy)return;if(firstTimer()){journey.interaction('first_practice');$('spPractice').click();return}if(D&&D.past&&!(daily&&P)){goToday();return}music.unlock();
  if(daily&&P&&P.tier===tier){void tx.enter({count:stage!==3,before:()=>{hideSplashNow();holdClock()},done:()=>{releaseClock();if(paused)resume()}});return} // today's cube is already here
  // today is done but this visit hasn't loaded the cube: show it solved, not a fresh run
  if(online&&D&&D.my.score!==undefined&&D.puzzle){void tx.enter({count:false,before:hideSplashNow,ready:()=>{showSolvedDay();return new Promise(r=>setTimeout(r,60))}});return}
  journey.start();
  // until today's rotations are set, the yellow opens on the setup screen: pick, see the day, then Start
  const locked=twistDay!==null;
  void tx.enter({hold:locked?null:showSetup,before:hideSplashNow,ready:()=>playDaily(tier).then(()=>{holdClock();return new Promise(r=>setTimeout(r,60))}),
    done:releaseClock})};
// the setup screen, over the yellow: true on Start, false on Back
function showSetup(){const su=$('setup');splashTwist();renderSplashExtras();su.hidden=false;
  requestAnimationFrame(()=>su.classList.add('in'));$('suStart').focus();
  return new Promise(res=>{const end=ok=>{su.classList.remove('in');su.hidden=true;$('suStart').onclick=$('suBack').onclick=null;res(ok)};
    $('suStart').onclick=()=>end(true);$('suBack').onclick=()=>end(false)})}

// ---------- pause ----------
// pausing stops the clock and covers the cube with the start screen, which shows Resume
function pauseNow(){if(paused||stage===3||!P)return;paused=true;music.hold(true);if(hold)hold=false;else pausedAt=performance.now();$('modal').hidden=true;saveRun()}
// any move while paused starts the clock again first, so time is never lost or gained
function ensureRunning(){if(!paused)return;if(splashUp)hideSplash();resume()}
function pause(){if(paused||stage===3||!P||isPrac()||tx.busy)return;pauseNow();journey.interaction('pause');sel=-1;render();void tx.leave({covered:showSplash})}
function resume(){if(!paused)return;t0+=performance.now()-pausedAt;paused=false;music.hold(false);
  if(!journey.active)journey.start();else journey.interaction('resume');updateStatus()}
$('pauseBtn').onclick=pause;
music.wire($('soundBtn'));
// Practice sits outside the day: a guided walkthrough, no score, open any time
$('spPractice').onclick=()=>{if(tx.busy)return;music.unlock();welcome=!practiced();notePracticed();tier=PRACTICE;journey.start();
  void tx.enter({before:hideSplashNow,ready:new Promise(r=>{newGame();setTimeout(r,120)}),done:()=>{if(paused)resume()}})};
document.addEventListener('visibilitychange',()=>{if(document.hidden&&!splashUp&&stage<3&&P&&!isPrac()){pauseNow();showSplash()}});
// leaving mid-cube: the run is saved here to resume later, and this journey ends unfinished
window.addEventListener('pagehide',()=>{if(stage<3&&P){pauseNow();saveRun()}if(journey.active&&stage<3)journey.end(false,false,0)});

// ---------- saved run ----------
// today's run is kept on this device, so leaving and coming back resumes it
const RUN_KEY='nonet-run';
function saveRun(){if(!daily||sent||!P||stage===3)return;
  try{localStorage.setItem(RUN_KEY,JSON.stringify({day:today,tier:P.tier,vals,locked,pm,stage,turns,playerMoves,moveLog,hintsLeft,hintsUsed,wrong,
    stars:[...stars],starWon:[...starWon],regularLocked,t:nowSec(),t1,blanks,retries}))}catch(e){}}
function clearRun(){try{localStorage.removeItem(RUN_KEY)}catch(e){}}
function restoreRun(){let v;try{v=JSON.parse(localStorage.getItem(RUN_KEY)||'null')}catch(e){}
  if(!v||v.day!==today||v.tier!==P.tier||(v.retries||0)!==retries)return false;
  ({vals,locked,pm,stage,turns,playerMoves,hintsLeft,hintsUsed,wrong,regularLocked,t1,blanks}=v);moveLog=Array.isArray(v.moveLog)?v.moveLog:[];
  stars=new Set(v.stars);starWon=new Set(v.starWon);t0=performance.now()-v.t*1000;
  $('banner').hidden=true;
  lastStage=stage;render();return true}
let saveT=0;const saveSoon=()=>{clearTimeout(saveT);saveT=setTimeout(saveRun,400)};

// ---------- retry and give up ----------
// one retry a day on today's cube: it starts again from the turned cube, and the day's total is ×0.8
// kicker: a small line over the title, like "Step 1 of 6" in the practice
// what to do when a modal is closed without one of its buttons (backdrop or Escape)
let askDismiss=null;
function closeAsk(){const m=$('modal');if(m.hidden)return;m.hidden=true;const d=askDismiss;askDismiss=null;if(d)d()}
function ask(title,body,buttons,kicker,onDismiss){const m=$('modal');dnOpen=null;askDismiss=onDismiss||null;m.classList.remove('over-tx');$('modalTitle').textContent=title;if(kicker)$('modalTitle').dataset.kicker=kicker;else delete $('modalTitle').dataset.kicker;$('modalTitle').classList.remove('vh');$('modalBody').innerHTML=body;$('modalBody').scrollTop=0;
  $('modalActs').innerHTML='';buttons.forEach(([label,fn,cls])=>{const b=document.createElement('button');b.textContent=label;if(cls)b.className=cls;
    b.onclick=e=>{m.hidden=true;askDismiss=null;if(fn)fn(e)};$('modalActs').appendChild(b)});m.hidden=false;$('modalActs').lastElementChild?.focus()}
$('modal').addEventListener('click',e=>{if(e.target===$('modal'))closeAsk()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('modal').hidden)closeAsk()});
const canRetry=()=>online&&daily&&!sent&&retries===0&&stage<3;
async function doRetry(){const r=await useRetry();if(!r){ask('Retry not available',`<p>${esc(lastError||'Could not reach the server.')}</p>`,[['OK']]);return}
  retries=r.retries;if(D)D.my.retries=retries;journey.interaction('retry');clearRun();restart();if(splashUp)hideSplash();updateRunButtons()}
function askRetry(){
  if(!daily||!online){restart();return}
  if(!canRetry()){ask('Retry used',"<p>You've used today's retry. Keep going: the cube is still yours to finish.</p>",[['Keep playing',null,'primary']]);return}
  ask('Retry today\'s cube?',`<p>You start again from the turned cube, with the clock reset. Today's total is <b>×${RETRY_MULT}</b>. You get one retry a day.</p>`,
    [['Keep playing'],[`Retry (×${RETRY_MULT})`,doRetry,'primary']])}
function giveUp(){gaveUp=true;paused=false;if(splashUp)hideSplash();journey.interaction('give_up');
  if(online&&daily&&!sent){sent=true;clearRun();void sendScore({day:today,tier:P.tier,forfeit:true,stats:runStats()},journey.id()).then(r=>{journey.endedByServer();if(r&&D){D.my={...D.my,tier:P.tier,score:r.total,starsWon:0,forfeit:true};D.streak=r.streak;D.boards=r.boards;splashTwist();renderSplashExtras()}})}
  else journey.end(false,false,0);
  vals=P.sol.slice();locked=P.given.map(Boolean);sel=-1;stage=3;$('banner').hidden=true;$('results').hidden=true;render();updateStatus();updateRunButtons()}
function askGiveUp(){if(!P||stage===3)return;
  if(!daily||!online){ask('Give up?',`<p>The answer is shown and this cube ends.${guest?' Nothing is saved.':' It was unscored.'}</p>`,[['Keep playing'],['Show the answer',giveUp,'danger']]);return}
  const b=[['Keep playing']];if(canRetry())b.push([`Retry instead (×${RETRY_MULT})`,doRetry,'primary']);b.push(['Give up for today',giveUp,'danger']);
  ask('Give up today\'s cube?',`<p>Giving up shows the answer and ends today at 0 points.${canRetry()?` Or use today's one retry: start over, and the total is ×${RETRY_MULT}.`:''}</p>`,b)}
function updateRunButtons(){const r=$('restart');
  if(online&&daily&&!sent){r.textContent=retries?'Retry used':`Retry (×${RETRY_MULT})`;r.disabled=!!retries||stage===3}else{r.textContent='Restart';r.disabled=false}
  const sr=$('spRetry');sr.textContent=r.textContent;sr.disabled=r.disabled;
  $('pauseBtn').hidden=stage===3||!P||isPrac()}
function showRules(){journey.interaction('rules');const r=$('rules');ask('How to play','',[['Got it',null,'primary']]);$('modalTitle').classList.add('vh');const box=$('modalBody');r.hidden=false;box.appendChild(r);
  // always opens on the first tab, scrolled to the top
  rtabs[0]?.click();box.scrollTop=0;requestAnimationFrame(()=>{box.scrollTop=0})}
$('spHelp').onclick=showRules;$('helpBtn').onclick=showRules;
// the subreddit's Nonet wiki, which the app writes: the full rules, streaks, crews and records.
// It opens on old Reddit, where the pages are shown as written
{let sub='';try{sub=context.subredditName??''}catch(e){}
  if(sub){$('rulesWikiRow').hidden=false;$('rulesWiki').onclick=()=>navigateTo(`https://www.reddit.com/r/${sub}/wiki/nonet`)}}
// How to play has three tabs: the game, what the squares and controls look like, and scoring
const rtabs=[...document.querySelectorAll('#rules [role=tab]')];
rtabs.forEach(t=>{t.onclick=()=>rtabs.forEach(b=>{const on=b===t;b.setAttribute('aria-selected',String(on));$(b.getAttribute('aria-controls')).hidden=!on})});
function restart(){landCube();setLayout(P.layout||'mirror');alignMemo.clear();paused=false;tkUsed=false;vals=P.start.slice();locked=P.start.map(Boolean);pm=new Array(N).fill(0);sel=-1;selFace=-1;stage=1;turns=0;playerMoves=[];moveLog=[];
  hintsLeft=helpsMax();hintsUsed=0;hintArrow=null;hintCell=-1;wrong=0;stars=new Set();starWon=new Set();regularLocked=false;gaveUp=false;t0=performance.now();t1=t2=0;$('banner').hidden=true;$('results').hidden=true;$('showRes').hidden=true;$('showRes').textContent='Show result';penMode=false;render();updateRunButtons();coachTurn()}
// Practice is a walkthrough: each step shows over the cube, OK closes it, and the thing to do glows.
// Doing it brings up the next step. The wrong lock and the dashed squares are shown by the game itself
// after OK, and then it fills in the cube until a quarter of the empty squares are left for the player.
// how turns and the multiplier work: at the end of the practice, and behind "How turns work" on the setup screen
const TURNS_EXPLAINED=`<ul class="turnsx"><li><b>0 turns:</b> the cube starts lined up. Just fill it in.</li><li><b>1 to 3 turns:</b> first dial the cube back in, the way you did in the practice, then fill it in.</li><li>Each turn adds to the <b>multiplier</b> on its button, and the multiplier counts for your whole score.</li><li>Dialling in also scores for using no extra turns, for speed, and for not using a suggested turn.</li></ul><p>You pick once a day, before you press Start.</p>`;
// the setup screen sits in the transition layer, so this modal is raised above it
function explainTurns(){ask('How turns work',`<div class="walkEnd"><p class="lead">More turns, more points, more to untangle.</p>${TURNS_EXPLAINED}</div>`,[['Got it',()=>$('suInfo').focus(),'primary']],'',()=>$('suInfo').focus());$('modal').classList.add('over-tx')}
const WALK=[
  ['Step 1 of 6','Rotate','<p class="lead">The cube is one turn out of order.</p><ul><li><b>Red numbers</b> are out of place.</li><li>Tap the <b>pulsing arrow</b> to rotate that line the way it points and realign the puzzle.</li></ul>'],
  ['Step 2 of 6','Pick a square','<p class="lead">Lined up! Half the cube is filled in for you.</p><ul><li>Every face holds 1 to 9 once, and so does each line of nine across three faces.</li><li>Tap the <b>glowing square</b>: only one number fits there.</li></ul>'],
  ['Step 3 of 6','Pencil it in','<p class="lead">Tap the glowing number on the pad.</p><p>It goes in as a pencil note, so you can still change it.</p>'],
  ['Step 4 of 6','Lock it in','<p class="lead">Sure of it? Switch to Lock in, then tap the number again.</p><p class="callout"><b>★FIRST</b> marks a lock-first square. A scored cube has three: lock all three before any other square for +50 each, and a look at clues for tomorrow\'s cube.</p>'],
  ['Step 5 of 6','Wrong locks','<p class="lead">Locked in, and the star shows +50.</p><p>Now watch a <b>wrong lock</b>: it shakes and won\'t stay. On a scored cube it costs 25 points, so pencil in until you\'re sure.</p>',()=>walkWrong()],
  ['Step 6 of 6','Dashed squares','<p class="lead">Watch the dashed squares.</p><ul><li>Tap a square on a line\'s middle face and two sets of three are dashed.</li><li>One set is on that face, the other on the far side of the cube.</li><li>Both hold the same three numbers. The cube turns to show you.</li></ul>',()=>walkDashed()],
  ['Last step','Your turn','<p class="lead">Finish the last quarter of the cube.</p><p>Start where only one number fits. Nothing here is timed or scored.</p>']];
let walk=-1,walkCell=-1,walkDigit=0,walkRun=0;
function walkTo(n){if(n<=walk)return;walk=n;render();const [k,t,p,act]=WALK[n];
  ask(t,`<div class="walkEnd">${p}</div>`,[[n===WALK.length-1?'Got it':'OK',()=>{render();if(act)act()},'primary']],k)}
// a demo step waits a beat between moves, and stops if the practice was restarted or left
const walkWait=(run,ms)=>new Promise(res=>setTimeout(()=>res(run===walkRun&&isPrac()&&stage===2),ms));
/** Puts the cube's best view on a square and selects it. */
function walkSelect(c){const fi=[0,1,2,3,4,5].filter(f=>stickers[c].some(x=>+x.dataset.f===f)).sort((a,b)=>facing(b)-facing(a))[0];
  lc=0;sel=c;selFace=fi;hintArrow=null;focusFace(fi);render()}
/** Step 5: the game locks a wrong number into an empty square. It shakes and shows −25, but isn't counted. */
async function walkWrong(){const run=walkRun,sol=answer();const c=sol&&singlesOrder(vals).find(i=>!vals[i]);
  if(!sol||c===undefined){walkTo(6);return}
  walkSelect(c);if(!await walkWait(run,700))return;penMode=true;render();
  const d=sol[c]%9+1,b=$('pad').querySelector(`button[data-d="${d}"]`);b?.classList.add('walkglow');
  if(!await walkWait(run,700))return;b?.classList.remove('walkglow');missAt(c);
  if(await walkWait(run,1900))walkTo(5)}
/** Step 6: the game taps a square on a line's middle face, so both sets of three are dashed. */
async function walkDashed(){const run=walkRun;
  const own=c=>{const by={};for(const k of lineIdxOf[c])(by[Math.floor(k/6)]??=[]).push(k);return Object.values(by).some(a=>!lines[(a[0]??0)^1].includes(c))};
  const pick=vals.map((v,i)=>i).filter(i=>!vals[i]&&own(i));const c=pick[0];
  // the two sets are on opposite faces, so the view turns to the far set and back
  if(c!==undefined){walkSelect(c);if(!await walkWait(run,2600))return;
    const far=[...cubeEl.querySelectorAll('.st.twin')].map(x=>+x.dataset.f).find(f=>f!==selFace);
    if(far!==undefined){focusFace(far);if(!await walkWait(run,2800))return;focusFace(selFace);if(!await walkWait(run,1400))return}}
  walkAutofill(run)}
/** Then the game locks in squares until a quarter of the empty ones are left, a few at a time. */
async function walkAutofill(run){const sol=answer();if(!sol){walkTo(6);return}
  sel=-1;penMode=false;const keep=Math.ceil(blanks/4);
  const todo=shuffle(vals.map((v,i)=>i).filter(i=>!vals[i]));
  while(todo.length>keep){const c=todo.pop();if(c===undefined||vals[c])continue;vals[c]=sol[c];pm[c]=0;render();
    stickers[c].forEach(el=>{el.classList.remove('flash');void el.offsetWidth;el.classList.add('flash')});
    if(!await walkWait(run,45))return}
  regularLocked=true;music.sfx('lock');walkTo(6)}
// a first practice opens with what the game is before the first step
let welcome=false;
function coachTurn(){walk=-1;walkCell=-1;walkRun++;if(!isPrac()||stage!==1)return;if(tx.busy){setTimeout(coachTurn,200);return} // after the countdown, not over it
  showHint(true);
  if(!welcome){walkTo(0);return}welcome=false;
  ask('Welcome to Nonet','<p>Nonet is sudoku on a cube. Every day has two stages: <b>Dial in</b>, where you rotate the scrambled cube until no numbers clash, then <b>Fill in</b>, where you complete it. This practice cube walks you through both, one step at a time.</p>',[['Start',()=>walkTo(0),'primary']],'Practice cube')}
/** Step 2 on: the first square that only one number fits, and that number. It's the practice's ★ lock-first square. */
function walkFill(){const c=singlesOrder(vals).find(i=>!vals[i]);const sol=c>=0?answer():null;
  if(c===undefined||!sol){walkTo(WALK.length-1);return}walkCell=c;walkDigit=sol[c];stars=new Set([c]);focusFace(faceOfNormal.get(k3(cells[c].n)));walkTo(1)}
const nowSec=()=>Math.max(0,((paused||hold?pausedAt:performance.now())-t0)/1000);
// the move log sent with a scored run, for checking and replays (shared/replay.ts): the run clock in tenths, then a code
const logMove=c=>{if(!isPrac())moveLog.push(Math.round(((stage===2?t1:0)+nowSec())*10),c)};
function holdClock(){if(!hold&&!paused){hold=true;pausedAt=performance.now()}}
function releaseClock(){if(hold){t0+=performance.now()-pausedAt;hold=false}}
const fmt=s=>{s=Math.max(0,Math.round(s));return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`};

// ---------- scoring ----------
const speedPts=(max,T,t)=>Math.round(max*Math.max(0,Math.min(1,(3*T-t)/(2*T))));
const runStats=()=>({turns,t1,t2,blanks,wrong,hintsUsed,starsWon:starWon.size});
// scored tiers use the same scoring as the server (shared/scoring.ts); Practice shows a fill-only tally
function score(){
  const T=TIERS[P.tier],par=P.k;
  if(!isPrac())return{...scoreRun(P.level??level,P.tier,runStats()),tut:false,name:`${LEVEL_NAMES[P.level??level]} · ${T.name}`};
  const T2=6*blanks,sp2=speedPts(300,T2,t2),acc=Math.max(0,200-25*wrong),starPts=50*starWon.size,raw=sp2+acc+starPts;
  return{turnPts:0,sp1:0,sp2,acc,bonus:0,starPts,raw,total:raw,tut:true,T1:0,T2,par,mult:1,name:T.name};
}

function finishStage1(){
  t1=nowSec();stage=2;sel=-1;
  // lock the clues where they are; the fill starts from here
  blanks=vals.filter(v=>!v).length;t0=performance.now();
  // today's cube comes with its three ★ picked, so everyone gets the same ones; if the clues
  // lined up somewhere else, any ★ that is no longer empty is swapped for one found here
  const order=singlesOrder(vals);const pool=order.length?order.slice(0,10):vals.map((v,i)=>v?-1:i).filter(i=>i>=0);
  const fixed=(P.stars||[]).filter(i=>!vals[i]);
  stars=isPrac()?new Set():new Set([...fixed,...shuffle(pool.filter(i=>!fixed.includes(i)))].slice(0,3));
  logMove(logCode.dial);for(const c of stars)logMove(logCode.star(c));
  if(P.k>0)journey.progress(.5,'aligned');
  // the next step waits until the turn's flash and the lined-up flash have played, so the fix is seen first
  if(isPrac()){$('banner').hidden=true;const run=walkRun;setTimeout(()=>{if(run===walkRun&&isPrac()&&stage===2)walkFill()},1500);return}
  $('banner').hidden=true; // a scored run goes straight on to Fill in, with no summary banner over the board
  $('banner').textContent=P.k===0?`No turns today: fill the cube. Lock the three ★ lock-first squares before any others for +50 each.`:`Dialled in with ${turns} turn${turns===1?'':'s'} (fewest ${P.k}) in ${fmt(t1)}. Fill in the cube. Lock the three ★ lock-first squares before any others for +50 each.`;
}
// where the cube is drawn on screen: the box round its faces, since the cube element itself has no size
function cubeBox(){let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;for(const f of cubeEl.querySelectorAll('*')){const r=f.getBoundingClientRect();if(!r.width)continue;x0=Math.min(x0,r.left);y0=Math.min(y0,r.top);x1=Math.max(x1,r.right);y1=Math.max(y1,r.bottom)}
  return x1>x0?{x:(x0+x1)/2,y:(y0+y1)/2,w:x1-x0,h:y1-y0}:null}
// when the keypad goes away on a solve the board lays out again and the cube would jump to its new
// place: it glides there from where it was instead
let glideFrom=null;
function glideCube(){const a=glideFrom;glideFrom=null;if(!a||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const b=cubeBox();if(!b)return;const dx=a.x-b.x,dy=a.y-b.y,k=Math.max(a.w,a.h)/Math.max(b.w,b.h);
  if(Math.abs(dx)<2&&Math.abs(dy)<2&&Math.abs(k-1)<.02)return;
  cubeEl.animate([{translate:`${dx}px ${dy}px`,scale:`${k}`},{translate:'0 0',scale:'1'}],{duration:900,easing:'cubic-bezier(.45,0,.2,1)'})}
function finishStage2(){
  glideFrom=cubeBox();t2=nowSec();stage=3;sel=-1;clearRun();
  $('banner').hidden=true;updateRunButtons();
  // practice done: the same kind of modal as its steps, over the solved cube, a beat after the solve.
  // One way out at a time: the button behind it shows only if the modal is closed without a choice.
  // Misses cost nothing in practice, so they aren't counted here.
  if(isPrac()){journey.end(true,true,0);
    const back=()=>{tier=twistDay??Math.min(1,maxTurns(level));showSplash()},again=()=>{tier=PRACTICE;journey.start();newGame()};
    const showBack=()=>{if(!isPrac()||stage!==3||splashUp)return;$('results').hidden=false;$('results').innerHTML=`<button id="toEasy" class="primary">Back to today's cube</button>`;$('toEasy').onclick=back};
    $('results').hidden=true;$('results').innerHTML='';
    const run=walkRun;
    setTimeout(()=>{if(run!==walkRun||!isPrac()||stage!==3||splashUp)return;
      ask('Practice complete',`<div class="walkEnd"><p class="lead">You cleared the conflicts and filled the cube.</p><p>Today's cube works the same way, with fewer clues. Before you start, you pick how many turns scramble it:</p>${TURNS_EXPLAINED}</div>`,
        [['Practice again',again,'half'],["Today's cube",back,'primary half']],'Practice cube',showBack)},1200);
    return}
  runScore=score();lastScore=null;
  if(!daily||tkUsed)journey.end(true,true,daily?0:runScore.total);
  flying=true;void submitRun();
  void finale().then(async()=>{const covered=daily&&await toCover();flying=false;if(covered)return;renderEndCard();const el=$('results');el.classList.remove('slidein');void el.offsetWidth;el.classList.add('slidein');
    scrollTo(0,0)});
}
// the finish: the solved cube holds a beat, spins faster and faster as it glows brighter, then
// shoots up out of frame while the camera stays, and the result card slides in after it
let flying=false;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function finale(){
  if(matchMedia('(prefers-reduced-motion: reduce)').matches){await sleep(900);stageEl.classList.add('flown');return}
  await sleep(1400);
  const base=cubeEl.style.transform,SPIN=1900,FLY=550,t0=performance.now();let a=0,last=t0;
  await new Promise(done=>{const step=now=>{const e=now-t0,dt=(now-last)/1000;last=now;
    const t=Math.min(1,e/SPIN),f=Math.max(0,Math.min(1,(e-SPIN)/FLY));
    a+=(60+1500*t*t*t)*dt; // degrees a second, rising fast
    cubeEl.style.transform=`${base} rotateY(${a}deg)`;
    const g=4+56*t*t;stageEl.style.filter=`drop-shadow(0 0 ${g}px rgba(245,193,46,${.3+.7*t})) brightness(${1+.6*t*t})`;
    stageEl.style.transform=`translateY(${-f*f*(innerHeight+stageEl.getBoundingClientRect().height)}px) scale(${1-.45*t*t})`;
    if(f>0)stageEl.classList.add('leaving'); // the progress bar goes up and away with the cube
    if(f<1)requestAnimationFrame(step);else done()};requestAnimationFrame(step)});
  stageEl.classList.add('flown');stageEl.style.filter='';stageEl.style.transform='';apply()}
// the cube comes back when the result card is closed, or a new cube starts
function landCube(){stageEl.classList.remove('flown','leaving');apply()}
// A counted run on today's cube ends on the finished cover, the same page the card shows: the
// cube, gone off the top, drops back in, growing past the screen as the cover comes up under it,
// and the glitter goes off. A run that isn't counted, or a score that doesn't come back in
// time, gets the end card instead.
let coverDone=false;
async function toCover(){
  const t0=performance.now();while(!lastScore&&performance.now()-t0<2500)await sleep(100);
  const r=lastScore;if(!r||!r.counted||!online||!D||D.my.score===undefined||firstTimer())return false;
  coverDone=true;journey.interaction('end_cover');
  const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches,sp=$('splash');
  renderDone();
  if(!reduce){sp.style.opacity='0';sp.classList.add('fd-print','fd-print-off')}
  showSplash();
  if(!reduce)await dropIn(sp);
  sp.style.opacity='';landCube();$('showRes').textContent='Back to today';$('showRes').hidden=true;
  if(!reduce){setTimeout(()=>sp.classList.remove('fd-print-off'),PARTY.pixelFrom+PARTY.pixelFor*.6);void celebrate(document.body)}
  return true}
// off the top, the cube grows to about the size of the screen, then sweeps down it: the finished
// cover is uncovered behind it as it goes, its edge always hidden under the cube
function dropIn(sp){return new Promise(done=>{
  stageEl.classList.remove('flown','leaving');stageEl.classList.add('dropping');apply();
  const W=innerWidth,H=innerHeight,big=Math.max(Math.min(W,H),360)*1.05;
  const DUR=1300,base=cubeEl.style.transform;let a=0,t0=0,last=0,sc=1;
  const ease=x=>x<.5?2*x*x:1-2*(1-x)*(1-x);
  sp.style.opacity='1';sp.style.clipPath='inset(0 0 100% 0)';stageEl.style.transform=`translateY(${-H}px)`;
  const step=now=>{
    // measured once the stage has its full-screen layout: the cube is drawn bigger there
    if(!t0){const c=cubeBox();sc=c?big/Math.max(40,Math.min(c.w,c.h)):1;t0=last=now}
    const e=Math.min(1,(now-t0)/DUR),dt=(now-last)/1000;last=now;a+=240*dt;
    // the cube's centre, from just above the top to just below the bottom
    const cy=-big/2+ease(e)*(H+big);
    stageEl.style.transform=`translateY(${cy-H/2}px) scale(${sc})`;
    cubeEl.style.transform=`${base} rotateY(${a}deg)`;
    sp.style.clipPath=`inset(0 0 ${Math.max(0,H-cy)}px 0)`;
    if(e<1){requestAnimationFrame(step);return}
    stageEl.classList.remove('dropping');stageEl.style.transform='';cubeEl.style.transform=base;sp.style.clipPath='';done()};
  requestAnimationFrame(step)})}
// the run's own details on the finished cover: the points, the result to share or post, and the
// ping for tomorrow, in one panel
function resultRow(){if(!coverDone||!runScore)return'';const s=runScore,r=lastScore,pen=daily&&retries?RETRY_MULT:1,scored=online&&daily&&!tkUsed;
  const body=`<pre class="sharetxt" aria-label="Your result, ready to share">${esc(resultText(s))}</pre>
    <div class="acts">${canComment(r,scored)?'<button id="ePost" class="primary">Post in the comments</button>':''}<button id="eComment"${canComment(r,scored)?'':' class="primary"'}>Share my result</button></div>
    <label class="toggle"><input type="checkbox" id="eNotify"${D&&D.notify?' checked':''}><span>Notify me when tomorrow's cube is out</span></label>
    <div class="results dn-points">${pointsTable(s,pen)}</div>`;
  return dnRow('result','Your result',`${fmt(t1+t2)} · ${'★'.repeat(starWon.size)||'no ★'} · share it`,body)}
function wireResult(box){const s=runScore,r=lastScore;if(!s)return;const me=r&&r.boards.day.me,total=r?r.total:s.total;
  if(box.querySelector('#eComment'))box.querySelector('#eComment').onclick=()=>void openShare(s,total,me?me.rank:0);
  if(box.querySelector('#ePost'))box.querySelector('#ePost').onclick=()=>askPost(total,me,r.boards.day.players);
  if(box.querySelector('#eNotify'))box.querySelector('#eNotify').onchange=async e=>{const on=e.target.checked;journey.interaction(on?'notify_on':'notify_off');const n=await setNotify(on);if(n&&D)D.notify=n.notify;else e.target.checked=!on}}
let runScore=null,endTab='';
// a spoiler-free line for the daily thread: no digits from the cube, just how it went
const resultText=s=>`Nonet${D?` No.${D.cubeNo}`:''} · ${P.tier===PRACTICE?s.name:rotName(P.tier)} · ${fmt(t1+t2)} · ${wrong} wrong${lastScore?` · ${num(lastScore.total)} pts`:''}\n${'★'.repeat(starWon.size)}${'☆'.repeat(3-starWon.size)}${hintsUsed?` · ${hintsUsed} helper${hintsUsed===1?'':'s'}`:' · no suggestions'}${retries?' · 1 retry':''}${daily?crewShareLine(D&&D.crew):''}`;
// where you stand among the people you've challenged today, once any of them has played
function duelRank(){const ds=(D&&D.duels||[]).filter(d=>d.status==='accepted'&&d.result!=='pending');if(!ds.length)return'';
  const above=ds.filter(d=>d.result==='lost').length,of=ds.length+1,ord=n=>n+(['th','st','nd','rd'][n%100>10&&n%100<14?0:n%10]||'th');
  return ` · <b>${ord(above+1)}</b> of ${of} in your challenges`}
// the end card: one card with the time and points, how you did today, your streak, then what next
// what signing up gets a guest, on the end card: where this run would place, and what it unlocks
function signupHTML(total){
  const b=D&&D.boards&&D.boards.day,above=b?b.top.filter(x=>x.score>total).length:0,inTop=b&&above<b.top.length;
  const place=!b||!b.players?'You\'d be first on today\'s board.':inTop?`You'd be <b>#${above+1}</b> today.`:`You'd join ${num(b.players)} players on today's board.`;
  const items=['A place on today\'s board and the weekly top nine','A streak, starting today','Challenges with friends',
    starWon.size===3?'Tomorrow\'s clues, unlocked by your three ★ lock-first squares':'Tomorrow\'s clues early, when you lock all three ★ lock-first squares','A ping when the next cube is out'];
  return `<div class="signup"><h3>Save your score</h3><p>${place} Sign in to keep it, and get:</p>
    <ul>${items.map(x=>`<li>${x}</li>`).join('')}</ul>
    <button id="eSignup" class="primary">Save my score</button>
    <p class="meta">Sign up or log in with Reddit. It's free, and your score waits on this device until midnight Pacific.</p></div>`}
// after signing up the page reloads logged in: a run finished as a guest today is sent as this player's
// a run finished on this device that never reached the server: sent now, and shown once it lands
async function claimUnsent(r){const u=readUnsent();if(!u)return;
  if(r.my.score!==undefined||r.my.tier!==u.tier){clearUnsent();return}
  const s=await sendWithRetry(u);
  if(!s){if(lastStatus>=400&&lastStatus<500&&lastStatus!==429)clearUnsent();return}
  clearUnsent();
  D.my={...D.my,tier:u.tier,score:s.total,starsWon:u.stats.starsWon};D.streak=s.streak;D.boards=s.boards;D.stats=s.stats;D.preview=s.preview;D.duels=s.duels;D.crew=s.crew;
  renderSplashExtras();splashTwist();
  const me=s.boards.day.me;
  ask('Score sent',`<p>Your run from earlier reached the server: <b>${num(s.total)} points</b>${me?` · #${me.rank} of ${num(s.boards.day.players)} today`:''}.</p>`,[['Done',null,'primary']])}
async function claimPending(r){const p=readPending();if(!p)return;
  if(r.my.tier!==undefined||r.my.score!==undefined){clearPending();return}
  const s=await sendScore({day:p.day,tier:p.tier,stats:p.stats,log:p.log,guest:p.guest},journey.id());clearPending();
  if(!s){ask('Run not saved',`<p>${esc(lastError||'Could not reach the server.')} Today's cube is still yours to play.</p>`,[['OK',null,'primary']]);return}
  journey.interaction('guest_claimed');
  D.my={...D.my,tier:p.tier,score:s.total,starsWon:p.stars};D.streak=s.streak;D.boards=s.boards;D.stats=s.stats;D.preview=s.preview;D.duels=s.duels;D.crew=s.crew;twistDay=p.tier;applyTwistLock();
  renderSplashExtras();splashTwist();
  const me=s.boards.day.me;
  ask('Score saved',`<p><b>${num(s.total)} points</b>${me?` · #${me.rank} of ${num(s.boards.day.players)} today`:''}</p><p>${s.streak.current>1?`${s.streak.current}-day streak`:s.streak.best>1?`Day 1 of a new streak. Your best is ${s.streak.best}`:'Day 1 of your streak'}. Next cube in ${untilNext()}.</p>${s.preview?'<p>You locked all three ★ lock-first squares, so tomorrow\'s clues are on the start screen.</p>':''}`,[['Done',null,'primary']])}
let crewOpen=false;
// the top of the end card, set like the cover: the issue row between double rules, then the
// numbers in columns, label over value
function resHead(total,time,rank,name,pen,players){
  const pips=[0,1,2].map(k=>`<i${k<=level?' class="on"':''}></i>`).join('');
  const col=(l,v)=>`<div><dt>${l}</dt><dd>${v}</dd></div>`;
  return `<h2 class="cv-sr">Solved</h2><div class="res-issue"><span class="res-no">日刊 No.<b>${D?D.cubeNo:'–'}</b></span><span class="res-level"><span class="res-pips">${pips}</span><span class="res-tag">${esc(LEVEL_NAMES[level])}</span></span></div>
  <dl class="res-stats">${col('Points',num(total))}${col('Time',time)}${rank?col('Today',`#${rank}${players>1?`<small> of ${num(players)}</small>`:''}`):''}</dl>
  <p class="res-sub">${esc(name)}${pen<1?` · retry ×${pen}`:''}</p>`}
function renderEndCard(){const s=runScore;if(!s||flying)return;const r=lastScore,el=$('results');el.hidden=false;$('showRes').hidden=true;
  const pen=daily&&retries?RETRY_MULT:1,total=r?r.total:Math.round(s.total*pen),scored=online&&daily&&!tkUsed;
  const st=D&&D.streak,me=r&&r.boards.day.me;
  let rank='';
  if(guest&&daily&&!tkUsed)rank=signupHTML(total);
  else if(!scored)rank=`<p class="why">${tkUsed?'Test tools were used, so this run is not sent.':online?"Unscored cube: only today's cube counts.":'Unscored: log in to Reddit to play for points.'}</p>`;
  else if(!r)rank=sendFail?`<p class="why" id="srvMsg" role="status">${canResend?'Not sent yet':'Not counted'}: ${esc(sendFail)}${canResend?' Your run is saved on this device.':''}</p>${canResend?'<p class="acts"><button id="eResend" class="primary">Send again</button></p>':''}`:`<p class="why" id="srvMsg" role="status">Sending your score…</p>`;
  else if(!r.counted)rank=`<p class="why">Today already counted: your first finished run, ${num(r.total)} points.</p>`;
  else{const bits=[r.boards.day.players>1&&r.beatPct>0?`Better than <b>${r.beatPct}%</b> of today's players`:'',duelRank().replace(/^ · /,''),r.boards.week.me&&r.boards.week.me.rank<=9?'In this week\'s top nine':''].filter(Boolean);
    rank=bits.length?`<p class="rank">${bits.join(' · ')}</p>`:''}
  const streak=scored&&st&&st.current&&(st.current>1||st.best<=1)?`<p class="streakline"><i></i><b>${st.current}-day streak</b><span>best ${st.best}</span></p>`:scored&&st&&st.best>1?`<p class="streakline"><i></i><b>New streak</b><span>best ${st.best}</span></p>`:'';
  const pv=D&&D.preview?`<div class="peek">${peekHTML(D.preview)}</div>`:scored&&starWon.size<3?'<p class="meta">Lock all three ★ lock-first squares to see tomorrow\'s clues.</p>':'';
  const sub=D&&D.subreddit?`r/${esc(D.subreddit)}`:'the subreddit';
  const more=`<div class="more"><h3>What next?</h3><pre class="sharetxt" aria-label="Your result, ready to share">${esc(resultText(s))}</pre>
    <div class="acts">${canComment(r,scored)?'<button id="ePost" class="primary">Post in the comments</button>':''}<button id="eComment"${canComment(r,scored)?'':' class="primary"'}>Share my result</button>${online&&D&&D.crew?`<button id="eCrew" aria-expanded="${crewOpen?'true':'false'}">${crewButton(D.crew)}</button>`:''}${online?`<button id="eJoin">Join ${sub}</button>`:''}</div>
    ${online?`<label class="toggle"><input type="checkbox" id="eNotify"${D&&D.notify?' checked':''}><span>Notify me when tomorrow's cube is out</span></label>`:''}
    ${online&&D&&D.loggedIn?`<label class="toggle"><input type="checkbox" id="eFeature"${D.feature!==false?' checked':''}><span>Show my run if it's the play of the week</span></label>`:''}
    <p class="next">Next cube in <b id="eNext">${untilNext()}</b></p></div>${crewOpen&&online&&D&&D.crew?`<div class="crewBox" id="eCrewBox"><h3>${crewTitle(D.crew)}</h3>${crewPanelHTML(D.crew)}</div>`:''}`;
  const tabs=[['points','Points'],...(r?[['boards','Boards']]:[]),...(D&&D.event?[['event',esc(D.event.event.title)]]:[])];
  const panel=t=>t==='points'?pointsTable(s,pen):t==='boards'?boardsHTML(r):t==='event'?`<div class="event">${eventHTML(D.event)}</div>`:'';
  el.innerHTML=`${resHead(total,fmt(t1+t2),scored&&me?me.rank:0,s.name,pen,r?r.boards.day.players:0)}
  ${rank}${streak}${scored?duelsHTML(D&&D.duels||[],!!r&&!(D&&D.my.forfeit)):''}${guest&&daily&&!tkUsed?'':more}${pv}
  <div class="tabs" role="tablist">${tabs.map(([k,l])=>`<button role="tab" data-tab="${k}" aria-selected="${endTab===k}">${l}</button>`).join('')}</div>
  <div class="tabpanel" id="eTab"${endTab?'':' hidden'}>${endTab?panel(endTab):''}</div>`;
  el.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{endTab=endTab===b.dataset.tab?'':b.dataset.tab;if(endTab)journey.interaction('view_board',endTab);renderEndCard()});
  wireSides(el);
  wireDuels(el,d=>{if(D)D.duels=d;journey.interaction('challenge',String(d.length));renderEndCard()});
  if($('eClose'))$('eClose').onclick=()=>{el.hidden=true;$('showRes').hidden=false;landCube()};
  if($('eComment'))$('eComment').onclick=()=>void openShare(s,total,scored&&me?me.rank:0);
  if($('ePost'))$('ePost').onclick=()=>askPost(total,me,r.boards.day.players);
  if($('eResend'))$('eResend').onclick=()=>{const u=readUnsent();if(!u)return;sendFail='';renderEndCard();void deliverRun(u)};
  // the crew box opens under What next: start one, or see who has played
  if($('eCrew'))$('eCrew').onclick=()=>{crewOpen=!crewOpen;if(crewOpen)journey.interaction('end_crew');renderEndCard()};
  if($('eCrewBox'))wireCrew($('eCrewBox'),crewChanged);
  if($('eSignup'))$('eSignup').onclick=()=>{journey.interaction('signup_prompt','results');showLoginPrompt()};
  if($('eJoin'))$('eJoin').onclick=async()=>{$('eJoin').disabled=true;journey.interaction('join');const j=await joinSub();$('eJoin').textContent=j?'Joined':lastError||'Try again';if(!j)$('eJoin').disabled=false};
  if($('eNotify'))$('eNotify').onchange=async e=>{const on=e.target.checked;journey.interaction(on?'notify_on':'notify_off');const n=await setNotify(on);if(n&&D)D.notify=n.notify;else{e.target.checked=!on;$('eNext').textContent=lastError||'Notifications are unavailable'}};
  if($('eFeature'))$('eFeature').onchange=async e=>{const on=e.target.checked;journey.interaction(on?'feature_on':'feature_off');const n=await setFeature(on);if(n&&D)D.feature=n.feature;else{e.target.checked=!on;$('eNext').textContent=lastError||'Could not save that. Try again.'}};
}
// the result as the player's own comment on the daily post: only for today's counted run, once
function canComment(r,scored){let pid;try{pid=context.postId}catch(e){}return !!(scored&&r&&r.counted&&pid&&D&&!D.my.commented&&!D.pastBoards)}
function askPost(total,me,players){
  const text=resultCommentText({cubeNo:D.cubeNo,tier:P.tier,time:t1+t2,points:total,stars:starWon.size,rank:me&&me.rank,players});
  ask('Post your result?',`<pre class="sharetxt">${esc(text)}</pre><p class="meta">It goes in this post's comments under your username. No numbers from the cube, so no spoilers.</p>`,[
    ['Cancel'],['Post',async()=>{const b=$('ePost');if(b){b.disabled=true;b.textContent='Posting…'}journey.interaction('share','comment');
      const ok=await postResult();
      if(ok&&D){D.my.commented=true;if(b)b.textContent='Posted';return}
      if(b){b.disabled=false;b.textContent=lastError||'Try again'}},'primary']])}
// sharing: a picture of the result, points first (no digits, so no spoilers), and the
// post's link so whoever sees it can tap through and play
async function openShare(s,total,rank){const b=$('eComment');if(b)b.disabled=true;
  const txt=resultText(s);let pid;try{pid=context.postId}catch(e){}
  const url=postUrl(D&&D.subreddit||undefined,pid)??(pid?undefined:pageUrl()),title=`Nonet${D?` No.${D.cubeNo}`:''}`;
  const card=await renderCard({cubeNo:D?D.cubeNo:undefined,date:longDate(today),level,levelName:LEVEL_NAMES[level],mode:P.tier===PRACTICE?s.name:rotName(P.tier),
    points:total,time:fmt(t1+t2),stars:starWon.size,wrong,hints:hintsUsed,rank,subreddit:D&&D.subreddit||'',crew:daily?crewCard(D&&D.crew):undefined}).catch(()=>undefined);
  if(b)b.disabled=false;
  if(!card){copyResult(txt);return}
  journey.interaction('share','open');
  ask('Share your result',`<img class="sharecard" width="1080" height="1350" alt="Your result card: ${num(total)} points in ${fmt(t1+t2)}">`,[
    ['Copy text',ev=>copyResult(txt,ev)],
    ['Save image',()=>{journey.interaction('share','save');saveImage(card.dataUrl,`nonet-${D?D.cubeNo:'cube'}.png`)}],
    ['Share',()=>void shareOut(card.blob,title,txt,url),'primary']]);
  $('modalBody').querySelector('img').src=card.dataUrl}
// the picture and link through the phone's share sheet; where the webview can't share files,
// Reddit's own share sheet sends the post link with the result line
async function shareOut(blob,title,txt,url){const r=await shareImage(blob,title,shareText(txt,url));
  if(r!=='unsupported'){journey.interaction('share',r==='shared'?'image':'cancel');return}
  journey.interaction('share','link');
  try{await showShareSheet({title,text:shareText(txt,undefined)})}catch(e){copyResult(shareText(txt,url))}}
const pageUrl=()=>/^https?:$/.test(location.protocol)?location.href.split('#')[0]:undefined;
function copyResult(txt,ev){journey.interaction('share','comment');
  const done=()=>{const b=$('eComment');if(b)b.textContent='Copied. Paste it in the thread';try{if(ev)exitExpandedMode(ev)}catch(e){}};
  navigator.clipboard.writeText(txt).then(done,()=>{ask('Your result','<pre class="copy"></pre><p>Copy this, then paste it in the post\'s comments.</p>',[['Done',null,'primary']]);$('modalBody').querySelector('pre').textContent=txt})}
$('showRes').onclick=()=>{if(!runScore||coverDone){void tx.leave({covered:showSplash});return}$('results').hidden=false;$('showRes').hidden=true};
setInterval(()=>{const n=$('eNext');if(n&&!$('results').hidden)n.textContent=untilNext()},30000);
function pointsTable(s,pen){return `<table>
   ${s.tut?'':`<tr><td>Dial in turns</td><td>${s.turnPts} / 300</td></tr><tr class="sub"><td>${turns} used, fewest ${s.par}</td><td></td></tr>
   <tr><td>Dial in speed</td><td>${s.sp1} / 200</td></tr><tr class="sub"><td>${fmt(t1)} vs ${fmt(s.T1)} target</td><td></td></tr>`}
   <tr><td>Fill in speed</td><td>${s.sp2} / 300</td></tr><tr class="sub"><td>${fmt(t2)} vs ${fmt(s.T2)} target (${blanks} squares)</td><td></td></tr>
   <tr><td>Fill in accuracy</td><td>${s.acc} / 200</td></tr><tr class="sub"><td>${wrong} wrong lock${wrong===1?'':'s'} × −25</td><td></td></tr>
   <tr><td>Lock-first squares</td><td>${s.starPts} / 150</td></tr><tr class="sub"><td>${starWon.size} of 3 locked before any other square</td><td></td></tr>
   ${s.tut?'':`<tr><td>No-helper bonus</td><td>${s.bonus} / 100</td></tr><tr class="sub"><td>${hintsUsed} helper${hintsUsed===1?'':'s'} used</td><td></td></tr>`}
   <tr><td>Subtotal × ${s.mult}</td><td>${s.raw} × ${s.mult}</td></tr>
   ${pen<1?`<tr><td>Retry</td><td>× ${pen}</td></tr>`:''}
  </table>`}
// the full-screen leaderboard: one tab per board, a ranked table with the top three called out, and Back
let bvBack=null,bvFrom=null;
function boardTable(b){if(!b.top.length)return '<p class="bv-empty">Nobody has finished this one yet.</p>';
  const tr=x=>{const mine=b.me&&b.me.rank===x.rank,cls=[x.rank<=3?`p${x.rank}`:'',mine?'mine':''].filter(Boolean).join(' ');
    return `<tr${cls?` class="${cls}"`:''}><td>${x.rank}</td><td class="bv-name">${esc(x.name)}${mine?'<small>you</small>':''}</td><td>${num(x.score)}</td></tr>`};
  const tail=b.me&&b.me.rank>b.top.length?`<tr class="gap" aria-hidden="true"><td colspan="3">⋯</td></tr>${tr({...b.me,name:b.me.name||'you'})}`:'';
  return `<p class="bv-meta"><b>${num(b.players)}</b> player${b.players===1?'':'s'}${b.me?` · you're <b>#${b.me.rank}</b>`:''}</p>
    <table class="bv-table"><thead><tr><th scope="col">Rank</th><th scope="col">Player</th><th scope="col">Points</th></tr></thead><tbody>${b.top.map(tr).join('')}${tail}</tbody></table>`}
function showBoards(boards,{kicker='',back=null}={}){const v=$('lbView'),list=[boards.day,boards.week].filter(Boolean),tabs=v.querySelector('.bv-tabs');
  bvBack=back;bvFrom=document.activeElement;$('lbKicker').textContent=kicker;
  const pick=i=>{tabs.querySelectorAll('button').forEach((t,j)=>{t.setAttribute('aria-selected',i===j);t.tabIndex=i===j?0:-1});$('lbBody').innerHTML=boardTable(list[i]);$('lbBody').setAttribute('aria-labelledby',`lbTab${i}`)};
  tabs.innerHTML=list.map((b,i)=>`<button type="button" role="tab" id="lbTab${i}" aria-controls="lbBody">${esc(b.label)}</button>`).join('');
  tabs.querySelectorAll('button').forEach((t,i)=>{t.onclick=()=>pick(i);t.onkeydown=e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){const n=(i+(e.key==='ArrowRight'?1:list.length-1))%list.length;pick(n);tabs.children[n].focus()}}});
  pick(0);v.hidden=false;v.scrollTop=0;$('lbTitle').focus()}
function hideBoards(ev){const v=$('lbView');if(v.hidden)return;v.hidden=true;const b=bvBack;bvBack=null;if(b)b(ev);else if(bvFrom&&bvFrom.focus)bvFrom.focus()}
$('lbBack').onclick=hideBoards;
addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('lbView').hidden){e.preventDefault();hideBoards(e)}});
function boardsHTML(r){const row=b=>`<div class="board"><h4>${esc(b.label)} · ${num(b.players)} player${b.players===1?'':'s'}</h4><ol>${b.top.map(x=>`<li${b.me&&b.me.rank===x.rank?' class="mine"':''}><span>${x.rank}. ${esc(x.name)}</span><span>${num(x.score)}</span></li>`).join('')}${b.me&&b.me.rank>b.top.length?`<li class="mine"><span>${b.me.rank}. you</span><span>${num(b.me.score)}</span></li>`:''}</ol></div>`;
  return row(r.boards.day)+row(r.boards.week)}

// sends a finished run of today's cube; only the first finished run each day counts
async function submitRun(){
  if(!daily||tkUsed)return;
  if(!online){if(guestId)try{localStorage.setItem(PENDING,JSON.stringify({day:today,tier:P.tier,guest:guestId,stats:runStats(),log:moveLog,total:runScore.total,stars:starWon.size}))}catch(e){}
    journey.interaction('guest_finish');renderEndCard();return}
  if(sent){lastScore=null;if(D&&D.my.score!==undefined)lastScore={counted:false,total:D.my.score,boards:D.boards,beatPct:0};renderEndCard();return}
  sent=true;
  const req={day:today,tier:P.tier,stats:runStats(),log:moveLog};
  keepUnsent(req);
  await deliverRun(req);
}
// the end card's line while a run is on its way, or why it didn't arrive
let sendFail='',canResend=false;
async function deliverRun(req){
  sendFail='';canResend=false;
  const r=await sendWithRetry(req);
  journey.endedByServer();
  if(!r){canResend=!(lastStatus>=400&&lastStatus<500&&lastStatus!==429);if(!canResend)clearUnsent();
    sendFail=lastError||'could not reach the server.';renderEndCard();return}
  clearUnsent();
  lastScore=r;
  if(D){D.my={...D.my,tier:P.tier,score:r.total,starsWon:starWon.size};D.streak=r.streak;D.boards=r.boards;D.event=r.event;D.preview=r.preview;D.stats=r.stats;D.duels=r.duels;D.crew=r.crew;renderSplashExtras();splashTwist()}
  renderEndCard();
}

// ---------- render ----------
function render(){
  if(!P)return;
  const T=TIERS[P.tier];
  const nClues=P.given.filter(Boolean).length,home=locked.reduce((n,l,i)=>n+(l&&P.given[i]===vals[i]?1:0),0);
  aligned=home===nClues||computeAligned();
  if(stage===1&&aligned&&!gaveUp){finishStage1()}
  const bad=new Set();
  for(const g of groups){const seen={};for(const i of g)if(vals[i]){(seen[vals[i]]??=[]).push(i)}
    for(const k in seen)if(seen[k].length>1)seen[k].forEach(i=>bad.add(i))}
  const by={};if(sel>=0)for(const k of lineIdxOf[sel])(by[Math.floor(k/6)]??=[]).push(k);
  const la=new Set(),lb=new Set(),okSet=new Set(),twin=new Set(),done=new Set(),ov=new Set();
  const complete=l=>{const vs=l.map(i=>vals[i]);return vs.every(Boolean)&&new Set(vs).size===9};
  if(stage>=2)for(const l of lines)if(complete(l))l.forEach(i=>okSet.add(i));
  if(stage===1&&sel>=0)for(const l of lines){if(!l.includes(sel))continue;const cl=l.filter(i=>locked[i]);if(cl.length>=2&&cl.every(i=>P.given[i]===vals[i]))l.forEach(i=>done.add(i))}
  const settled=stage===1&&!gaveUp?settledCells():new Set();
  if(sel>=0)Object.keys(by).sort().forEach((ax,n)=>{const arr=by[ax],l=lines[arr[lc%arr.length]];
    const tgt=stage>=2&&complete(l)?done:(n===0?la:lb);l.forEach(i=>tgt.add(i));
    // the whole line of nine is blue. A ring's two lines share six squares, so the three squares only this
    // line has hold the same three digits as the three across the cube that it leaves out. When the tapped
    // square is one of those three, both sets of three are dashed.
    const k=arr[lc%arr.length],q=ringOf(k),oth=new Set(lines[k^1]),own=l.filter(i=>!oth.has(i));
    if(tgt!==done)l.forEach(i=>ov.add(i));
    if(stage===2&&own.includes(sel)){const L=new Set(l);own.forEach(i=>twin.add(i));for(const i of ringCells(q))if(!L.has(i))twin.add(i)}});
  const showHome=stage>1||!T.hideHome||aligned;
  // a suggested square stays marked through its pulse and hold, or until Fill in is over
  if(hintCell>=0&&stage!==2)hintCell=-1;
  cells.forEach((_,i)=>stickers[i].forEach(s=>{
    s.classList.toggle('hinted',i===hintCell);if(i!==hintCell)s.classList.remove('hintme','hintquiet');
    if(vals[i]){if(s.dataset.v!=String(vals[i])){s.innerHTML=digitSVG(vals[i]);s.dataset.v=vals[i]}}
    else if(pm[i]){const d=Math.log2(pm[i]&-pm[i]);if(s.dataset.v!=='p'+d){s.innerHTML=digitSVG(d).replace('class="dg"','class="dg pen"');s.dataset.v='p'+d}}
    else{s.textContent='';s.dataset.v=''}
    s.classList.toggle('given',locked[i]);s.classList.toggle('bad',bad.has(i)&&stage===1);
    s.classList.toggle('sel',i===sel);s.classList.toggle('la',la.has(i)&&i!==sel);s.classList.toggle('lb',lb.has(i)&&i!==sel&&!la.has(i));s.classList.toggle('done',done.has(i)&&i!==sel&&!la.has(i)&&!lb.has(i));s.classList.toggle('star',stage===2&&stars.has(i)&&!vals[i]&&!regularLocked);s.classList.toggle('starwon',starWon.has(i));s.classList.toggle('ok',okSet.has(i));
    s.classList.toggle('home',stage===1&&locked[i]&&showHome&&(aligned||P.given[i]===vals[i]));s.classList.toggle('twin',twin.has(i));s.classList.toggle('ov',ov.has(i));s.classList.toggle('settled',settled.has(i));
  }));
  const left=vals.filter(v=>!v).length;
  if(stage===2&&P.k>0&&blanks&&left<=blanks/2)journey.progress(.75,'half_filled');
  if(stage===2&&left===0&&bad.size===0)finishStage2();
  if(stage<3)saveSoon();
  // one thin bar for the whole run: Dial in is the first half when there are turns, Fill in the rest
  const tot=blanks||P.start.filter(v=>!v).length,fill=stage===1?0:stage===3?1:tot?1-left/tot:0;
  setBar('pAll',P.k===0?fill:stage===1?home/nClues/2:.5+fill/2);
  // retry and give up live on the pause screen; practice has no pause, so it keeps them here
  $('runbar').hidden=stage===3||!isPrac();
  music.update({stage,progress:stage===1?home/nClues:tot?1-left/tot:1,lines:stage===2?lines.reduce((n,l)=>n+(complete(l)?1:0),0):0,gaveUp});
  showTip();
  $('padbox').hidden=stage!==2;
  // while turning or filling in, the screen is locked in place so a stray swipe can't scroll the top out of view
  document.documentElement.classList.toggle('playing',stage===1||stage===2);
  $('suggest').disabled=hintsLeft<=0;$('suggest').hidden=isPrac()||stage===3||!P;
  $('flatBtn').disabled=hintsLeft<=0||flatOn;$('flatBtn').hidden=$('hCount').hidden=$('suggest').hidden;
  $('hN').textContent=`${hintsLeft}/${helpsMax()}`;
  if(flatOn)flatBuild(); // a new number or selection shows on the flattened cross too
  $('suggest').setAttribute('aria-label',`Suggest a ${stage===2?'square':'turn'}, ${hintsLeft} left`);
  $('mPencil').setAttribute('aria-pressed',!penMode);$('mPen').setAttribute('aria-pressed',penMode);
  // the walkthrough's next thing to tap
  const wk=isPrac()&&stage===2?walk:-1;
  cells.forEach((_,i)=>stickers[i].forEach(x=>x.classList.toggle('walkglow',wk===1&&i===walkCell)));
  $('pad').querySelectorAll('button').forEach(b=>b.classList.toggle('walkglow',(wk===2&&!penMode||wk===3&&penMode)&&+b.dataset.d===walkDigit));
  $('mPen').classList.toggle('walkglow',wk===3&&!penMode);
  stageEl.classList.toggle('aligned',stage===2);stageEl.classList.toggle('solved',stage===3);
  // the grid flashes yellow once when the cube lines up and once when it is solved; tutorials skip the align flash
  if(stage!==lastStage){if(lastStage>0&&((stage===2&&P.k>0)||stage===3)){stageEl.classList.add('gridflash');clearTimeout(flashT);flashT=setTimeout(()=>stageEl.classList.remove('gridflash'),900)}lastStage=stage}
  moments(home);
  updateStatus();
  placeArrows();
  if(glideFrom)glideCube();
}
// bigger moments as the cube comes together: a clue home pops, a finished line sweeps yellow,
// a finished face glows, and a word over the cube marks the big steps. A new cube starts quiet.
let mom=null;
function moments(home){
  const lineSet=new Set(),faceSet=new Set(),full=l=>{const vs=l.map(i=>vals[i]);return vs.every(Boolean)&&new Set(vs).size===9};
  if(stage>=2){lines.forEach((l,k)=>{if(full(l))lineSet.add(k)});groups.slice(0,6).forEach((g,k)=>{if(full(g))faceSet.add(k)})}
  const now={P,stage,home,lineSet,faceSet};
  const was=mom;mom=now;
  if(!was||was.P!==P||isPrac()&&stage===1)return;
  if(stage===1&&home>was.home)cells.forEach((_,i)=>{if(locked[i]&&P.given[i]===vals[i])stickers[i].forEach(x=>{if(!x.classList.contains('home'))return;x.classList.remove('pop');void x.offsetWidth;x.classList.add('pop')})});
  if(was.stage===1&&stage===2&&P.k>0){callout('Dialled in',`${turns} turn${turns===1?'':'s'} · ${fmt(t1)}`);return}
  if(was.stage===2&&stage===3&&!gaveUp){callout('Solved','');return}
  if(stage!==2)return;
  const newFaces=[...faceSet].filter(k=>!was.faceSet.has(k)),newLines=[...lineSet].filter(k=>!was.lineSet.has(k));
  newLines.forEach(k=>lines[k].forEach((c,n)=>stickers[c].forEach(x=>{x.classList.remove('sweep');void x.offsetWidth;x.style.animationDelay=`${n*40}ms`;x.classList.add('sweep')})));
  newFaces.forEach(k=>groups[k].forEach(c=>stickers[c].forEach(x=>{x.classList.remove('facedone');void x.offsetWidth;x.classList.add('facedone')})));
  // a finished line sweeps and a finished face glows on the cube itself, with no popup
}
let calloutT=0;
function callout(big,small){let el=$('moment');if(!el){el=document.createElement('div');el.id='moment';el.className='moment';el.setAttribute('role','status');stageEl.appendChild(el)}
  el.innerHTML=`<b>${esc(big)}</b>${small?`<span>${esc(small)}</span>`:''}`;el.classList.remove('go');void el.offsetWidth;el.classList.add('go');
  clearTimeout(calloutT);calloutT=setTimeout(()=>el.classList.remove('go'),1500)}
// stage progress: Align fills with the share of clues home, Fill with the share of blanks filled
function setBar(id,f){const p=Math.round(Math.max(0,Math.min(1,f))*100);const b=$(id);b.firstElementChild.style.width=p+'%';b.setAttribute('aria-valuenow',p)}
// a nudge, not the answer: a row or column of a face glows once every clue in it is back home.
// It needs two or more clues, so one digit landing by chance doesn't light anything up.
const faceLines=groups.slice(0,6).flatMap(g=>[0,1,2].flatMap(k=>[[g[3*k],g[3*k+1],g[3*k+2]],[g[k],g[k+3],g[k+6]]]));
function settledCells(){const out=new Set();
  for(const l of faceLines){const cl=l.filter(i=>locked[i]);if(cl.length>=2&&cl.every(i=>P.given[i]===vals[i]))l.forEach(i=>out.add(i))}
  return out}
function updateStatus(){
  if(!P)return;const T=TIERS[P.tier];
  const nClues=P.given.filter(Boolean).length,home=locked.reduce((n,l,i)=>n+(l&&P.given[i]===vals[i]?1:0),0);
  const t=stage===3?t1+t2:nowSec();
  $('timer').textContent=fmt(t);$('timer').hidden=isPrac()||stage===3&&!t1&&!t2;$('reveal').disabled=stage===3;
  $('status').textContent=gaveUp?'Answer shown · not scored':'';
  $('status').classList.toggle('win',stage===3);
  showMisses();
}
// wrong locks: an outlined padlock and a count. Each wrong lock costs 25 points: a "-25pts" shudders up
// from the square, and a beat later the padlock shudders and the count goes up.
// tips: no helper text in a scored run (it's all under ?). Practice shows one tip at a time, rotating.
const TIPS={1:['Tap a square, then use the arrows on its edges to rotate it horizontally or vertically.','Spot the same number twice on a face or a line? That\'s a conflict to correct.','Lines glow once nothing in it conflicts.','Fewest turns scores best, so look before you turn.'],
  // Fill in tips sit in the narrow space beside the pencil and lock-in tabs, so each is kept to a short line
  2:['Pencil in notes. Switch to ✓ when you\'re sure.','A wrong lock shakes off and costs 25 points.','Each face and each line of nine holds 1 to 9.','Tap a square to light up its two lines.','Tap again where two lines cross to switch.','Tap a middle square: its matches are dashed.','Start where only one digit fits.','6 and 9 have a yellow bar along the foot.']};

let tipN=0,tipStage=0;
// in Fill in the tip moves up beside the pad's tabs, where it can't fall behind the pad; while turning it sits under the cube
const hintHome=$('hint').nextElementSibling;
function showTip(){const h=$('hint'),list=isPrac()&&stage<3?TIPS[stage]:null;h.hidden=!list;
  const box=$('padbox');if(stage===2){if(h.parentNode!==box)box.prepend(h)}else if(h.parentNode===box)hintHome.before(h);
  if(!list)return;
  if(tipStage!==stage){tipStage=stage;tipN=0}h.textContent=stage===2?list[tipN%list.length]:`Tip · ${list[tipN%list.length]}`}
setInterval(()=>{if(!isPrac()||stage===3||$('hint').hidden)return;tipN++;const h=$('hint');h.classList.remove('tipin');void h.offsetWidth;h.classList.add('tipin');showTip()},7000);
// the wrong-lock count is no longer shown during play: a miss still shakes the square and shows its penalty
function showMisses(){}
function penaltyAt(el){if(!el)return;const r=el.getBoundingClientRect(),f=document.createElement('div');
  f.className='penalty';f.setAttribute('aria-hidden','true');f.innerHTML='−25<sub>pts</sub>';
  // just above the wrong square, centred on it, kept on screen
  f.style.left=`${Math.min(innerWidth-48,Math.max(48,r.left+r.width/2))}px`;f.style.top=`${Math.max(36,r.top-2)}px`;document.body.appendChild(f);setTimeout(()=>f.remove(),1300)}
// where a square is on screen: its tile in the flattened cross when that's showing, otherwise its sticker on the face nearest you
function shownSticker(c){const flat=[...document.querySelectorAll(`#net .st[data-c="${c}"]`)].find(x=>x.offsetParent&&x.getBoundingClientRect().width);
  return flat||stickers[c].slice().sort((a,b)=>facing(+b.dataset.f)-facing(+a.dataset.f))[0]}
setInterval(()=>{if(stage<3&&!gaveUp)updateStatus()},500);

cubeEl.addEventListener('click',e=>{const s=e.target.closest('.st');if(!s||moved||!P||stage===3)return;
  const c=+s.dataset.c;lc=c===sel?lc+1:0;sel=c;selFace=+s.dataset.f;hintArrow=null;focusFace(selFace);render();
  if(walk===1&&c===walkCell)walkTo(2)});
// a short buzz on phones that support it (Android; iOS webviews ignore it), off with reduced motion
const buzz=p=>{try{if(!matchMedia('(prefers-reduced-motion: reduce)').matches)navigator.vibrate?.(p)}catch(e){}};
function pressDigit(d){ensureRunning();
  if(stage!==2||sel<0||locked[sel]||vals[sel])return;
  if(d===0){pm[sel]=0;render();return}
  if(!penMode){pm[sel]=pm[sel]===(1<<d)?0:1<<d;music.sfx('pencil');render();if(walk===2&&sel===walkCell&&d===walkDigit&&pm[sel])walkTo(3);return}
  const g=vals.slice();g[sel]=d;
  const ok=solveCount(g,1,80000)[0]!==0;
  if(!ok){wrong++;logMove(logCode.miss(sel,d));missAt(sel);return}
  if(stars.has(sel)&&!regularLocked)starWon.add(sel);else if(!stars.has(sel))regularLocked=true;
  vals[sel]=d;pm[sel]=0;logMove(logCode.lock(sel,d));music.sfx('lock');buzz(faceCells[faceOfCell(sel)].every(i=>vals[i])?[12,40,24]:10);render();
  if(walk>=1&&walk<=3&&sel===walkCell)walkTo(4);
}
/** A wrong lock: a buzz, a −25 over the square, and the square goes red and pulses twice, on the cube and in the flattened cross. */
function missAt(c){buzz([30,40,30]);music.sfx('wrong');penaltyAt(shownSticker(c));
  const red=[...stickers[c],...document.querySelectorAll(`#net .st[data-c="${c}"]`)];red.forEach(x=>{x.classList.remove('shake','wrong');x.style.animation='';void x.offsetWidth;x.classList.add('wrong')});
  setTimeout(()=>red.forEach(x=>x.classList.remove('wrong')),1400);updateStatus()}
const pad=$('pad');
for(let d=1;d<=9;d++){const b=document.createElement('button');b.textContent=d;b.dataset.d=d;b.setAttribute('aria-label','Digit '+d);b.onclick=()=>pressDigit(d);pad.appendChild(b)}
const er=document.createElement('button');er.textContent='⌫';er.setAttribute('aria-label','Clear pencil marks');er.onclick=()=>pressDigit(0);pad.appendChild(er);
$('mPencil').onclick=()=>{penMode=false;render()};$('mPen').onclick=()=>{penMode=true;render()};

// ---------- turns ----------
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
function moveFor(fi,c,kind,dirSign){const f=F[fi],n=f.map(1,1),rowDir=sub(f.map(2,1),n),colDir=sub(f.map(1,2),n);
  const move=kind==='row'?rowDir:colDir,axisVec=kind==='row'?colDir:rowDir;const a=axisOf(axisVec),v=cells[c].c[a];
  const want=move.map(x=>x*dirSign);return[a,v,k3(rotV(n,a,1))===k3(want)?1:-1]}
function doTurn(m){ensureRunning();vals=turnArr(vals,...m);locked=turnArr(locked,...m);pm=turnArr(pm,...m);turns++;playerMoves.push(m);logMove(logCode.turn(m));music.sfx('turn');
  cells.forEach((x,i)=>{if(x.c[m[0]]===m[1])stickers[i].forEach(el=>{el.classList.remove('flash');void el.offsetWidth;el.classList.add('flash')})})}
function slide(kind,dirSign){
  if(sel<0||stage!==1)return;
  const m=moveFor(selFace,sel,kind,dirSign);
  doTurn(m);sel=rotCell(sel,m[0],m[2]);selFace=faceOfNormal.get(k3(cells[sel].n));hintArrow=null;render();
  if(isPrac())showHint(true);
}
// suggested turn: shortest path home from player moves + scramble, with adjacent cancellations
const inv=m=>[m[0],m[1],-m[2]];const isInv=(x,y)=>x[0]===y[0]&&x[1]===y[1]&&x[2]===-y[2];
function nextHomeMove(){const seq=[...playerMoves.slice().reverse().map(inv),...P.moves.slice().reverse().map(inv)];
  const st=[];for(const m of seq){if(st.length&&isInv(st[st.length-1],m))st.pop();else st.push(m)}return st[0]}
// a face's outward normal in screen space (x right, y down, z toward viewer)
function viewNormal(fi){const n=F[fi].map(1,1);const r=x=>x*Math.PI/180;
  let [x,y,z]=n;const cy=Math.cos(r(ry)),sy=Math.sin(r(ry));[x,z]=[x*cy+z*sy,-x*sy+z*cy];
  const cx=Math.cos(r(rx)),sx=Math.sin(r(rx));[y,z]=[y*cx-z*sx,y*sx+z*cx];return[x,y,z]}
const facing=fi=>viewNormal(fi)[2];
// shows the next turn home as a pulsing arrow; free in Practice, otherwise it uses one of the three
// a Fill in suggestion finds a square where only one digit fits and locks that digit in for you.
// The square pulses three times, holds its gold mark a moment, then goes back to a normal square.
// A suggested square never wins a lock-first bonus and never ends the lock-first run: only your own locks do.
function hintSquare(){const sol=answer();
  const order=singlesOrder(vals);let c=order[0];
  if(c===undefined){let best=10;for(let i=0;i<N;i++)if(!vals[i]){const n=peers[i].reduce((m,p)=>vals[p]?m&~(1<<vals[p]):m,0x3FE).toString(2).split('1').length-1;if(n<best){best=n;c=i}}}
  if(c===undefined)return;hintsLeft--;hintsUsed++;journey.interaction('hint');
  const fi=[0,1,2,3,4,5].filter(f=>stickers[c].some(x=>+x.dataset.f===f)).sort((a,b)=>facing(b)-facing(a))[0];
  sel=c;selFace=fi;hintArrow=null;focusFace(fi);render();
  hintCell=c;
  logMove(sol?logCode.helpLock(c,sol[c]):logCode.help);
  if(sol){vals[c]=sol[c];pm[c]=0;music.sfx('lock');buzz(10)}
  render();if(stage!==2)return;const marks=()=>[...stickers[c],...document.querySelectorAll(`#net .st[data-c="${c}"]`)];
  marks().forEach(el=>{el.classList.remove('hintme','hintquiet');el.style.animation='';void el.offsetWidth;el.classList.add('hintme')});
  setTimeout(()=>{if(hintCell===c)marks().forEach(el=>el.classList.add('hintquiet'))},HINT_PULSE);
  setTimeout(()=>{if(hintCell===c){hintCell=-1;render()}},HINT_HOLD);
  $('status').textContent=sol?'Only one digit fits here, so it\'s locked in for you.':'Only one digit fits in this square.'}
// the suggested square pulses three times (1.2s each), then holds its gold mark until HINT_HOLD
const HINT_PULSE=3600,HINT_HOLD=6000;
function showHint(free){
  if(stage===2&&!free&&hintsLeft>0){hintSquare();return}
  if(stage!==1||(!free&&hintsLeft<=0))return;const m=nextHomeMove();if(!m)return;
  const faces=[0,1,2,3,4,5].sort((a,b)=>facing(b)-facing(a));
  for(const fi of faces)for(const st of document.querySelectorAll(`#cube .face:nth-child(${fi+1}) .st`)){const c=+st.dataset.c;
    for(const [kind,dir,ai] of [['row',-1,0],['row',1,1],['col',-1,2],['col',1,3]]){const mm=moveFor(fi,c,kind,dir);
      if(mm[0]===m[0]&&mm[1]===m[1]&&mm[2]===m[2]){if(!free){hintsLeft--;hintsUsed++;logMove(logCode.help);journey.interaction('hint')}sel=c;selFace=fi;hintArrow=[fi,ai];render();return}}}
}
$('suggest').onclick=()=>showHint(false);
// flatten, one of the helpers (3 a run, 5 on Hard). First the main clock stops for up to 5 seconds while the player turns
// the cube and taps a square. Then, for 20 seconds on a clock of its own, the square's two lines of nine
// are laid flat as a cross, every face they pass through shown whole and the picked face ringed. Under it,
// the numbers on the matching dashed squares across the cube are offered as what the square could be.
const PICK_MS=5000,FLAT_MS=20000;
let flatEnd=0,flatTick=0,flatFace=-1,flatAnchor=-1,pickEnd=0;
const v3=(a,b,k=1)=>a.map((x,i)=>x+k*b[i]);
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
// one line of nine through the selected square, laid out in order along `along` as seen from its face.
// A ring of twelve holds two lines; the shown one skips three squares on one end face (the far squares).
function crossStrip(along,across,n0,at=sel){const lv=dot(cells[at].c,across);
  const ring=[...Array(N).keys()].filter(i=>dot(cells[i].n,across)===0&&dot(cells[i].c,across)===lv);
  const ks=lineIdxOf[at].filter(k=>lines[k].every(i=>ring.includes(i)));const k=ks[lc%ks.length];const L=new Set(lines[k]);
  const ang=i=>{const q=v3(cells[i].c,cells[i].n,.5);return Math.atan2(dot(q,along),dot(q,n0))};
  const ord=ring.slice().sort((x,y)=>ang(x)-ang(y));const st=ord.findIndex((i,x)=>!L.has(i)&&L.has(ord[(x+1)%12]));
  const other=new Set(lines[k^1]);
  return {strip:[...Array(9)].map((_,x)=>ord[(st+1+x)%12]),far:ring.filter(i=>!L.has(i)),own:lines[k].filter(i=>!other.has(i))}}
// what the far squares say about the selected square: if it is one of the three squares only its line has,
// it must hold one of the numbers on the three far squares, less those already used beside it
function farDigits(S){if(!S.own.includes(sel))return null;const far=S.far.map(i=>vals[i]).filter(Boolean);
  const used=new Set(S.own.filter(i=>i!==sel).map(i=>vals[i]).filter(Boolean));const ds=far.filter(d=>!used.has(d)).sort((x,y)=>x-y);
  // with all three far squares filled the list is complete; with fewer it is only some of the options
  ds.full=far.length===3;return ds}
// the cross is rebuilt only when something on it changes (a tap, a number, a resize); the clock ticks on its own
function flatBuild(){const net=$('net'),g=net.querySelector('.ngrid');if(!flatOn||net.hidden||sel<0)return;g.textContent='';
  const f=F[flatFace],n=f.map(1,1),R=v3(f.map(2,1),n,-1),D=v3(f.map(1,2),n,-1);
  const H=crossStrip(R,D,n,flatAnchor),V=crossStrip(D,R,n,flatAnchor),hx=H.strip.indexOf(flatAnchor),vy=V.strip.indexOf(flatAnchor);
  // the faces sit edge to edge, each with a wide border round its squares, and the cross spans the page's width
  const nc=$('nCands'),row=getComputedStyle(net).flexDirection==='row',room=row?Math.min(net.clientWidth-nc.offsetWidth-24,net.clientHeight-56):Math.min(net.clientWidth,net.clientHeight-60-nc.offsetHeight-12),p=Math.max(3,Math.round(room/100)),
    u=Math.floor((room-6*p)/9),k=u/60,F3=3*u+2*p;
  const pos=c=>Math.floor(c/3)*F3+p+(c%3)*u,size=3*F3;g.style.width=g.style.height=`${size}px`;
  const block=(c,r,w,h,cls)=>{const b=document.createElement('div');b.className=cls;b.style.left=`${Math.floor(c/3)*F3}px`;b.style.top=`${Math.floor(r/3)*F3}px`;
    b.style.width=`${w/3*F3}px`;b.style.height=`${h/3*F3}px`;g.appendChild(b)};
  const cell=(ci,c,r)=>{const src=stickers[ci]?.[0];if(!src)return;const w=document.createElement('div');w.className='xcell';
    w.style.left=`${pos(c)}px`;w.style.top=`${pos(r)}px`;w.style.scale=String(k);const st=src.cloneNode(true);st.classList.remove('flash','sweep','hintme','shake','walkglow','wrong');if(!st.classList.contains('hinted'))st.style.animation='none';st.style.left=st.style.top='5px';
    st.style.setProperty('--shade',faceShade[+src.dataset.f]);w.appendChild(st);g.appendChild(w)};
  const fc=Math.floor(hx/3)*3,fr=Math.floor(vy/3)*3;
  // every face the two lines cross is shown whole: the rest of a face sits beside its line's squares,
  // a step across the line (down for the line across, right for the line down)
  const at=(ci,step,d)=>idx.get(key(cells[ci].n,v3(cells[ci].c,step,d)));
  for(let t=0;t<9;t+=3){if(t!==fc){block(t,fr,3,3,'xband');H.strip.slice(t,t+3).forEach((ci,x)=>{for(let r=0;r<3;r++)cell(at(ci,D,fr+r-vy),t+x,fr+r)})}
    if(t!==fr){block(fc,t,3,3,'xband');V.strip.slice(t,t+3).forEach((ci,y)=>{for(let c=0;c<3;c++)cell(at(ci,R,fc+c-hx),fc+c,t+y)})}}
  block(fc,fr,3,3,'xband xface');
  for(let j=0;j<3;j++)for(let i=0;i<3;i++)cell(idx.get(key(n,v3(v3(n,R,i-1),D,j-1))),fc+i,fr+j);
  // the numbers the far squares allow here, from either line through the square
  const sf=F[selFace],sn=sf.map(1,1),sR=v3(sf.map(2,1),sn,-1),sD=v3(sf.map(1,2),sn,-1);
  const all=[farDigits(crossStrip(sR,sD,sn)),farDigits(crossStrip(sD,sR,sn))].filter(Boolean),full=all.filter(x=>x.full);
  // a complete list wins (two complete lists narrow each other); otherwise show every far number seen
  const ds=full.length?full.reduce((a,b2)=>a.filter(d=>b2.includes(d))):all.length?[...new Set(all.flat())].sort((x,y)=>x-y):null;
  const applies=all.length>0,sure=full.length>0;
  $('nDigits').innerHTML=ds&&!vals[sel]?ds.map(d=>`<i>${digitSVG(d)}</i>`).join(''):'';
  $('nCandTxt').textContent=vals[sel]?'This square already has a number. Tap another square on the board.':ds&&ds.length?(sure?'Must be one of':'Could be'):
    applies?'The matching dashed squares across the cube are still empty.':'Matching numbers only apply to the three squares on a line\'s middle face. Tap one of those.'}
function flatClock(){const left=$('nWhy').hidden?Math.max(0,flatEnd-Date.now()):whyLeft;clockDraw(left,FLAT_MS);if(left<=0)flatStop()}
// one clock for both steps, in the same place at the top of the stage, with the fold-back button in it
function clockDraw(left,total){$('fTime').textContent=`0:${String(Math.ceil(left/1000)).padStart(2,'0')}`;$('fclock').style.setProperty('--left',String(left/total))}
function pickDraw(){const left=Math.max(0,pickEnd-Date.now());clockDraw(left,PICK_MS);if(left<=0){const fi=[0,1,2,3,4,5].sort((a,b)=>facing(b)-facing(a))[0],n=F[fi].map(1,1);pickFace(fi,idx.get(key(n,n)))}}
function flatStart(){if(flatOn||hintsLeft<=0||!P||stage===3)return;ensureRunning();hintsLeft--;hintsUsed++;logMove(logCode.help);journey.interaction('flatten');
  flatOn=true;holdClock();pickEnd=Date.now()+PICK_MS;$('pick').hidden=$('fclock').hidden=false;pickDraw();flatTick=setInterval(pickDraw,100);render()}
function pickFace(fi,c){if(!flatOn||!$('net').hidden)return;sel=c;selFace=fi;lc=0;hintArrow=null;render();clearInterval(flatTick);releaseClock();$('pick').hidden=true;
  flatFace=fi;flatAnchor=c;flatEnd=Date.now()+FLAT_MS;$('net').hidden=false;flatBuild();flatClock();flatTick=setInterval(flatClock,200)}
function flatStop(){if(!flatOn)return;if(!$('nWhy').hidden)why(false);flatOn=false;clearInterval(flatTick);releaseClock();$('pick').hidden=$('net').hidden=$('fclock').hidden=true;render()}
$('flatBtn').onclick=flatStart;$('netDone').onclick=flatStop;
// reading the explanation stops both clocks; closing it starts them again where they were
let whyLeft=0;
function why(open){if(open===!$('nWhy').hidden)return;
  if(open){whyLeft=Math.max(0,flatEnd-Date.now());clearInterval(flatTick);holdClock()}
  else{flatEnd=Date.now()+whyLeft;releaseClock();if(flatOn){clearInterval(flatTick);flatTick=setInterval(flatClock,200)}}
  $('nWhy').hidden=!open;$('nInfo').setAttribute('aria-expanded',String(open))}
$('nInfo').onclick=e=>{e.stopPropagation();why($('nWhy').hidden)};$('nWhyOk').onclick=e=>{e.stopPropagation();why(false)};
// while picking, a tap on the cube chooses that face instead of a square
cubeEl.addEventListener('click',e=>{if(!flatOn||$('pick').hidden)return;const s=e.target.closest('.st');if(!s||moved)return;
  e.stopPropagation();pickFace(+s.dataset.f,+s.dataset.c)},true);
// the picked face stays put for the whole flatten. Any square can be tapped to fill it in, but only a tap on
// the picked face moves the cross's lines
$('net').addEventListener('click',e=>{e.stopPropagation();const s=e.target.closest('.st');if(!s)return;if(+s.dataset.f===flatFace)flatAnchor=+s.dataset.c;
  const real=faceEls[+s.dataset.f].querySelector(`.st[data-i="${s.dataset.i}"][data-j="${s.dataset.j}"]`);moved=false;real?.click()});
window.addEventListener('resize',()=>flatBuild());

$('restart').onclick=askRetry;$('spRetry').onclick=askRetry;
// giving up asks first, and offers today's retry instead when there is one
$('reveal').onclick=askGiveUp;$('spGiveUp').onclick=askGiveUp;
document.addEventListener('click',e=>{if(moved||sel<0)return;if(!e.target.isConnected||e.target.closest('.st,button,.seg'))return;sel=-1;hintArrow=null;zoom=1;apply();render()});
document.addEventListener('keydown',e=>{if(sel<0||tx.busy)return;if(/^[1-9]$/.test(e.key))pressDigit(+e.key);else if(e.key==='Backspace'||e.key==='0')pressDigit(0)});

// ---------- turn arrows drawn on the selected face, in 3D ----------
const ARW=[['row',-1,'◀','Rotate left'],['row',1,'▶','Rotate right'],['col',-1,'▲','Rotate up'],['col',1,'▼','Rotate down']];
const arrowEls=[];
document.querySelectorAll('#cube .face').forEach((el,fi)=>{
  arrowEls[fi]=ARW.map(([kind,dir,g,label])=>{const a=document.createElement('button');a.className='arw';a.textContent=g;a.setAttribute('aria-label',label);a.hidden=true;
    a.addEventListener('pointerdown',e=>e.stopPropagation());
    a.addEventListener('click',e=>{e.stopPropagation();slide(kind,dir)});el.appendChild(a);return a});
});
function placeArrows(){
  arrowEls.flat().forEach(a=>{a.hidden=true;a.classList.remove('pulse')});
  if(stage!==1||sel<0)return;
  const st=stickers[sel].find(x=>+x.dataset.f===selFace);if(!st)return;
  const i=+st.dataset.i,j=+st.dataset.j,[L,R,U,D]=arrowEls[selFace];
  const put=(a,x,y)=>{a.style.left=x+'px';a.style.top=y+'px';a.hidden=false};
  put(L,i*60-15,j*60+15);put(R,i*60+45,j*60+15);put(U,i*60+15,j*60-15);put(D,i*60+15,j*60+45);
  if(hintArrow&&hintArrow[0]===selFace)arrowEls[selFace][hintArrow[1]].classList.add('pulse');
}

// Practice is always open; a turns button opens today's cube at that tier (and locks it for the day)
document.querySelectorAll('#tierSeg button').forEach(b=>b.onclick=()=>{const t=+b.dataset.t;if(twistDay!==null&&t!==twistDay&&t!==4)return;
  document.querySelectorAll('#tierSeg button').forEach(x=>x.setAttribute('aria-pressed',x===b));
  if(t===PRACTICE){tier=PRACTICE;journey.start();newGame();return}
  if(daily&&P&&P.tier===t){if(paused)resume();return}
  journey.start();void playDaily(t)});

// ---------- view rotation ----------
let rx=-28,ry=-38,moved=false;
// light, not colour, separates faces: the face pointing most up is sheet, then right and left shades
// a face's shade only changes when it crosses into another lighting band, so it is written only then:
// writing it on every frame of a drag would restyle all 54 squares each time
const faceShade=[];
function shadeFaces(){faceEls.forEach((el,fi)=>{const [x,y]=viewNormal(fi),v=y<-.5?'var(--cell-top)':x>=0?'var(--cell-right)':'var(--cell-left)';
  if(faceShade[fi]!==v){faceShade[fi]=v;el.style.setProperty('--shade',v)}})}
// the room behind the cube turns with the view but doesn't lean in when a face is focused
const room=makeRoom(document.getElementById('room'));
const apply=()=>{cubeEl.style.transform=`scale(${scaleK*zoom}) rotateX(${rx}deg) rotateY(${ry}deg)`;
  room.set(rx,ry,scaleK,cubeEl.classList.contains('dragging'));shadeFaces()};
// tap to focus: a square tapped on a steep face turns the view until that face is in front,
// kept a little off square so the cube still reads as a cube, and the view leans in a touch
let zoom=1;
function focusFace(fi){zoom=1.08;
  if(facing(fi)<.8){const n=F[fi].map(1,1);
    if(n[1]!==0)rx=n[1]<0?-60:60;
    else{const base=n[0]===1?-90:n[0]===-1?90:n[2]===1?0:180;
      // stay on the side of the face we were already looking from, and take the short way round
      const side=(((ry-base)%360)+540)%360-180>=0?1:-1;let t=base+22*side;t+=Math.round((ry-t)/360)*360;ry=t;rx=-22}}
  apply()}
const stageEl=$('stage');let drag=null,dragFrame=0;
stageEl.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY,rx,ry};moved=false;cubeEl.classList.add('dragging')});
window.addEventListener('pointermove',e=>{if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
  if(Math.abs(dx)+Math.abs(dy)>6)moved=true;ry=drag.ry+dx*.5;rx=Math.max(-89,Math.min(89,drag.rx-dy*.5));
  // several moves can arrive in one frame; turn the cube once per frame, to the latest position
  if(!dragFrame)dragFrame=requestAnimationFrame(()=>{dragFrame=0;apply()})});
window.addEventListener('pointerup',()=>{drag=null;cubeEl.classList.remove('dragging');setTimeout(()=>moved=false,0)});
const tx=makeTransitions({cubeEl,faceEls,stageEl,view:()=>({rx,ry,scaleK}),apply});

// a cube to show behind the splash while today's loads; Play swaps in today's
window.addEventListener('resize',setH);// the page leaves exactly the pad's height free at the bottom, so the cube centres in what is left
const padRoom=()=>{const b=$('padbox'),r=$('stage').getBoundingClientRect(),h=b.hidden?0:b.offsetHeight,css=document.documentElement.style;css.setProperty('--padH',`${h}px`);
  // on wide screens the pad stands beside the board: centred on the board's area, never above its top
  css.setProperty('--padMid',`${Math.round(Math.max(r.top+r.height/2,r.top+h/2+28))}px`)};
// sizes are set on the next frame, not inside the observer: setting --padH there can resize the stage
// again in the same pass, which WebKit reports as a ResizeObserver loop
let roFrame=0;
if(typeof ResizeObserver!=='undefined'){const ro=new ResizeObserver(()=>{if(roFrame)return;roFrame=requestAnimationFrame(()=>{roFrame=0;padRoom();setH()})});ro.observe(document.getElementById('stage'));ro.observe($('padbox'))}setH();apply();applyTwistLock();newGame();void loadDaily();
// "Learn to play" on the card: straight into the guided practice cube, with no start screen first
if(openedAs==='practice'){openedDone=true;try{localStorage.removeItem(PRACTICED)}catch(e){}$('splash').classList.remove('is-loading');hideSplashNow();$('spPractice').click()}
// ---------- test tools (prototype only) ----------
const tkMsg=m=>{$('tkMsg').textContent=m};
// number pad layouts to compare for speed: A a row of five under the cube, B a phone keypad in the
// right thumb's reach, C a full-width keypad with tall keys. Kept per browser.
const PADS={A:'row of five',B:'keypad, right thumb',C:'keypad, full width'};
function setPad(k){pad.classList.remove('lay-A','lay-B','lay-C');pad.classList.add('lay-'+k);$('tkPad').textContent='Pad: '+k;try{localStorage.setItem('nonet-pad',k)}catch(e){}}
let padK='A';try{const v=localStorage.getItem('nonet-pad');if(v&&PADS[v])padK=v}catch(e){}
setPad(padK);
$('tkPad').onclick=()=>{const ks=Object.keys(PADS);padK=ks[(ks.indexOf(padK)+1)%ks.length];setPad(padK);tkMsg(`Pad ${padK}: ${PADS[padK]}.`)};
// keep the cube from turning when the panel is used, and remember whether it was open
const tk=$('testkit');['pointerdown','click'].forEach(ev=>tk.addEventListener(ev,e=>e.stopPropagation()));
try{if(localStorage.getItem('nonet-tk')==='1')tk.open=true}catch(e){}
tk.addEventListener('toggle',()=>{try{localStorage.setItem('nonet-tk',tk.open?'1':'0')}catch(e){}});
const answer=()=>{const r=solveCount(vals.map((v,i)=>v),1,200000);return r[0]>0?r[1]:null};
function lockFill(list){if(stage!==2){tkMsg('Fills work once the cube is dialled in. Use Dial in now first.');return}
  const sol=answer();if(!sol){tkMsg('The cube has a wrong digit in it, so there is no answer to fill from.');return}
  let n=0;for(const c of list){if(vals[c])continue;if(stars.has(c)&&!regularLocked)starWon.add(c);else if(!stars.has(c))regularLocked=true;vals[c]=sol[c];pm[c]=0;n++}
  tkMsg(n?`Filled ${n} square${n===1?'':'s'}.`:'Nothing left to fill there.');render()}
const needSel=()=>{if(sel<0){tkMsg('Tap a square first.');return false}return true};
const shownLine=()=>{const by={};for(const k of lineIdxOf[sel])(by[Math.floor(k/6)]??=[]).push(k);const ax=Object.keys(by).sort()[0];const arr=by[ax];return lines[arr[lc%arr.length]]};
$('tkAlign').onclick=()=>{if(stage!==1){tkMsg('Already aligned.');return}let m,g=0;while(stage===1&&(m=nextHomeMove())&&g++<40){doTurn(m);render()}tkMsg(`Aligned in ${turns} turn${turns===1?'':'s'}.`)};
$('tkCell').onclick=()=>{if(needSel())lockFill([sel])};
$('tkLine').onclick=()=>{if(needSel())lockFill(shownLine())};
$('tkFace').onclick=()=>{if(needSel())lockFill(groups[faceOfNormal.get(k3(cells[sel].n))])};
$('tkStars').onclick=()=>{if(!stars.size){tkMsg('No lock-first squares on this cube.');return}lockFill([...stars])};
$('tkWrong').onclick=()=>{if(!needSel())return;if(stage!==2||vals[sel]){tkMsg('Pick an empty square in Fill in.');return}const sol=answer();if(!sol)return;
  const d=sol[sel]%9+1;const was=penMode;penMode=true;pressDigit(d);penMode=was;render();tkMsg(`Tried ${d}. That cost 25 points.`)};
$('tkPencil').onclick=()=>{if(!needSel()||stage!==2)return;const sol=answer();if(!sol)return;let n=0;for(const c of shownLine())if(!vals[c]){pm[c]=1<<sol[c];n++}render();tkMsg(`Pencilled ${n} square${n===1?'':'s'} with the right digits.`)};
$('tkAllBut').onclick=()=>{if(stage!==2){tkMsg('Fills work once the cube is dialled in. Use Dial in now first.');return}const empty=vals.map((v,i)=>v?-1:i).filter(i=>i>=0);
  const keep=sel>=0&&!vals[sel]?sel:empty[empty.length-1];lockFill(empty.filter(i=>i!==keep));if(keep>=0){sel=keep;selFace=faceOfNormal.get(k3(cells[keep].n));render()}};

$('tkDay').onclick=()=>{if(online){tkMsg('Today is set on the server. A moderator can reset it from Redis; otherwise it resets at midnight Pacific time.');return}
  twistDay=null;try{localStorage.removeItem('nonet-twist')}catch(e){}applyTwistLock();tkMsg('Day reset: pick again.')};
// a run that used the test tools is never sent
tk.addEventListener('click',e=>{if(e.target.closest('.tk button'))tkUsed=true},true);
window.__test={get sel(){return sel},get P(){return P},get vals(){return vals},get stage(){return stage},get turns(){return turns},get moveLog(){return moveLog},runStats,slide,select:(c,f)=>{sel=c;selFace=f;render()},
  nextHomeMove,showBoards:()=>showBoards(D.boards,{kicker:`Nonet No.${D.cubeNo}`}),doTurn:m=>{doTurn(m);render()},pressDigit,setPen:v=>{penMode=v;render()},score,cells,solveCount,N};
