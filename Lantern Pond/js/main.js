/* =============================================================================
   Start-up and the frame loop.
   ============================================================================= */

function frame(now) {
  if (document.body.classList.contains("plain")) {
    lastFrame = now;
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
