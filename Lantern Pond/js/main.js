/* =============================================================================
   Start-up and the frame loop.
   ============================================================================= */

// If the browser can't keep up, the pond gets lighter in two steps:
// 1. the cards stop blurring the water behind them, 2. the pond is drawn on every other frame.
let effort = 0, slowTime = 0, slowFrames = 0, lastTick = 0, skipNext = false;
function watchSpeed(now) {
  const d = now - lastTick;
  lastTick = now;
  if (d > 250 || effort > 1) return; // a pause (a background tab), or nothing left to drop
  slowTime += d;
  if (++slowFrames < 90) return;
  if (slowTime / slowFrames > 22) {
    effort++;
    document.body.classList.add("lite");
  }
  slowTime = slowFrames = 0;
}

function frame(now) {
  if (document.body.classList.contains("plain")) {
    lastFrame = now;
    requestAnimationFrame(frame);
    return;
  }
  watchSpeed(now);
  skipNext = effort > 1 && !skipNext;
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
  render();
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
