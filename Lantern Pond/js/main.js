/* =============================================================================
   Start-up and the frame loop.
   ============================================================================= */

// Without a graphics card: if the browser can't keep up, the pond is drawn on every other frame.
// Scrolling is timed on its own: it's the hardest moment, and short, so calm frames would hide it.
let effort = 0, lastTick = 0, speedScrollY = 0, skipNext = false;
const calm = { time: 0, frames: 0, enough: 90 }, scrolling = { time: 0, frames: 0, enough: 40 };
function watchSpeed(now) {
  const d = now - lastTick;
  lastTick = now;
  const s = scrollY !== speedScrollY ? scrolling : calm;
  speedScrollY = scrollY;
  if (d > 250 || effort || gl) return; // a pause (a background tab), or nothing left to drop
  s.time += d;
  if (++s.frames < s.enough) return;
  if (s.time / s.frames > 22) {
    effort = 1;
  }
  calm.time = calm.frames = scrolling.time = scrolling.frames = 0;
}

function frame(now) {
  if (document.body.classList.contains("plain")) {
    lastFrame = now;
    requestAnimationFrame(frame);
    return;
  }
  watchSpeed(now);
  skipNext = effort && !skipNext;
  if (skipNext) {
    requestAnimationFrame(frame);
    return;
  }
  const realDt = Math.min(0.05, (now - lastFrame) / 1000); // capped so a background tab doesn't jump
  const dt = still ? 0 : realDt;
  lastFrame = now;
  t += dt;
  pageLink(realDt); // the page keeps responding even while the pond is still
  update(dt);
  try {
    render();
  } catch (e) {
    if (!gl) throw e;
    leaveCard(e.message); // the next frame is drawn without it
  }
  requestAnimationFrame(frame);
}

// The pond needs a real size to set itself up. A page can load before it has one (a background
// preload, an embed or preview that is laid out later), so start once there is a size, however it arrives.
let started = false;
function start() {
  if (started || !innerWidth || !innerHeight) return;
  started = true;
  resize();
  makeLanterns();
  spawnKoi();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(resize); // re-measure once the web fonts arrive
  requestAnimationFrame(frame);
}
addEventListener("resize", () => (started ? resize() : start()));
start();
if (!started) {
  // some viewers lay the page out without sending a resize event: keep checking until there is a size
  const waitForSize = setInterval(() => {
    start();
    if (started) clearInterval(waitForSize);
  }, 150);
}
