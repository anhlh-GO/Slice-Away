// App shell: loading, home/saga, HUD, popups, progression
import { A, loadAll } from './assets.js';
import { Game } from './game.js';
import { BonusRound } from './bonus.js';
import { BONUS } from './bonus-config.js';
import { unlockAudio, sfx, playMusic, setMusic, audioState, haptic } from './audio.js';

const $ = id => document.getElementById(id);
const SAVE_KEY = 'sliceaway.v1';
const save = Object.assign({ level: 1, coins: 0, sound: true, music: true, haptic: true, seen: {}, lives: 5, lifeT: 0, unlimUntil: 0, boosters: { 1: 0, 2: 0, 3: 0, 4: 0 }, free: {}, chapters: {} }, JSON.parse(localStorage.getItem(SAVE_KEY) || '{}'));
const persist = () => localStorage.setItem(SAVE_KEY, JSON.stringify(save));
Object.assign(audioState, { sound: save.sound, music: save.music, haptic: save.haptic });

const params = new URLSearchParams(location.search);
// ?shot=1: screenshot mode for tools/shots/render.mjs (no intro popups, no sound; window.__shot(n, set) loads a level)
const SHOT = params.has('shot');
const TAG_NAMES = ['normal', 'hard', 'superhard'];
const MECHANICS = {
  glass: ['ui_glass', 'Glass', 'Hit the <b>Glass</b> with your blade to break it!'],
  moving: ['ui_moving_merge', 'Moving Platform', 'Time your slice with the <b>Moving Platform</b>!'],
  seesaw: ['ui_seesaw', 'Seesaw', 'Drop objects onto the <b>Seesaw</b> to make it turn!'],
  bladeproof: ['ui_bladeproof', 'Bladeproof', '<b>Bladeproof</b> stops your blade and cannot be sliced!'],
  rotate: ['ui_rotating_Platform', 'Rotating Platform', 'Wait for an opening as the <b>Rotating Platform</b> spins!'],
  nail: ['ui_nail', 'Nail', '<b>Nail</b> holds the pinned object.'],
  metal: ['ui_metal', 'Metal', '<b>Metals</b> cannot be sliced and stop your blade on contact!'],
  solid: ['ui_metal', 'Metal', '<b>Metals</b> cannot be sliced and stop your blade on contact!'],
  ice: ['ui_ice', 'Ice', 'Break the <b>Ice</b> before slicing the object!'],
  bomb: ['ui_bomb', 'Bomb', 'The <b>Bomb</b> turns red after 2 hits. Hit it again and you lose!'],
  bouncer: ['ui_bouncer', 'Bouncer', 'The <b>Bouncer</b> makes objects bounce when they touch it!'],
  spawner: ['ui_spawner', 'Spawner', 'The <b>Spawner</b> sends out objects one by one until its counter reaches zero!'],
};

let game, cur = null, levelCache = new Map();
const ui = n => `assets/ui/${n}.webp`;

// ---------- chapters + Bonus: every LEVELS_PER_CHAPTER levels, the moves saved on first wins become a Bonus round ----
// save.chapters[c] = { knives: stock for its Bonus, done: levels won for the first time, claimed: 1 once paid }
const LPC = BONUS.LEVELS_PER_CHAPTER;
const chapterOf = n => Math.floor((n - 1) / LPC);
const chap = c => save.chapters[c] || (save.chapters[c] = { knives: 0, done: [], claimed: 0 });
/** the chapter whose Bonus is waiting to be played, or -1 */
const pendingBonus = () => { for (const [c, v] of Object.entries(save.chapters)) if (v.done.length >= LPC && !v.claimed) return +c; return -1; };

function levelFile(n) {
  if (n <= 100) return n;
  const L = A.order.StageLevels;
  return L[(n - 101) % L.length];
}
function levelTag(n, json) {
  if (LEVEL_SET === 'levels_ide' && n <= IDE_COUNT && json) return json.tag || 0;
  const T = A.order.StageLevelTags || {};
  if ((T.SuperHardLevels || []).includes(n)) return 2;
  if ((T.HardLevels || []).includes(n)) return 1;
  return json ? (json.tag || 0) : 0;
}
// level set: original (data/levels), redesigned (data/levels_new, same slot -> file mapping) or the Falcon IDE
// levels (data/levels_ide, synced from slice-away-ide; IDE_COUNT of them, read from its index.json; later slots fall
// back to the original).
// Picked in the cheat popup (remembered), or forced with ?set=new / ?set=ide / ?set=old.
const SET_KEY = 'sliceaway_levelset';
let IDE_COUNT = 30;
const SETS = { old: 'levels', new: 'levels_new', ide: 'levels_ide' };
const SET_NAME = { levels: 'Bản gốc', levels_new: 'Bản mới', levels_ide: 'Bản IDE' };
let LEVEL_SET = SETS[params.get('set')] || (SET_NAME[localStorage.getItem(SET_KEY)] ? localStorage.getItem(SET_KEY) : 'levels');
function setLevelSet(set) { LEVEL_SET = set; try { localStorage.setItem(SET_KEY, set); } catch (e) { } }
async function getLevel(n) {
  const f = LEVEL_SET + '/' + levelFile(n);
  if (!levelCache.has(f)) {
    const src = params.get('src'); // dev: ?src=<path to a level json> overrides the level of every slot
    const url = src ? src : `data/${f}.json`;
    levelCache.set(f, fetch(url).then(r => r.ok ? r.json() : fetch(`data/levels/${levelFile(n)}.json`).then(r2 => r2.json())));
  }
  return levelCache.get(f);
}

// ---------- layout: 1 Unity canvas unit (1125-wide reference) ----------
function fitUnits() { const app = $('app'); app.style.setProperty('--u', (app.clientWidth / 1125) + 'px'); }
window.addEventListener('resize', fitUnits); fitUnits();

const click = () => sfx('Info_Audio_SFX_Common_Button_Generic_Click');
const wait = ms => new Promise(r => setTimeout(r, ms));
const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

// ---------- boot ----------
async function boot() {
  await loadAll(() => {});
  IDE_COUNT = await fetch('data/levels_ide/index.json').then(r => r.json()).then(o => Object.keys(o).length).catch(() => IDE_COUNT);
  A.bframes = await fetch('assets/ui/bframes/_meta.json').then(r => r.json()).catch(() => ({}));
  game = new Game($('gl'), $('fx'), {
    onMoves: n => {
      const m = $('moves'), el = $('movesNum');
      if (el.textContent !== String(n)) { m.classList.remove('bump'); void m.offsetWidth; m.classList.add('bump'); }
      el.textContent = n; m.classList.toggle('low', n <= 3 && n > 0);
    },
    onProgress: p => {
      const v = Math.round(p * 100);
      $('progFill').style.width = v + '%'; $('progFill').classList.toggle('zero', v <= 0);
      $('progText').textContent = v + '%';
    },
    onWin: () => { resetBoosterUI(); showWin(); },
    onFail: r => { resetBoosterUI(); showFail(r); },
    onBoosterStart: () => hideBoosterCard(),
    onBoosterUsed: id => boosterUsed(id),
    onInfinite: (f, sec) => {
      $('moves').classList.toggle('inf', f > 0); $('infFill').style.width = (f * 100) + '%';
      $('infSec').textContent = Math.ceil(sec || 0) + 's';
      if (f <= 0 && !bonusCur) renderBoosters();
    },
    onWarn: t => warn(t),
    onTouch: () => hideHand(),
    onNoMoves: () => warn(bonusCur ? 'No knives left!' : 'No Moves Left!'),
  });
  window.__game = game;
  window.__slice = { save, startBonus, persist, chap };   // console: test the Bonus without playing 10 levels
  document.addEventListener('pointerdown', () => unlockAudio(), { capture: true });
  await wait(300);
  $('loading').classList.add('hidden');
  if (SHOT) {
    // no render loop: physics is stepped by hand and one frame is drawn per shot (CI renders WebGL on the CPU)
    const draw = game.frame.bind(game); game.frame = () => { };
    window.__shot = async (n, set) => {
      LEVEL_SET = SETS[set] || 'levels'; await startLevel(n);
      game.paused = true;
      for (let i = 0; i < 75 && game.world; i++) game.step(0.02);   // 1.5 s for loose items to settle
      game.interpolate(1); game.last = performance.now(); draw();
    };
  }
  const q = parseInt(params.get('level'));
  if (q > 0) startLevel(q); else showHome();
}

function warn(text) {
  if ($('hud').classList.contains('hidden')) return toast(text);
  const w = $('warn'); w.textContent = text;
  w.classList.remove('show'); void w.offsetWidth; w.classList.add('show');
  sfx('Info_Audio_SFX_Common_Game_Generic_Warning');
}

// Loading_Slice: black 75% + three bouncing dots between scenes
async function transition(fn) {
  const t = $('trans'); t.classList.add('show');
  await wait(220);
  await fn();
  await wait(180);
  t.classList.remove('show');
}

// ---------- home (Meta: SagaMap + Play) ----------
const SAGA = [[-258.7, 1], [215.9, .8], [650, .8], [1091, .8]];
function sagaNode(n, i) {
  const t = levelTag(n), tn = TAG_NAMES[t];
  const btn = ['Normal', 'Hard', 'SuperHard'][t];
  return h(`<div class="node ${tn} ${i === 0 ? 'current' : 'locked'}" style="--y:${SAGA[i][0]};--s:${SAGA[i][1]}">
    <img class="n-base" src="assets/ui/SagaMap_Level_Base.webp" alt="">
    <img class="n-box" src="assets/ui/SagaMap_Box.webp" alt="">
    <img class="n-cl" src="assets/ui/SagaMap_Cover_Left.webp" alt="">
    <img class="n-cr" src="assets/ui/SagaMap_Cover_Right.webp" alt="">
    <div class="n-btn" style="background-image:url(assets/ui/SagaMap_Button_${btn}.webp)"><span class="tx">${n}</span></div>
    ${t === 2 ? '<img class="n-skull" src="assets/ui/SagaMap_Skull.webp" alt="">' : ''}
    ${i > 0 ? '<img class="n-lock" src="assets/ui/SagaMap_Lock.webp" alt="">' : ''}
  </div>`);
}

function showHome() {
  game.paused = true; game.clear(); cur = null; endBonusUI();
  hidePopup(); hideHand(); clearFull();
  $('hud').classList.add('hidden');
  $('home').classList.remove('hidden');
  $('homeBg').style.backgroundImage = `url(assets/ui/${['Texture_MetaBg_Fruit', 'Texture_MetaBg_Nature', 'Texture_MetaBg_Sweet', 'Texture_MetaBg_Winter'][Math.floor((save.level - 1) / 25) % 4]}.webp)`;
  updateCounters(); navTo(1); resetBoosterUI();
  const tag = levelTag(save.level), pb = pendingBonus();
  $('btnPlay').className = 'ub btn-play gb silver ' + (pb >= 0 ? 'bonus' : TAG_NAMES[tag]);
  $('playLbl').textContent = pb >= 0 ? 'Play Bonus' : tag === 2 ? 'Super Hard' : tag === 1 ? 'Hard' : 'Play';
  const s = $('saga'); s.innerHTML = '';
  for (let i = SAGA.length - 1; i >= 0; i--) s.appendChild(sagaNode(save.level + i, i));
  playMusic('Info_Audio_Music_Meta');
}

$('btnPlay').onclick = () => {
  click();
  const pb = pendingBonus();
  if (pb >= 0) { transition(() => startBonus(pb)); return; }                // a Bonus costs no life
  lifeTick(); if (save.lives <= 0 && !unlimited()) { showLives(true); return; } transition(() => startLevel(save.level, true)); };
$('btnSettings').onclick = () => { click(); showSettings(); };
$('btnPause').onclick = () => { if (!game || game.state !== 'play' || game.paused) return; click(); showPause(); };

// ---------- level ----------
async function startLevel(n, viaTransition = false) {
  hidePopup(); hideHand(); clearFull(); endBonusUI();
  $('home').classList.add('hidden');
  const json = await getLevel(n);
  const tag = levelTag(n, json);
  cur = { n, json, tag };
  game.load(json, tag);
  game.setLevelLabel(LEVEL_SET === 'levels_new' ? `Level ${n} · NEW` : LEVEL_SET === 'levels_ide' && n <= IDE_COUNT ? `Level ${n} · IDE` : `Level ${n}`);
  $('hud').classList.remove('hidden');
  $('hud').className = 'hud ' + TAG_NAMES[tag];
  $('movesNum').textContent = game.moves; $('moves').className = 'moves';
  resetBoosterUI(); renderBoosters();
  playMusic('Info_Audio_Music_Game');
  getLevel(n + 1);
  const intro = async () => {
    if (tag > 0) await showBanner(tag);
    const key = json.tutorialKey;
    if (key && MECHANICS[key] && !save.seen[key]) { save.seen[key] = 1; persist(); await showMechanic(key); }
    if (n === 1) showHand();
    for (let i = 1; i <= 4; i++) if (n === BOOSTERS[i].unlock && !save.seen['b' + i]) {
      save.seen['b' + i] = 1; save.free[i] = 1; persist(); renderBoosters();
      await showBoosterIntro(i); showTutBooster(i); break;
    }
  };
  if (SHOT) return;   // screenshot mode: no banners / tutorials
  if (viaTransition) setTimeout(intro, 450); else intro();
}

function retry() { if (!cur) return; lifeTick(); if (save.lives <= 0 && !unlimited()) { showHome(); showLives(true); return; } transition(() => startLevel(cur.n)); }

// ---------- popups (Popup_Bg + Header + close) ----------
function popup(html, height) {
  const p = $('popup');
  p.className = 'popup-layer';
  p.innerHTML = `<div class="pp" style="--h:${height}">${html}</div>`;
  requestAnimationFrame(() => p.classList.add('show'));
  sfx('Info_Audio_SFX_Common_Whoosh');
  return p.firstElementChild;
}
function hidePopup(anim = false) {
  const p = $('popup');
  if (anim && !p.classList.contains('hidden')) {
    p.classList.add('out'); p.classList.remove('show');
    setTimeout(() => { p.className = 'popup-layer hidden'; p.innerHTML = ''; }, 180);
  } else { p.className = 'popup-layer hidden'; p.innerHTML = ''; }
}

const TOGGLES = [['music', 'Music', 'Music'], ['sound', 'Sound', 'Sound'], ['haptic', 'Vibration', 'Haptic']];
const toggleInner = (k, icon) => `<img src="assets/ui/Texture_Settings_${icon}_${save[k] ? 'On' : 'Off'}.webp" alt="">${save[k] ? '' : '<img class="cross" src="assets/ui/Texture_Settings_Cross.webp" alt="">'}`;
function settingsBox(top) {
  return `<div class="set-box" style="top:calc(var(--u) * ${top})">${TOGGLES.map(([k, label, icon], i) => `
    <div class="set-col" style="left:calc(50% + var(--u) * ${(i - 1) * 250})">
      <div class="lbl tx">${label}</div>
      <button class="ub tg ${save[k] ? 'on' : ''}" data-k="${k}" data-icon="${icon}">${toggleInner(k, icon)}</button>
    </div>`).join('')}</div>`;
}
function bindToggles(root) {
  root.querySelectorAll('.tg').forEach(b => b.onclick = () => {
    const k = b.dataset.k; save[k] = !save[k]; persist();
    audioState[k] = save[k];
    if (k === 'music') setMusic(save.music);
    if (k === 'haptic' && save.haptic) haptic(20);
    b.classList.toggle('on', save[k]);
    b.innerHTML = toggleInner(k, b.dataset.icon);
    click();
  });
}
const closeBtn = '<button class="ub pp-close" data-close aria-label="Close"></button>';
const genBtn = (id, label, y, cls = '') => `<button class="ub gb generic ${cls}" id="${id}" style="left:calc(50% - var(--u) * 316.5);width:calc(var(--u) * 633);height:calc(var(--u) * 189);top:calc(var(--u) * ${y})"><i class="bg"></i><i class="fc"></i><span class="lb tx ${cls === 'red' ? 'r' : 'g'}">${label}</span></button>`;

function showSettings() {
  const el = popup(`<div class="pp-head tx">Settings</div>${closeBtn}${settingsBox(200)}${genBtn('sCheat', 'Cheat', 640)}`, 940);
  bindToggles(el);
  el.querySelector('[data-close]').onclick = () => { click(); hidePopup(true); };
  el.querySelector('#sCheat').onclick = () => { click(); hidePopup(); showCheat(); };
}

// ---------- cheat: pick level set (original / new) + any level ----------
const MAX_LEVEL = 350;
function showCheat(fromPause = false) {
  let set = LEVEL_SET, n = cur ? cur.n : save.level;
  const el = popup(`<div class="pp-head tx">Cheat</div>${closeBtn}
    <div class="ch-lbl tx" style="top:calc(var(--u) * 190)">Level set</div>
    <div class="ch-seg" style="top:calc(var(--u) * 280)">
      <button class="ub ch-opt" data-set="levels"><span class="tx">Bản gốc</span></button>
      <button class="ub ch-opt" data-set="levels_new"><span class="tx">Bản mới</span></button>
      <button class="ub ch-opt" data-set="levels_ide"><span class="tx">Bản IDE</span></button>
    </div>
    <div class="ch-lbl tx" style="top:calc(var(--u) * 470)">Level</div>
    <div class="ch-row" style="top:calc(var(--u) * 560)">
      <button class="ub ch-step tx" data-d="-10">-10</button><button class="ub ch-step tx" data-d="-1">-1</button>
      <input id="chN" class="ch-num" type="number" min="1" max="${MAX_LEVEL}" inputmode="numeric">
      <button class="ub ch-step tx" data-d="1">+1</button><button class="ub ch-step tx" data-d="10">+10</button>
    </div>
    <div class="ch-info" id="chInfo" style="top:calc(var(--u) * 720)"></div>
    ${genBtn('chPlay', 'Play', 820)}`, 1130);
  const inp = el.querySelector('#chN');
  const render = () => {
    n = Math.max(1, Math.min(MAX_LEVEL, n | 0 || 1)); inp.value = n;
    el.querySelectorAll('.ch-opt').forEach(b => b.classList.toggle('on', b.dataset.set === set));
    const t = levelTag(n);
    el.querySelector('#chInfo').textContent = `${SET_NAME[set]} · Level ${n}${t === 2 ? ' · Super Hard' : t === 1 ? ' · Hard' : ''}`;
  };
  el.querySelectorAll('.ch-opt').forEach(b => b.onclick = () => { click(); set = b.dataset.set; render(); });
  el.querySelectorAll('.ch-step').forEach(b => b.onclick = () => { click(); n += +b.dataset.d; render(); });
  inp.oninput = () => { const v = parseInt(inp.value); if (v > 0) { n = v; el.querySelectorAll('.ch-opt').forEach(b => b.classList.toggle('on', b.dataset.set === set)); } };
  inp.onchange = render;
  inp.onkeydown = e => { if (e.key === 'Enter') el.querySelector('#chPlay').click(); };
  el.querySelector('[data-close]').onclick = () => { click(); hidePopup(true); if (fromPause) setTimeout(() => { game.paused = false; }, 150); };
  el.querySelector('#chPlay').onclick = () => {
    click(); render(); setLevelSet(set);
    transition(() => startLevel(n, true));
  };
  render();
}

function showPause() {
  game.paused = true;
  const el = popup(`<div class="pp-head tx">Pause</div>${closeBtn}${settingsBox(207)}
    ${genBtn('pResume', 'Continue', 614.5)}${genBtn('pQuit', 'Quit', 824.5, 'red')}${genBtn('pCheat', 'Cheat', 1034.5)}`, 1334);
  bindToggles(el);
  const resume = () => { click(); hidePopup(true); setTimeout(() => { game.paused = false; }, 150); };
  el.querySelector('[data-close]').onclick = resume;
  el.querySelector('#pResume').onclick = resume;
  el.querySelector('#pQuit').onclick = () => { click(); hidePopup(); showQuit(); };
  el.querySelector('#pCheat').onclick = () => { click(); hidePopup(); showCheat(true); };
}

// ---------- level win (full-screen LevelWin_Slice) ----------
let fullEl = null;
function clearFull() { if (fullEl) { fullEl.remove(); fullEl = null; } $('app').querySelectorAll('.big-banner,.dim').forEach(e => e.remove()); }
const COINS = [['Coin2', -27.4, 90.7], ['Coin2', -32.6, 133.3], ['Coin2', -22.5, 173.8], ['Coin3', 94, 71.9], ['Coin3', 85.4, 112.1], ['Coin3', 94, 153.8], ['Coin2', -94.6, 55.6], ['Coin2', -84.5, 96.1], ['Coin1', 4.4, 88.6]];

function showWin() {
  hideHand();
  const reward = cur.tag === 2 ? 60 : cur.tag === 1 ? 40 : 20;
  const before = save.coins, n = cur.n;
  save.level = Math.max(save.level, n + 1); persist();
  // chapter progress: a FIRST win lights one cell and banks the moves left of the level's own budget as knives
  const c = chapterOf(n), ch = chap(c), first = !ch.done.includes(n);
  let added = 0;
  if (first) {
    added = Math.max(0, Math.min(game.moves, cur.json.moveCount || game.moves));
    ch.knives += added; ch.done.push(n); persist();
  }
  const count = Math.min(LPC, ch.done.length), bonusReady = count >= LPC && !ch.claimed;
  const k0 = c * LPC + 1;
  const cells = Array.from({ length: LPC }, (_, i) => {
    const on = ch.done.includes(k0 + i), isNew = first && k0 + i === n;
    return `<i class="cell${on ? ' on' : ''}${isNew ? ' new' : ''}"${isNew ? ' style="animation-delay:1.15s"' : ''}><img src="${ui('knife')}" alt=""></i>`;
  }).join('');
  const left = LPC - count;
  const knifeImg = `<img class="kn" src="${ui('knife')}" alt="">`;
  const panel = `<div class="bonus-panel pop-in" style="top:calc(var(--u) * 425);animation-delay:.8s">
      <div class="bp-head tx">Bonus <b>${count}/${LPC}</b></div>
      <div class="bp-cells">${cells}</div>
      <div class="bp-row tx">
        <span class="bp-add${first ? '' : ' dim'}">${first ? '+' + added : 'Cleared'} ${knifeImg}</span>
        <span class="bp-tot">Total ${ch.knives} ${knifeImg}</span>
      </div>
      <div class="bp-left tx">${bonusReady ? 'Bonus round unlocked!' : ch.claimed && count >= LPC ? 'Bonus already played' : left === 1 ? '1 level to Bonus' : left + ' levels to Bonus'}</div>
    </div>`;
  sfx('Info_Audio_SFX_Common_Game_Level_Win');
  setTimeout(() => sfx('Info_Audio_Stinger_Common_Game_Level_Win_Fireworks', { vol: 0.7 }), 300);
  game.fx.confetti(110);
  const pile = COINS.map(([n, x, y], i) => `<img src="assets/ui/Texture_Popup_LevelWin_${n}.webp" style="left:calc(var(--u) * ${x + 7.5});top:calc(var(--u) * ${146.1 - y});width:calc(var(--u) * ${n === 'Coin1' ? 112 : 105});animation-delay:${0.45 + i * 0.06}s" alt="">`).join('');
  fullEl = h(`<div class="full win">
    <div class="win-bg"></div>
    <div class="counter"><img src="assets/ui/Texture_Coin_Home.webp" alt=""><span class="tx" id="winCoins" data-anim="1">${before}</span></div>
    <div class="c">
      <div class="ttl tx pop-in" style="top:calc(var(--u) * -800)">Level ${n}</div>
      <div class="ttl tx y pop-in" style="top:calc(var(--u) * -600);animation-delay:.15s">Completed</div>
      <div class="glow" style="left:calc(var(--u) * 15);top:calc(var(--u) * 40);opacity:.8"></div>
      <div class="coin-pile" style="top:0">${pile}</div>
      <div class="reward tx y pop-in" style="left:calc(var(--u) * 14);top:calc(var(--u) * 165);animation-delay:1s">+${reward}</div>
      ${panel}
      <button class="ub gb win${bonusReady ? ' bonus' : ''}" id="wNext" style="left:calc(var(--u) * -248);top:calc(var(--u) * 660);width:calc(var(--u) * 496);height:calc(var(--u) * 207);transform:none"><i class="bg"></i><i class="fc"></i><span class="lb tx g">${bonusReady ? 'Play Bonus' : 'Continue'}</span></button>
      <div class="tap tx" style="top:calc(var(--u) * 985)">Tap to Continue</div>
    </div>
  </div>`);
  $('app').appendChild(fullEl);
  const box = fullEl;
  let paid = false;
  const pay = () => { if (paid) return; paid = true; save.coins += reward; persist(); updateCounters(); };
  setTimeout(() => {
    const el = box.querySelector('#winCoins'); if (!el || !box.isConnected || paid) return;
    const app = $('app'), u = app.clientWidth / 1125, k = 10, part = shares(reward, k);
    let shown = before;
    flyCoins(app.clientWidth / 2 + 14 * u, app.clientHeight / 2 + 60 * u, box.querySelector('.counter img'), k,
      i => { shown += part[i]; el.textContent = shown; }, pay);
  }, 1250);
  let done = false;
  const next = () => {
    if (done) return; done = true; click();
    pay();                                                   // tapped before the coins landed: pay now
    transition(() => bonusReady ? startBonus(c) : startLevel(n + 1));
  };
  setTimeout(() => { box.onclick = next; }, 900);
  box.querySelector('#wNext').onclick = e => { e.stopPropagation(); next(); };
}

// ---------- coins flying into a counter ----------
/**
 * coins fly from (x0, y0) (px in #app) into the coin icon toEl: a short burst out, then a dive into the icon.
 * onEach(i) fires as each coin lands (add its share to the counter there), onDone after the last one.
 */
function flyCoins(x0, y0, toEl, n, onEach, onDone, opt = {}) {
  if (!n || !toEl || !toEl.isConnected) { if (onEach) for (let i = 0; i < n; i++) onEach(i); onDone && onDone(); return; }
  const app = $('app'), ar = app.getBoundingClientRect(), u = app.clientWidth / 1125;
  const size = (opt.size || 95) * u, spread = opt.spread ?? 1, gap = opt.gap ?? 55, dur = opt.dur || 680;
  let left = n;
  for (let i = 0; i < n; i++) setTimeout(() => {
    const r = toEl.getBoundingClientRect();
    const tx = r.left + r.width / 2 - ar.left - x0, ty = r.top + r.height / 2 - ar.top - y0;
    const c = h(`<img class="flycoin" src="${ui('Texture_Coin_Home')}" alt="" style="left:${x0}px;top:${y0}px;width:${size}px">`);
    app.appendChild(c);
    const bx = (Math.random() - 0.5) * 300 * u * spread, by = (Math.random() - 0.5) * 220 * u * spread - 60 * u * spread;
    const a = c.animate([
      { transform: 'translate(-50%, -50%) scale(.4)', opacity: 0.4 },
      { transform: `translate(calc(-50% + ${bx}px), calc(-50% + ${by}px)) scale(1.1)`, opacity: 1, offset: 0.3, easing: 'cubic-bezier(.55,0,.8,.45)' },
      { transform: `translate(calc(-50% + ${tx}px), calc(-50% + ${ty}px)) scale(.75)`, opacity: 1 },
    ], { duration: dur, easing: 'ease-out', fill: 'forwards' });
    a.onfinish = () => {
      c.remove();
      onEach && onEach(i);
      const ic = toEl.closest('.counter') || toEl;
      ic.classList.remove('bump'); void ic.offsetWidth; ic.classList.add('bump');
      sfx('Info_Audio_SFX_Common_Coin_Hit', { vol: 0.55, minGap: 0.04 });
      if (--left === 0) { sfx('Info_Audio_SFX_Common_Coin', { vol: 0.8 }); onDone && onDone(); }
    };
  }, i * gap);
}
/** split total into n landing shares */
const shares = (total, n) => Array.from({ length: n }, (_, i) => Math.floor(total * (i + 1) / n) - Math.floor(total * i / n));

// ---------- Bonus round ----------
let bonusCur = null, bonusRAF = 0, bonusGen = 0;
const bonusShown = { v: 0, target: 0 };
/** play chapter c's Bonus: its knife stock is the budget (STARTER_KNIVES when the stock is empty) */
async function startBonus(c) {
  const my = ++bonusGen;
  hidePopup(); hideHand(); clearFull(); endBonusUI();
  $('home').classList.add('hidden');
  const ch = chap(c), starter = ch.knives <= 0;
  const knives = starter ? BONUS.STARTER_KNIVES : ch.knives;
  cur = null;
  bonusCur = { c, knives, starter };
  game.loadBonus();
  game.setLevelLabel('Bonus');
  game.bonus = new BonusRound(game, knives, {
    onPop: (x, y, text, cls) => bonusPop(x, y, text, cls),
    onFeedback: (kind, text) => bonusFeedback(kind, text),
    onCoins: n => { bonusShown.target = n; if (n < bonusShown.v) { bonusShown.v = n; $('bonusCoinNum').textContent = n; } },
    onFly: (x, y, n) => bonusFly(x, y, n),
    onNoKnives: () => warn('No knives left!'),
    onEnd: sum => showBonusEnd(sum),
  });
  game.moves = knives; game.emit();
  $('hud').classList.remove('hidden');
  $('hud').className = 'hud bonus';
  $('moves').className = 'moves';
  $('mvTitle').textContent = 'Knives';
  $('bonusCoinNum').textContent = '0'; bonusShown.v = 0; bonusShown.target = 0;
  resetBoosterUI();
  playMusic('Info_Audio_Music_Game');
  bonusLoop();
  game.paused = true;
  const b = h(`<div class="bonus-intro"><div class="bi-t tx y">Bonus Round!</div>
    <div class="bi-s tx">${knives} <img src="${ui('knife')}" alt=""> ${starter ? 'starter knives: no knives were saved' : 'knives saved this chapter'}</div>
    <div class="bi-s2 tx">Slice the fruit, dodge the bombs!</div></div>`);
  $('app').appendChild(b);
  sfx('Info_Audio_SFX_Common_Whoosh');
  await wait(starter ? 2300 : 1800);
  b.remove();
  if (my !== bonusGen || !bonusCur) return;
  if ($('popup').classList.contains('hidden') && !fullEl) game.paused = false;
}

function endBonusUI() {
  if (!bonusCur && !bonusRAF) return;
  bonusCur = null; bonusGen++;
  cancelAnimationFrame(bonusRAF); bonusRAF = 0;
  $('app').querySelectorAll('.bpop,.cpips,.bonus-intro').forEach(e => e.remove());
  $('mvTitle').textContent = 'Moves';
  $('moves').classList.remove('inf');
}

// the Crystal's hit bars float over it
function bonusLoop() {
  const pips = new Map();
  const tick = () => {
    if (!bonusCur) return;
    bonusRAF = requestAnimationFrame(tick);
    const list = game.bonus ? game.bonus.crystals() : [];
    const live = new Set();
    for (const p of list) {
      live.add(p.bonusId);
      let el = pips.get(p.bonusId);
      if (!el) { el = h(`<div class="cpips">${'<i></i>'.repeat(BONUS.CRYSTAL_BARS)}</div>`); $('app').appendChild(el); pips.set(p.bonusId, el); }
      const q = p.obj.position, s = game.project(q.x, q.y + 0.95, 0);
      el.style.transform = `translate(${s.x}px, ${s.y}px)`;
      el.querySelectorAll('i').forEach((e, i) => e.classList.toggle('on', i < p.crystal));
    }
    for (const [id, el] of pips) if (!live.has(id)) { el.remove(); pips.delete(id); }
  };
  tick();
}

// the HUD counter counts the coins as they land; a bomb takes its coins away at once
function bonusFly(x, y, n) {
  if (!bonusCur || n <= 0) return;
  const s = game.project(x, y, 0), k = Math.min(n, 6), part = shares(n, k);
  flyCoins(s.x, s.y, document.querySelector('.hud .bcoin img'), k, i => {
    if (!bonusCur) return;
    bonusShown.v = Math.min(bonusShown.target, bonusShown.v + part[i]);
    $('bonusCoinNum').textContent = bonusShown.v;
  }, null, { size: 70, spread: 0.35, gap: 70, dur: 560 });
}
function bonusPop(x, y, text, cls) {
  if (cls === 'coin') bonusFly(x, y, parseInt(text.replace('+', '')) || 0);
  const s = game.project(x, y, 0);
  const el = h(`<div class="bpop tx ${cls}" style="left:${s.x}px;top:${s.y}px">${cls === 'coin' ? `<img src="${ui('Texture_Coin_Home')}" alt="">` : ''}${text}</div>`);
  $('app').appendChild(el); setTimeout(() => el.remove(), 950);
}

let bfbT = 0;
function bonusFeedback(kind, text) {
  const w = $('bfb'); w.textContent = text; w.className = 'bfb tx ' + kind;
  void w.offsetWidth; w.classList.add('show');
  clearTimeout(bfbT); bfbT = setTimeout(() => w.classList.remove('show'), 1300);
  if (kind === 'bomb') haptic(50);
}

function showBonusEnd(sum) {
  if (!bonusCur) return;
  const { c } = bonusCur;
  sfx('Info_Audio_SFX_Common_Game_Level_Win');
  if (sum.total > 0) game.fx.confetti(80);
  const row = (label, v, cls = '') => `<div class="bs-row ${cls}"><span>${label}</span><b>${v}</b></div>`;
  fullEl = h(`<div class="full win bonus-end">
    <div class="win-bg"></div>
    <div class="counter"><img src="${ui('Texture_Coin_Home')}" alt=""><span class="tx" id="winCoins" data-anim="1">${save.coins}</span></div>
    <div class="c">
      <div class="ttl tx pop-in" style="top:calc(var(--u) * -820)">Bonus</div>
      <div class="ttl tx y pop-in" style="top:calc(var(--u) * -630);animation-delay:.15s">Complete!</div>
      <div class="glow" style="top:calc(var(--u) * -330);opacity:.7"></div>
      <img class="bs-coin pop-in" src="${ui('Texture_Popup_LevelWin_Coin1')}" style="top:calc(var(--u) * -330);animation-delay:.3s" alt="">
      <div class="bs-box tx pop-in" style="top:calc(var(--u) * 170);animation-delay:.45s">
        ${row('Fruit', '+' + sum.fruit)}
        ${row(`Combo <small>x${sum.combos}</small>`, '+' + sum.combo, 'combo')}
        ${row(`Bombs <small>x${sum.bombs}</small>`, (sum.bomb ? '-' : '') + sum.bomb, 'bomb')}
        <div class="bs-line"></div>
        ${row(`Total <img src="${ui('Texture_Coin_Home')}" alt="">`, sum.total, 'total')}
      </div>
      <button class="ub gb win" id="wNext" style="left:calc(var(--u) * -248);top:calc(var(--u) * 640);width:calc(var(--u) * 496);height:calc(var(--u) * 207);transform:none"><i class="bg"></i><i class="fc"></i><span class="lb tx g">Continue</span></button>
    </div>
  </div>`);
  $('app').appendChild(fullEl);
  const box = fullEl;
  const claim = () => {
    const ch = chap(c);
    if (!ch.claimed) { save.coins += sum.total; ch.claimed = 1; persist(); updateCounters(); }   // a chapter pays its Bonus once
  };
  setTimeout(() => {
    if (!box.isConnected || chap(c).claimed) return;
    if (sum.total <= 0) { claim(); return; }
    const el = box.querySelector('#winCoins'), from = box.querySelector('.bs-row.total b').getBoundingClientRect(), ar = $('app').getBoundingClientRect();
    const k = Math.min(12, sum.total), part = shares(sum.total, k);
    let shown = save.coins;
    flyCoins(from.left + from.width / 2 - ar.left, from.top + from.height / 2 - ar.top, box.querySelector('.counter img'), k,
      i => { shown += part[i]; el.textContent = shown; }, claim);
  }, 1300);
  let done = false;
  const next = () => {
    if (done) return; done = true; click();
    claim();
    endBonusUI();
    save.level = Math.max(save.level, (c + 1) * LPC + 1); persist();
    transition(() => startLevel((c + 1) * LPC + 1));
  };
  setTimeout(() => { if (box.isConnected) box.querySelector('#wNext').onclick = e => { e.stopPropagation(); next(); }; }, 600);
}

// ---------- level fail: Banner_Fail text, then LevelFail popup ----------
async function showFail(reason) {
  hideHand();
  const dim = h('<div class="dim"></div>'); $('app').appendChild(dim);
  const b = h(`<div class="big-banner tx r">${reason === 'bomb' ? 'Boom!' : 'Out of moves!'}</div>`); $('app').appendChild(b);
  sfx('Info_Audio_SFX_Common_Game_Level_Fail');
  haptic(60); loseLife();
  await wait(1500);
  b.remove(); dim.remove();
  if (!cur || game.state !== 'lost') return;
  const el = popup(`<div class="pp-head tx">Level ${cur.n}</div>${closeBtn}
    <div class="pp-sub tx" style="top:calc(var(--u) * 190)">Level failed!</div>
    <div class="inner-bg" style="top:calc(var(--u) * 300);height:calc(var(--u) * 560)"></div>
    <img class="broken" src="assets/ui/Texture_Heart_Broken.webp" style="top:calc(var(--u) * 420)" alt="">
    ${unlimited() ? '' : '<div class="tx r pop-in" style="left:calc(50% + var(--u) * 170);top:calc(var(--u) * 640);font-size:calc(var(--u) * 110);animation-delay:.8s">-1</div>'}
    <button class="ub gb silver" id="pRetry" style="left:calc(50% - var(--u) * 310);bottom:calc(var(--u) * 57);width:calc(var(--u) * 620);height:calc(var(--u) * 284)"><i class="bg"></i><i class="fc"></i><span class="lb tx g">Try again</span></button>`, 1360);
  el.querySelector('#pRetry').onclick = () => { click(); hidePopup(); retry(); };
  el.querySelector('[data-close]').onclick = () => { click(); hidePopup(); transition(async () => showHome()); };
}

// ---------- Tutorial_Obstacle_Slice ----------
function showMechanic(key) {
  const [icon, title, text] = MECHANICS[key];
  return new Promise(res => {
    game.paused = true;
    fullEl = h(`<div class="full tut">
      <div class="tut-bg"></div>
      <div class="c">
        <div class="ttl tx y pop-in" style="top:calc(var(--u) * -900)">${title}!</div>
        <div class="tx pop-in" style="top:calc(var(--u) * -612);font-size:calc(var(--u) * 80);animation-delay:.1s">New Object Unlocked!</div>
        <div class="glow" style="top:calc(var(--u) * -190)"></div>
        <img class="tut-icon pop-in" src="assets/ui/${icon}.webp" style="top:calc(var(--u) * -190);animation-delay:.2s" alt="">
        <div class="tut-info tx pop-in" style="top:calc(var(--u) * 508);animation-delay:.3s">${text}</div>
        <div class="tap tx" style="top:calc(var(--u) * 921)">Tap to Continue</div>
      </div>
    </div>`);
    $('app').appendChild(fullEl);
    sfx('Info_Audio_SFX_Common_Whoosh');
    setTimeout(() => {
      if (!fullEl) return res();
      fullEl.onclick = () => { click(); clearFull(); game.paused = false; res(); };
    }, 600);
  });
}

// ---------- Banner_Hard / Banner_SuperHard ----------
function showBanner(tag) {
  return new Promise(res => {
    const b = $('banner');
    const nm = tag === 2 ? 'SuperHard' : 'Hard';
    b.className = 'banner ' + TAG_NAMES[tag];
    b.innerHTML = `<div class="bn-bg" style="background-image:url(assets/ui/Texture_Banner_${nm}_Bg.webp)"></div>
      <img class="bn-char" src="assets/ui/Texture_Banner_${nm}_Character.webp" alt="">
      <div class="bn-text tx">${tag === 2 ? 'Super Hard' : 'Hard'} Level</div>`;
    sfx(tag === 2 ? 'Info_Audio_Stinger_Common_SuperHard_Level_Intro_Background' : 'Info_Audio_SFX_Common_Hard_Level_Intro_Background');
    game.paused = true;
    setTimeout(() => { b.classList.add('out'); setTimeout(() => { b.className = 'banner hidden'; b.innerHTML = ''; game.paused = false; res(); }, 300); }, 1800);
  });
}

// ---------- Tutorial_HowToPlay_Slice: spotlight + hand + dotted guide + tooltip ----------
let tut = null, tutRAF = 0;
function showHand() {
  hideHand();
  tut = h(`<div id="tutSwipe"><div class="spot"></div><img class="hand" src="assets/ui/Texture_Tutorial_Hand.webp" alt=""><div class="tooltip tx">Swipe to cut!</div></div>`);
  const dots = [];
  for (let i = 0; i < 14; i++) { const d = h('<i class="dotl"></i>'); tut.insertBefore(d, tut.querySelector('.hand')); dots.push(d); }
  $('app').appendChild(tut);
  const hand = tut.querySelector('.hand'), spot = tut.querySelector('.spot');
  const t0 = performance.now();
  const tick = () => {
    tutRAF = requestAnimationFrame(tick);
    const tg = game.hintTarget(); if (!tg) return;
    const u = $('app').clientWidth / 1125;
    const w = 330 * u, x0 = tg.x - w, x1 = tg.x + w, y0 = tg.y - 60 * u, y1 = tg.y + 60 * u;
    const t = ((performance.now() - t0) / 1600) % 1;
    const k = t < 0.15 ? 0 : t > 0.75 ? 1 : (t - 0.15) / 0.6;
    const e = k * k * (3 - 2 * k);
    const hx = x0 + (x1 - x0) * e, hy = y0 + (y1 - y0) * e;
    hand.style.transform = `translate(${hx}px, ${hy}px) scale(${t < 0.15 ? 1.1 - t : 1})`;
    hand.style.opacity = t > 0.88 ? (1 - t) / 0.12 : 1;
    dots.forEach((d, i) => {
      const f = i / (dots.length - 1);
      d.style.transform = `translate(${x0 + (x1 - x0) * f}px, ${y0 + (y1 - y0) * f}px)`;
      d.style.opacity = f <= e && t <= 0.88 ? 1 : 0.25;
    });
    spot.style.background = `radial-gradient(circle at ${tg.x}px ${tg.y}px, transparent ${360 * u}px, rgba(0,0,0,.73) ${380 * u}px)`;
  };
  tick();
}
function hideHand() { if (tut) { cancelAnimationFrame(tutRAF); tut.remove(); tut = null; } }


// ---------- lives (LifeCounter / OutOfLives / MoreLives) ----------
const MAX_LIVES = 5, LIFE_MS = 30 * 60e3;
const unlimited = () => save.unlimUntil > Date.now();
function lifeTick() {
  const now = Date.now();
  if (save.lives >= MAX_LIVES) { save.lifeT = now; return; }
  while (save.lives < MAX_LIVES && now - save.lifeT >= LIFE_MS) { save.lives++; save.lifeT += LIFE_MS; }
  if (save.lives >= MAX_LIVES) save.lifeT = now;
}
function loseLife() {
  if (unlimited()) return;
  lifeTick(); save.lives = Math.max(0, save.lives - 1); persist(); updateCounters();
}
const pad = n => String(n).padStart(2, '0');
function fmtMs(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000)), hh = Math.floor(s / 3600), mm = Math.floor(s / 60) % 60;
  return hh ? `${hh}:${pad(mm)}:${pad(s % 60)}` : `${pad(mm)}:${pad(s % 60)}`;
}
const lifeText = () => unlimited() ? fmtMs(save.unlimUntil - Date.now()) : save.lives >= MAX_LIVES ? 'Full' : fmtMs(LIFE_MS - (Date.now() - save.lifeT));
function updateCounters() {
  lifeTick();
  document.querySelectorAll('[data-coins]').forEach(e => { if (!e.dataset.anim) e.textContent = save.coins; });
  const lc = $('lifeNum');
  if (lc) lc.innerHTML = unlimited() ? '<img class="inf" src="assets/ui/Infinite_symbol.webp" style="width:calc(var(--u) * 80)" alt="">' : save.lives;
  if ($('lifeTime')) $('lifeTime').textContent = lifeText();
  if ($('lifeTimer')) $('lifeTimer').textContent = save.lives >= MAX_LIVES ? 'Full' : fmtMs(LIFE_MS - (Date.now() - save.lifeT));
  if ($('lpNum')) $('lpNum').textContent = save.lives;
}
setInterval(updateCounters, 1000);

function countUp(el, from, to, ms = 700) {
  el.dataset.anim = 1;
  const t0 = performance.now();
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / ms);
    el.textContent = Math.round(from + (to - from) * k);
    if (k < 1) requestAnimationFrame(step); else delete el.dataset.anim;
  };
  step();
}
const coinImg = s => `<img src="assets/ui/Texture_Coin_Home.webp" style="height:calc(var(--u) * ${s});margin:0 calc(var(--u) * 14);vertical-align:middle" alt="">`;

function showLives(out = false) {
  lifeTick();
  const full = save.lives >= MAX_LIVES;
  const el = popup(`<div class="pp-head tx">${out ? 'Out of Lives!' : full ? 'Lives' : 'More Lives!'}</div>${closeBtn}
    <div class="inner-bg" style="top:calc(var(--u) * 190);height:calc(var(--u) * 820)"></div>
    <img class="pp-img" src="assets/ui/Texture_Heart.webp" style="top:calc(var(--u) * 230);width:calc(var(--u) * 400)" alt="">
    <div class="tx r" id="lpNum" style="left:0;right:0;text-align:center;top:calc(var(--u) * 330);font-size:calc(var(--u) * 160);--ow:calc(var(--u) * 16)">${save.lives}</div>
    ${full ? `<div class="pp-info" style="top:calc(var(--u) * 700)">Your lives are full!</div>` : `
    <div class="pp-info" style="top:calc(var(--u) * 640)">Time to next life:</div>
    <div class="timer-row" style="top:calc(var(--u) * 740)"><div class="tbg tx" id="lifeTimer">${fmtMs(LIFE_MS - (Date.now() - save.lifeT))}</div>
      <div class="timer-ico"><img src="assets/ui/Texture_Timer_Bg.webp" alt=""><img class="th" src="assets/ui/Texture_Timer_Hand.webp" alt=""><img src="assets/ui/Texture_Timer_Dot.webp" alt=""></div></div>`}
    ${full ? '' : `<button class="ub gb silver" id="lRefill" style="left:calc(50% - var(--u) * 310);bottom:calc(var(--u) * 50);width:calc(var(--u) * 620);height:calc(var(--u) * 284)"><i class="bg"></i><i class="fc"></i><span class="lb tx g">Refill${coinImg(100)}900</span></button>`}`, full ? 1080 : 1340);
  el.querySelector('[data-close]').onclick = () => { click(); hidePopup(true); };
  const r = el.querySelector('#lRefill');
  if (r) r.onclick = () => {
    click();
    if (save.coins < 900) { hidePopup(true); toast('Not enough coins!'); navTo(0); return; }
    save.coins -= 900; save.lives = MAX_LIVES; persist(); sfx('Info_Audio_SFX_Common_Coin');
    hidePopup(true); updateCounters();
  };
}

function showQuit() {
  const el = popup(`<div class="pp-head tx">Quit level?</div>${closeBtn}
    <div class="inner-bg" style="top:calc(var(--u) * 190);height:calc(var(--u) * 640)"></div>
    <img class="broken" src="assets/ui/Texture_Heart_Broken.webp" style="top:calc(var(--u) * 250)" alt="">
    <div class="pp-info" style="top:calc(var(--u) * 640)">${bonusCur ? 'Your Bonus will wait for you.' : 'You will lose <span class="red">1 life!</span>'}</div>
    <button class="ub gb generic red" id="qQuit" style="left:calc(50% - var(--u) * 320);bottom:calc(var(--u) * 60);width:calc(var(--u) * 640);height:calc(var(--u) * 235)"><i class="bg"></i><i class="fc"></i><span class="lb tx r">Quit</span></button>`, 1170);
  el.querySelector('[data-close]').onclick = () => { click(); hidePopup(); showPause(); };
  el.querySelector('#qQuit').onclick = () => { click(); hidePopup(); if (!bonusCur) loseLife(); transition(async () => showHome()); };
}

// floating message (Info text)
function toast(text) {
  const t = h(`<div class="warn tx show" style="z-index:60">${text}</div>`);
  $('app').appendChild(t); setTimeout(() => t.remove(), 1450);
  sfx('Info_Audio_SFX_Common_Game_Generic_Warning');
}

// ---------- boosters (LevelUI/BooosterPanel + Booster_Using_Page) ----------
const BOOSTERS = [null,
  { key: 'InfiniteSlice', name: 'Infinite Slice', ico: 'InfinityTimer', hi: 'infinity', unlock: 5, card: 'Swipe freely for 5 seconds without using moves!', info: 'Use <b>Infinite Slice</b> to cut freely for 5 seconds without using moves.' },
  { key: 'FlameSlash', name: 'Flame Slash', ico: 'Flame', hi: 'flame', unlock: 10, card: 'Swipe to burn a wide gap!', info: 'Use <b>Flame Slash</b> to burn a wide gap with your next cut.' },
  { key: 'NinjaStar', name: 'Ninja Star', ico: 'NinjaStar', hi: 'star', unlock: 15, card: 'Draw a path to cut everything along it!', info: 'Use <b>Ninja Star</b> to draw a path to cut everything along it.' },
  { key: 'SliceStorm', name: 'Slice Storm', ico: 'KnifeStorm', hi: 'knifes', unlock: 20, card: 'Tap an object to slice it apart!', info: 'Use <b>Slice Storm</b>, tap an object to slice it apart and destroy it.' },
];
const BX = [0, -257.2, -85.7, 85.7, 257.2];
const BUY_PRICE = 100, BUY_COUNT = 3;
let activeB = 0, bcard = null, tutB = 0, tutBEl = null;

function renderBoosters() {
  const box = $('boosters'); if (!box) return;
  box.innerHTML = '';
  const lvl = cur ? cur.n : save.level;
  for (let i = 1; i <= 4; i++) {
    const b = BOOSTERS[i], locked = lvl < b.unlock, n = save.boosters[i] || 0, free = !!save.free[i];
    const el = h(`<button class="bst ${locked ? 'locked' : ''} ${activeB === i ? 'active' : ''} ${tutB === i ? 'hl' : ''}" data-i="${i}" style="left:calc(50% + var(--u) * ${BX[i]})" aria-label="${b.name}">
      <img class="b-base" src="assets/ui/button_back.webp" alt="">
      <img class="b-btn" src="assets/ui/Booster_button_${locked ? 'black' : 'Green'}.webp" alt="">
      <img class="b-ico" src="assets/ui/Booster_Ico_${b.ico}${locked ? '_Black' : ''}.webp" alt="">
      ${locked ? `<div class="b-tag tx">Lvl ${b.unlock}</div><img class="b-lock" src="assets/ui/Texture_GameUI_BoosterButton_Padlock.webp" alt="">`
        : free ? '<div class="b-tag tx">Free</div>' : n > 0 ? `<div class="b-cnt tx">${n}</div>` : '<div class="b-cnt add"></div>'}
    </button>`);
    el.onclick = () => tapBooster(i);
    box.appendChild(el);
  }
}
const boosterBusy = () => game.boosterMode || game.ninja || game.storms.length || game.infinite > 0;

function tapBooster(i) {
  if (!game || game.state !== 'play') return;
  if (tutB) { if (i !== tutB) return; hideTutBooster(); }
  else if (game.paused) return;
  const b = BOOSTERS[i];
  if ((cur ? cur.n : 1) < b.unlock) { toast(`Unlocks at Level ${b.unlock}`); return; }
  if (activeB === i) { click(); cancelBoosterUI(); return; }
  if (activeB) cancelBoosterUI();
  if (boosterBusy()) return;
  if (!save.free[i] && !(save.boosters[i] > 0)) { click(); showBuyBooster(i); return; }
  sfx('Info_Audio_SFX_Common_Booster_Button_Click');
  activeB = i; game.armBooster(i); renderBoosters(); showBoosterCard(i);
}
function showBoosterCard(i) {
  hideBoosterCard();
  const b = BOOSTERS[i];
  bcard = h(`<div class="bwrap"><div class="bdim" style="pointer-events:none"></div><div class="bcard"><div class="bc">
    <img class="bc-ico" src="assets/ui/booster_ico_hiRes_${b.hi}.webp" alt="">
    <div class="bc-title tx">${b.name}</div>
    <div class="bc-info tx">${b.card}</div>
    <button class="ub pp-close" aria-label="Close"></button></div></div></div>`);
  $('app').appendChild(bcard);
  bcard.querySelector('.pp-close').onclick = () => { click(); cancelBoosterUI(); };
}
function hideBoosterCard() { if (bcard) { bcard.remove(); bcard = null; } }
function cancelBoosterUI() { if (game) game.cancelBooster(); activeB = 0; hideBoosterCard(); renderBoosters(); }
function resetBoosterUI() {
  activeB = 0; hideBoosterCard(); hideTutBooster();
  $('moves').classList.remove('inf');
}
function boosterUsed(id) {
  if (save.free[id]) delete save.free[id]; else save.boosters[id] = Math.max(0, (save.boosters[id] || 0) - 1);
  persist(); activeB = 0; hideBoosterCard(); renderBoosters();
}

function showBuyBooster(i) {
  game.paused = true;
  const b = BOOSTERS[i];
  const close = () => { hidePopup(true); setTimeout(() => { if (game.state === 'play') game.paused = false; }, 150); };
  const el = popup(`<div class="pp-head tx">${b.name}</div>${closeBtn}
    <div class="counter coin" style="left:calc(var(--u) * 40);top:calc(var(--u) * -200)"><img src="assets/ui/Texture_Coin_Home.webp" alt=""><span class="tx" data-coins>${save.coins}</span></div>
    <div class="inner-bg" style="top:calc(var(--u) * 190);height:calc(var(--u) * 690)"></div>
    <img class="pp-img" src="assets/ui/booster_ico_hiRes_${b.hi}.webp" style="top:calc(var(--u) * 230);height:calc(var(--u) * 340)" alt="">
    <div class="tx" style="left:calc(50% + var(--u) * 90);top:calc(var(--u) * 470);font-size:calc(var(--u) * 110)">x${BUY_COUNT}</div>
    <div class="pp-info" style="top:calc(var(--u) * 650)">${b.info.replace(/<\/?b>/g, '')}</div>
    <button class="ub gb generic" id="bbBuy" style="left:calc(50% - var(--u) * 314);bottom:calc(var(--u) * 45);width:calc(var(--u) * 628);height:calc(var(--u) * 238)"><i class="bg"></i><i class="fc"></i><span class="lb tx g">Buy${coinImg(90)}${BUY_PRICE}</span></button>`, 1242);
  el.querySelector('[data-close]').onclick = () => { click(); close(); };
  el.querySelector('#bbBuy').onclick = () => {
    if (save.coins < BUY_PRICE) { toast('Not enough coins!'); return; }
    sfx('Info_Audio_SFX_Common_Booster_Confirm');
    save.coins -= BUY_PRICE; save.boosters[i] = (save.boosters[i] || 0) + BUY_COUNT; persist();
    renderBoosters(); close();
  };
}

// Tutorial_Booster_Intro_Slice: "Booster Unlocked!" + animated preview
let biTimer = 0;
function showBoosterIntro(i) {
  const b = BOOSTERS[i], m = (A.bframes || {})[b.key] || { n: 1, cols: 1 };
  const rows = Math.ceil(m.n / m.cols);
  return new Promise(res => {
    game.paused = true;
    fullEl = h(`<div class="full tut">
      <div class="tut-bg"></div>
      <div class="c">
        <div class="ttl tx pop-in" style="top:calc(var(--u) * -900)">Booster</div>
        <div class="ttl tx y pop-in" style="top:calc(var(--u) * -700);animation-delay:.1s">Unlocked!</div>
        <div class="glow" style="top:calc(var(--u) * -150)"></div>
        <div class="bi-anim pop-in" style="top:calc(var(--u) * -150);animation-delay:.2s;background-image:url(assets/ui/bframes/${b.key}.webp);background-size:${m.cols * 100}% ${rows * 100}%"></div>
        <div class="tut-info tx pop-in" style="top:calc(var(--u) * 508.6);animation-delay:.3s">${b.info}</div>
        <div class="tap tx" style="top:calc(var(--u) * 921)">Tap to Continue</div>
      </div>
    </div>`);
    $('app').appendChild(fullEl);
    sfx('Info_Audio_SFX_Common_Whoosh');
    const anim = fullEl.querySelector('.bi-anim');
    let f = 0;
    clearInterval(biTimer);
    biTimer = setInterval(() => {
      if (!anim.isConnected) return clearInterval(biTimer);
      const c = f % m.cols, r = Math.floor(f / m.cols);
      anim.style.backgroundPosition = `${m.cols > 1 ? c / (m.cols - 1) * 100 : 0}% ${rows > 1 ? r / (rows - 1) * 100 : 0}%`;
      f = (f + 1) % m.n;
    }, 1000 / 24);
    setTimeout(() => {
      if (!fullEl) return res();
      fullEl.onclick = () => { click(); clearInterval(biTimer); clearFull(); res(); };
    }, 700);
  });
}
// Tutorial_Booster_Play_Slice: dark overlay, highlighted button, tapping hand
function showTutBooster(i) {
  hideTutBooster();
  tutB = i; game.paused = true; renderBoosters();
  $('boosters').style.zIndex = 32;
  const btn = $('boosters').querySelector(`[data-i="${i}"]`);
  const ar = $('app').getBoundingClientRect(), br = btn.getBoundingClientRect();
  tutBEl = h(`<div><div class="tut-dim"></div>
    <div class="tut-msg tx">Tap to use <span style="color:#ffe400">${BOOSTERS[i].name}</span>!</div>
    <img class="hand-tap" src="assets/ui/Texture_Tutorial_Hand.webp" style="left:${br.left - ar.left + 4}px;top:${br.top - ar.top - 8}px" alt=""></div>`);
  $('app').appendChild(tutBEl);
}
function hideTutBooster() {
  if (tutBEl) { tutBEl.remove(); tutBEl = null; }
  if (tutB) { tutB = 0; game.paused = false; if ($('boosters')) $('boosters').style.zIndex = ''; renderBoosters(); }
}

// ---------- Meta pages: Shop / Home / Leaderboard + NavigationBar ----------
let page = 1;
function navTo(i) {
  if (i !== page) click();
  page = i;
  $('pagesTrack').style.transform = `translateX(${(1 - i) * 100}%)`;
  $('navHl').style.left = `calc(${(i + 0.5) * 100 / 3}% - var(--u) * 230)`;
  document.querySelectorAll('.nav-btn').forEach((b, k) => b.classList.toggle('sel', k === i));
  if (i === 0) buildShop();
}
document.querySelectorAll('.nav-btn').forEach((b, k) => b.onclick = () => navTo(k));

// shop contents (prices are IAP in the original -> granted for free here)
const SHOP = [
  { t: 'bundle', gold: 1, name: 'Starter Bundle', icon: 'Texture_Shop_GoldenBundle_Icon', coins: 1000, boost: 2, hours: 1 },
  { t: 'coins', coins: 1000 },
  { t: 'coins', coins: 5000, gold: 1 },
  { t: 'bundle', name: 'Mega Bundle', icon: 'Texture_Shop_Bundle_Icon_Tier_1', coins: 2500, boost: 3, hours: 2 },
  { t: 'bundle', name: 'Power Bundle', icon: 'Texture_Shop_Bundle_Icon_Tier_2', coins: 5000, boost: 5, hours: 4 },
  { t: 'coins', coins: 12000 },
  { t: 'coins', coins: 30000, gold: 1 },
  { t: 'bundle', name: 'Super Bundle', icon: 'Texture_Shop_Bundle_Icon_Tier_3', coins: 10000, boost: 10, hours: 8 },
  { t: 'bundle', name: 'Ultra Bundle', icon: 'Texture_Shop_Bundle_Icon_Tier_4', coins: 20000, boost: 15, hours: 12 },
  { t: 'bundle', name: 'Supreme Bundle', icon: 'Texture_Shop_Bundle_Icon_Tier_5', coins: 50000, boost: 25, hours: 24 },
];
const BPOS = [[-74, 55], [74, 55], [-74, -75], [74, -75]];
function shopCard(s) {
  const btn = '<button class="ub sbtn"><span class="tx">Free</span></button>';
  if (s.t === 'coins') return `<div class="card coins ${s.gold ? 'gold' : ''}"><i class="cbg"></i>
    <img class="cico" src="assets/ui/Texture_Shop_Coins_Icon.webp" alt=""><div class="ccoin tx y">${s.coins.toLocaleString('en')}</div>${btn}</div>`;
  return `<div class="card bundle ${s.gold ? 'gold' : ''}"><i class="cbg"></i>
    <img class="cico" src="assets/ui/${s.icon}.webp" alt=""><div class="ccoin tx y">${s.coins.toLocaleString('en')}</div>
    <div class="frame bo"><div class="fi">${BPOS.map(([x, y], k) => `<div class="bitem" style="left:calc(50% + var(--u) * ${x});top:calc(50% - var(--u) * ${y - 10})"><img src="assets/ui/Booster_Ico_${BOOSTERS[k + 1].ico}.webp" alt=""><span class="tx">x${s.boost}</span></div>`).join('')}</div></div>
    <div class="frame li"><div class="fi"><img class="h" src="assets/ui/Texture_Heart.webp" alt=""><img class="inf" src="assets/ui/Infinite_symbol.webp" alt=""><div class="tm tx">${s.hours}h</div></div></div>
    <div class="ctitle"><span class="tx">${s.name}</span>${btn}</div></div>`;
}
let shopBuilt = false;
function buildShop() {
  if (shopBuilt) return; shopBuilt = true;
  const list = $('shopList');
  list.innerHTML = SHOP.map(shopCard).join('');
  list.querySelectorAll('.sbtn').forEach((b, k) => b.onclick = () => grant(SHOP[k]));
}
function grant(s) {
  sfx('Info_Audio_SFX_Common_Coin');
  const from = save.coins;
  save.coins += s.coins;
  if (s.boost) for (let i = 1; i <= 4; i++) save.boosters[i] = (save.boosters[i] || 0) + s.boost;
  if (s.hours) save.unlimUntil = Math.max(Date.now(), save.unlimUntil || 0) + s.hours * 3600e3;
  persist();
  document.querySelectorAll('[data-coins]').forEach(e => countUp(e, from, save.coins));
  updateCounters();
  toast(`+${s.coins.toLocaleString('en')} coins${s.boost ? ` +${s.boost} boosters` : ''}${s.hours ? ` +${s.hours}h lives` : ''}`);
}
$('btnCoinAdd').onclick = e => { e.stopPropagation(); navTo(0); };
$('btnLife').onclick = () => { click(); showLives(false); };

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game && game.state === 'play' && !game.paused && $('popup').classList.contains('hidden')) showPause();
});

boot().catch(e => { console.error(e); $('loading').insertAdjacentHTML('beforeend', `<div class="load-err">${e.message}</div>`); });
