import { FaceLandmarker, FilesetResolver } from './vision_bundle.mjs';
const $ = id => document.getElementById(id);
const cam = $('cam'), cv = $('cv'), ctx = cv.getContext('2d'), rctx = $('ring').getContext('2d');
let lm = null, running = false, paused = false, locked = false, face = false, calibrating = false, hasCal = false;

// ---- calibration / thresholds ----
const DEF = { v: 2, base: { H: 0, V: 0, bl: 0.1, br: 0.1 }, left: 0.35, right: -0.35, up: -0.3, down: 0.3, blink: 0.5, brow: 0.45 };
let cal = structuredClone(DEF);
try { const r = JSON.parse(localStorage.getItem('eyetube') || '{}'); if (r.cal && r.cal.v === 2) { cal = r.cal; hasCal = true; } if (r.sens) $('sens').value = r.sens; if (r.dwell) $('dwell').value = r.dwell; } catch (e) {}
const save = () => localStorage.setItem('eyetube', JSON.stringify({ cal, sens: $('sens').value, dwell: $('dwell').value }));
$('sens').oninput = save; $('dwell').oninput = save;
const sens = () => +$('sens').value, dw = () => +$('dwell').value;
const th = (target, base) => base + (target - base) / sens(); // higher sensitivity -> closer to baseline

let sm = null; // smoothed gaze
function irisRatio(P) {
  // per eye: iris position relative to the eye corners, normalized by eye width
  const eye = (c1, c2, iris) => {
    const a = P[c1], b = P[c2], i = P[iris];
    const w = Math.hypot(b.x - a.x, b.y - a.y) || 1e-6;
    const ux = (b.x - a.x) / w, uy = (b.y - a.y) / w; // along-eye axis
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const dx = i.x - mx, dy = i.y - my;
    return { h: (dx * ux + dy * uy) / w, v: (-dx * uy + dy * ux) / w };
  };
  const r = eye(33, 133, 468), l = eye(362, 263, 473);
  return { h: (r.h + l.h) / 2, v: (r.v + l.v) / 2 };
}
function features(bs, P) {
  const m = {}; for (const c of bs.categories) m[c.categoryName] = c.score;
  const bL = m.eyeBlinkLeft, bR = m.eyeBlinkRight;
  const ir = P && P[473] ? irisRatio(P) : { h: 0, v: 0 };
  // blendshape gaze as a second opinion
  const bH = ((m.eyeLookOutLeft + m.eyeLookInRight) - (m.eyeLookOutRight + m.eyeLookInLeft)) / 2;
  const bV = ((m.eyeLookUpLeft + m.eyeLookUpRight) - (m.eyeLookDownLeft + m.eyeLookDownRight)) / 2;
  const raw = { H: ir.h * 4 + bH * 0.5, V: ir.v * 6 + bV * 0.5 };
  const blinking = Math.max(bL, bR) > 0.35;
  if (!sm) sm = raw;
  else if (!blinking) { sm = { H: sm.H * 0.6 + raw.H * 0.4, V: sm.V * 0.6 + raw.V * 0.4 }; }
  return { H: sm.H, V: sm.V, bL, bR, br: m.browInnerUp, blinking, m };
}
function classify(f) {
  const b = cal.base;
  const bth = th(cal.blink, b.bl), open = b.bl + (bth - b.bl) * 0.5;
  const L = f.bL > bth, R = f.bR > bth;
  if (L && R) return 'closed';
  if (L && f.bR < open) return 'winkL';
  if (R && f.bL < open) return 'winkR';
  if (f.blinking) return null;
  // how far toward each calibrated direction (1 = all the way)
  const toward = (val, base, target) => { const d = target - base; return Math.abs(d) < 1e-3 ? 0 : (val - base) / d; };
  const sc = {
    left: toward(f.H, b.H, cal.left), right: toward(f.H, b.H, cal.right),
    up: toward(f.V, b.V, cal.up), down: toward(f.V, b.V, cal.down)
  };
  const ranked = Object.entries(sc).sort((x, y) => y[1] - x[1]);
  const [best, val] = ranked[0], second = ranked[1][1];
  const need = 0.6 / sens();
  if (val > need && val - Math.max(0, second) > 0.3) return best;
  if (f.br > th(cal.brow, b.br) && val < 0.4) return 'brow';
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
    if (ok) { lastF = features(r.faceBlendshapes[0], r.faceLandmarks[0]); if (calRun) calRun.push(lastF); step(calibrating ? null : classify(lastF), now); }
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
  const tgt = (a, b, def) => Math.abs(b - a) > 0.05 ? b : a + def;
  cal = {
    v: 2, base: { H: n.H, V: n.V, bl: n.bl, br: n.br },
    left: tgt(n.H, L.H, DEF.left), right: tgt(n.H, R.H, DEF.right),
    up: tgt(n.V, U.V, DEF.up), down: tgt(n.V, D.V, DEF.down),
    blink: Math.abs(C.bl - n.bl) > 0.15 ? (n.bl + C.bl) / 2 : DEF.blink, brow: Math.min(0.9, n.br + 0.3)
  };
  const bad = Math.sign(cal.left - n.H) === Math.sign(cal.right - n.H);
  if (bad) msg('⚠️ Left and right looked the same — try Calibrate again, moving your eyes further.');
  save();
  hasCal = true; calibrating = false; $('cal').disabled = false; if (!bad) msg('✅ Calibrated! Try it on the video.');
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
