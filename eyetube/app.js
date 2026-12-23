import { FaceLandmarker, FilesetResolver } from './vision_bundle.mjs';
const $ = id => document.getElementById(id);
const cam = $('cam'), cv = $('cv'), ctx = cv.getContext('2d'), rctx = $('ring').getContext('2d');
let lm = null, running = false, paused = false, locked = false, face = false, calibrating = false, hasCal = false;

// ---- calibration / thresholds ----
const DEF = { base: { H: 0, V: 0, bl: 0.1, br: 0.1 }, left: 0.3, right: -0.3, up: 0.25, down: -0.25, blink: 0.5, brow: 0.45 };
let cal = structuredClone(DEF);
try { const r = JSON.parse(localStorage.getItem('eyetube') || '{}'); if (r.cal) { cal = r.cal; hasCal = true; } if (r.sens) $('sens').value = r.sens; if (r.dwell) $('dwell').value = r.dwell; } catch (e) {}
const save = () => localStorage.setItem('eyetube', JSON.stringify({ cal, sens: $('sens').value, dwell: $('dwell').value }));
$('sens').oninput = save; $('dwell').oninput = save;
const sens = () => +$('sens').value, dw = () => +$('dwell').value;
const th = (target, base) => base + (target - base) / sens(); // higher sensitivity -> closer to baseline

function features(bs) {
  const m = {}; for (const c of bs.categories) m[c.categoryName] = c.score;
  return {
    H: ((m.eyeLookOutLeft + m.eyeLookInRight) - (m.eyeLookOutRight + m.eyeLookInLeft)) / 2,
    V: ((m.eyeLookUpLeft + m.eyeLookUpRight) - (m.eyeLookDownLeft + m.eyeLookDownRight)) / 2,
    bL: m.eyeBlinkLeft, bR: m.eyeBlinkRight, br: m.browInnerUp, m
  };
}
function classify(f) {
  const b = cal.base;
  const bth = th(cal.blink, b.bl), open = b.bl + (bth - b.bl) * 0.5;
  const L = f.bL > bth, R = f.bR > bth;
  if (L && R) return 'closed';
  if (L && f.bR < open) return 'winkL';
  if (R && f.bL < open) return 'winkR';
  const pastH = (t) => { const T = th(t, b.H); return Math.sign(t - b.H) * (f.H - T) > 0; };
  const pastV = (t) => { const T = th(t, b.V); return Math.sign(t - b.V) * (f.V - T) > 0; };
  if (pastH(cal.left)) return 'left';
  if (pastH(cal.right)) return 'right';
  if (pastV(cal.up)) return 'up';
  if (pastV(cal.down) && f.bL < bth * 0.9 && f.bR < bth * 0.9) return 'down';
  if (f.br > th(cal.brow, b.br)) return 'brow';
  return null;
}

// ---- gesture state machine ----
const HOLD = { left: 0.7, right: 0.7, up: 0.8, down: 0.8, winkL: 0.4, winkR: 0.4, brow: 0.6 };
const CMD = { left: 'back', right: 'fwd', up: 'volup', down: 'voldown', winkL: 'prev', winkR: 'next', brow: 'mute' };
const REPEAT = { left: 0.7, right: 0.7, up: 0.8, down: 0.8 };
let cur = null, t0 = 0, lastFire = 0, fired = false, cooldownUntil = 0, lockFired = false;

function fire(cmd, label) {
  flash(label);
  if (navigator.vibrate) navigator.vibrate(30);
  doCmd(cmd);
}
const LABEL = { back: '⏪ 10s', fwd: '10s ⏩', volup: '🔊 +', voldown: '🔉 −', next: '⏭ Next', prev: '⏮ Prev', mute: '🔇 Mute', playpause: '⏯', lock: '🔒 Locked', unlock: '🔓 Unlocked' };

function step(g, now) {
  if (g !== cur) {
    // release of previous gesture
    if (cur === 'closed' && !lockFired && !locked && !paused) {
      const d = (now - t0) / 1000;
      if (d >= 0.5 * dw() && d <= 1.2 * dw() + 0.3 && now > cooldownUntil) { fire('playpause', LABEL.playpause); cooldownUntil = now + 1000; }
    }
    cur = g; t0 = now; fired = false; lockFired = false;
  }
  let prog = 0;
  highlight(g === 'closed' && (now - t0) / 1000 > 1.2 * dw() ? 'lock' : g);
  if (!g) return drawRing(0);
  const held = (now - t0) / 1000;
  if (g === 'closed') {
    prog = Math.min(1, held / (2 * dw()));
    if (!lockFired && !paused && held >= 2 * dw()) {
      lockFired = true; locked = !locked; $('lock').style.display = locked ? 'inline' : 'none';
      fire(locked ? 'lock' : 'unlock', LABEL[locked ? 'lock' : 'unlock']); cooldownUntil = now + 1000;
    }
    return drawRing(locked || paused ? 0 : prog, held < 0.35);
  }
  if (locked || paused || now < cooldownUntil) return drawRing(0);
  const need = HOLD[g] * dw();
  if (!fired) {
    prog = Math.min(1, held / need);
    if (held >= need) { fired = true; lastFire = now; fire(CMD[g], LABEL[CMD[g]]); if (!REPEAT[g]) cooldownUntil = now + 1000; }
  } else if (REPEAT[g]) {
    const rep = REPEAT[g] * dw() * 1000; prog = Math.min(1, (now - lastFire) / rep);
    if (now - lastFire >= rep) { lastFire = now; fire(CMD[g], LABEL[CMD[g]]); }
  }
  drawRing(prog);
}

// ---- UI helpers ----
function drawRing(p, hide) {
  rctx.clearRect(0, 0, 64, 64); if (!p || hide) return;
  rctx.lineWidth = 7; rctx.strokeStyle = '#222536'; rctx.beginPath(); rctx.arc(32, 32, 25, 0, 7); rctx.stroke();
  rctx.strokeStyle = '#ff3b47'; rctx.beginPath(); rctx.arc(32, 32, 25, -Math.PI / 2, -Math.PI / 2 + p * 2 * Math.PI); rctx.stroke();
}
function flash(t) { const f = $('flash'); f.textContent = t; f.style.opacity = 1; clearTimeout(f._t); f._t = setTimeout(() => f.style.opacity = 0, 600); }
function msg(t) { $('msg').textContent = t; }
function highlight(g) { document.querySelectorAll('#g li').forEach(li => li.classList.toggle('on', li.dataset.g === g)); }
const EYE = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246, 362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398];
function drawFace(pts) {
  cv.width = cam.videoWidth; cv.height = cam.videoHeight; ctx.clearRect(0, 0, cv.width, cv.height);
  if (!pts) return;
  ctx.fillStyle = '#4de3ff';
  for (const i of EYE) { const p = pts[i]; ctx.fillRect(p.x * cv.width - 1.5, p.y * cv.height - 1.5, 3, 3); }
  ctx.fillStyle = '#ff3b47'; ctx.shadowColor = '#ff3b47'; ctx.shadowBlur = 12;
  for (const i of [468, 473]) if (pts[i]) { ctx.beginPath(); ctx.arc(pts[i].x * cv.width, pts[i].y * cv.height, 5, 0, 7); ctx.fill(); }
  ctx.shadowBlur = 0;
}

// ---- main loop ----
let lastT = -1, frames = 0, fpsT = performance.now(), lastF = null;
function loop() {
  if (!running) return;
  const now = performance.now();
  if (cam.currentTime !== lastT && cam.readyState >= 2) {
    lastT = cam.currentTime;
    let r; try { r = lm.detectForVideo(cam, now); } catch (e) { r = {}; }
    const ok = r.faceLandmarks && r.faceLandmarks.length && r.faceBlendshapes && r.faceBlendshapes.length;
    if (ok !== face) { face = !!ok; $('face').textContent = face ? 'yes' : 'no'; if (!face) msg('No face — look at the camera.'); }
    drawFace(ok ? r.faceLandmarks[0] : null);
    if (ok) { lastF = features(r.faceBlendshapes[0]); if (calRun) calRun.push(lastF); step(calibrating ? null : classify(lastF), now); }
    else step(null, now);
    frames++;
  }
  if (now - fpsT > 1000) { $('fps').textContent = frames; frames = 0; fpsT = now; }
  setTimeout(loop, 15);
}

$('start').onclick = async () => {
  $('start').disabled = true; msg('Loading face model…');
  try {
    const fs = await FilesetResolver.forVisionTasks(new URL('./wasm', location.href).href);
    const opts = d => ({ baseOptions: { modelAssetPath: new URL('./face_landmarker.task', location.href).href, delegate: d }, runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true });
    try { lm = await FaceLandmarker.createFromOptions(fs, opts('GPU')); } catch (e) { lm = await FaceLandmarker.createFromOptions(fs, opts('CPU')); }
    msg('Allow the camera…');
    cam.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' } });
    await cam.play();
    running = true; $('cal').disabled = false; $('pause').disabled = false;
    msg('Ready! Tip: Calibrate once for best accuracy.'); wake();
    loop();
    if (!hasCal) setTimeout(() => $('cal').click(), 1500);
  } catch (e) { $('start').disabled = false; msg('Could not start: ' + (e.message || e)); }
};
$('pause').onclick = () => { paused = !paused; $('pause').textContent = paused ? '▶ Resume eye control' : '⏸ Pause eye control'; };

// ---- calibration ----
let calRun = null;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function sample(text, ms) {
  msg(text); flash(text.split(' ')[0]); await sleep(700); calRun = []; await sleep(ms); const s = calRun; calRun = null;
  const avg = k => s.reduce((a, f) => a + f[k], 0) / Math.max(1, s.length);
  const pick = k => { const v = s.map(f => f[k]).sort((a, b) => a - b); return v[Math.floor(v.length * 0.5)] || 0; };
  return { H: pick('H'), V: pick('V'), bl: (avg('bL') + avg('bR')) / 2, br: avg('br') };
}
$('cal').onclick = async () => {
  if (calibrating) return; calibrating = true; $('cal').disabled = true;
  const n = await sample('👀 Look at the center of your screen', 3000);
  const L = await sample('👈 Look LEFT (eyes only)', 2000);
  const R = await sample('👉 Look RIGHT', 2000);
  const U = await sample('👆 Look UP', 2000);
  const D = await sample('👇 Look DOWN', 2000);
  msg('😌 Next: CLOSE your eyes until you feel a buzz'); await sleep(1500);
  const C = await sample('😌 CLOSE your eyes', 2000);
  if (navigator.vibrate) navigator.vibrate(120);
  const mid = (a, b, def) => Math.abs(b - a) > 0.08 ? (a + b) / 2 : def;
  cal = {
    base: { H: n.H, V: n.V, bl: n.bl, br: n.br },
    left: mid(n.H, L.H, n.H + DEF.left), right: mid(n.H, R.H, n.H + DEF.right),
    up: mid(n.V, U.V, n.V + DEF.up), down: mid(n.V, D.V, n.V + DEF.down),
    blink: mid(n.bl, C.bl, DEF.blink), brow: Math.min(0.9, n.br + 0.3)
  };
  save();
  hasCal = true; calibrating = false; $('cal').disabled = false; msg('✅ Calibrated! Try it on the video.');
};

// ---- YouTube player ----
let yt = null, queue = [], qi = 0;
const DEFAULT = ['jNQXAC9IVRw'];
function parseId(u) {
  u = u.trim(); if (/^[\w-]{11}$/.test(u)) return u;
  const m = u.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{11})/); return m ? m[1] : null;
}
try { queue = JSON.parse(localStorage.getItem('eyetube-q') || 'null') || DEFAULT.slice(); } catch (e) { queue = DEFAULT.slice(); }
const saveQ = () => localStorage.setItem('eyetube-q', JSON.stringify(queue));
function renderQ() {
  $('q').innerHTML = '';
  queue.forEach((id, i) => {
    const li = document.createElement('li'); li.className = i === qi ? 'cur' : '';
    li.innerHTML = `<img src="https://i.ytimg.com/vi/${id}/default.jpg"><span>${i + 1}</span><button class="x">✕</button>`;
    li.onclick = e => { if (e.target.classList.contains('x')) { if (queue.length > 1) { queue.splice(i, 1); if (qi >= queue.length) qi = 0; saveQ(); renderQ(); } } else load(i); };
    $('q').appendChild(li);
  });
}
function load(i) { qi = (i + queue.length) % queue.length; if (yt && yt.loadVideoById) yt.loadVideoById(queue[qi]); renderQ(); }
$('add').onclick = () => {
  const id = parseId($('url').value); if (!id) return msg('That is not a YouTube link.');
  queue.push(id); saveQ(); $('url').value = ''; load(queue.length - 1);
};
$('paste').onclick = async () => { try { $('url').value = await navigator.clipboard.readText(); $('add').click(); } catch (e) { msg('Paste the link in the box.'); } };
window.onYouTubeIframeAPIReady = () => {
  yt = new YT.Player('player', { videoId: queue[0], playerVars: { playsinline: 1, rel: 0 },
    events: { onError: () => { msg('This video cannot be played here — skipping.'); setTimeout(() => load(qi + 1), 1200); } } });
  renderQ();
};
const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s);
function doCmd(c) {
  if (!yt || !yt.getPlayerState) return;
  const t = yt.getCurrentTime ? yt.getCurrentTime() : 0;
  switch (c) {
    case 'playpause': yt.getPlayerState() === 1 ? yt.pauseVideo() : yt.playVideo(); break;
    case 'back': yt.seekTo(Math.max(0, t - 10), true); break;
    case 'fwd': yt.seekTo(t + 10, true); break;
    case 'volup': yt.unMute(); yt.setVolume(Math.min(100, yt.getVolume() + 10)); break;
    case 'voldown': yt.setVolume(Math.max(0, yt.getVolume() - 10)); break;
    case 'mute': yt.isMuted() ? yt.unMute() : yt.mute(); break;
    case 'next': load(qi + 1); break;
    case 'prev': load(qi - 1); break;
  }
}
let lock = null;
async function wake() { try { lock = await navigator.wakeLock.request('screen'); } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && running) wake(); });
