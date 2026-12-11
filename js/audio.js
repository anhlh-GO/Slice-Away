// WebAudio sfx/music using the exported clips; sound ids follow the game's AudioInfoConfig names
import { A } from './assets.js';

let ctx = null, sfxGain = null, musGain = null;
const buffers = new Map();
const last = new Map();
export const audioState = { sound: true, music: true, haptic: true };
let music = null, musicName = null;

export function unlockAudio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    sfxGain = ctx.createGain(); sfxGain.gain.value = 0.9; sfxGain.connect(ctx.destination);
    musGain = ctx.createGain(); musGain.gain.value = 0.35; musGain.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  if (musicName && !music) playMusic(musicName);
}

function file(name) { return 'assets/audio/' + name.replace(/[^A-Za-z0-9_-]/g, '_') + '.mp3'; }

function load(name) {
  if (buffers.has(name)) return buffers.get(name);
  const p = fetch(file(name)).then(r => r.arrayBuffer()).then(b => ctx.decodeAudioData(b)).catch(() => null);
  buffers.set(name, p);
  return p;
}

function clipsFor(id) {
  const S = A.sounds || {};
  return S[id] || S[id + '_fix'] || S['Info_Audio_SFX_Common_' + id] || null;
}

export function preload(ids) {
  if (!ctx) return;
  for (const id of ids) { const c = clipsFor(id); if (c) c.forEach(load); }
}

export function sfx(id, { vol = 1, rate = 1, minGap = 0.04 } = {}) {
  if (!ctx || !audioState.sound) return;
  const clips = clipsFor(id) || [id];
  const now = ctx.currentTime;
  if (now - (last.get(id) || -1) < minGap) return;
  last.set(id, now);
  const name = clips[(Math.random() * clips.length) | 0];
  load(name).then(buf => {
    if (!buf) return;
    const s = ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
    const g = ctx.createGain(); g.gain.value = vol;
    s.connect(g).connect(sfxGain); s.start();
  });
}

export function playMusic(id) {
  musicName = id;
  if (!ctx) return;
  if (music && music.id === id) return;
  stopMusic();
  if (!audioState.music) return;
  const clips = clipsFor(id); if (!clips) return;
  const m = { id, src: null };
  music = m;
  load(clips[0]).then(buf => {
    if (!buf || music !== m) return;
    const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.connect(musGain); s.start(); m.src = s;
  });
}
export function stopMusic() { if (music && music.src) try { music.src.stop(); } catch (e) {} music = null; }
export function setMusic(on) { audioState.music = on; if (on) { const n = musicName; music = null; playMusic(n); } else stopMusic(); }

export function haptic(ms = 12) { if (audioState.haptic && navigator.vibrate) try { navigator.vibrate(ms); } catch (e) {} }
