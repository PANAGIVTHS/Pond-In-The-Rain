/* =============================================================================
   The buttons, the intro screen, and project pages.
   ============================================================================= */

const btnRain = $("bRain"), btnSound = $("bSound");
const shadeEl = $("shade"), navEl = $("nav"), hintEl = $("hint");
btnSound.classList.add("off");

btnRain.onclick = () => {
  rainOn = !rainOn;
  btnRain.classList.toggle("off", !rainOn);
  setRainSound(rainOn);
};
btnSound.onclick = () => setSound(!audio.on);

// people who ask their system for less motion get a still pond
try {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) still = true;
} catch (e) {}

// ---- intro: "enter ♪" or "enter quietly" -----------------------------------
document.body.classList.add("locked");
function enter(withSound) {
  $("intro").classList.add("gone");
  document.body.classList.remove("locked");
  if (withSound) setSound(true);
  route();
  setTimeout(() => (hintEl.style.opacity = 0.85), 1800);
  setTimeout(() => (hintEl.style.opacity = 0.35), 14000);
}

// ---- project pages ---------------------------------------------------------
// A <section class="projectPage" id="project-…"> is its own page: when the URL is #project-…
// only that section shows. Any other hash goes back to the normal page.
const projectPages = [...document.querySelectorAll(".projectPage")];
const inProjectView = () => document.body.classList.contains("proj-view");

function route() {
  const id = location.hash.slice(1), page = projectPages.find(p => p.id === id);
  document.body.classList.toggle("proj-view", !!page);
  projectPages.forEach(p => (p.hidden = p !== page));
  const el = page || (id && $(id));
  if (el && !$("intro").classList.contains("gone")) return; // wait until the visitor has entered
  if (el) requestAnimationFrame(() => el.scrollIntoView({ block: "start" }));
}
addEventListener("hashchange", route);
route();

// clicking a project card (anywhere but its links) opens its page
document.querySelectorAll(".proj[data-open]").forEach(card =>
  card.addEventListener("click", e => {
    if (!e.target.closest("a")) location.hash = card.dataset.open;
  })
);

// ---- surfacing: on a project page, scrolling all the way back up to the pond (the project
// completely off screen) quietly swaps in the main page, so scrolling down shows about, work…
// It only arms once the visitor has actually been reading the project, and waits a moment.
let surfaceArmed = false, surfaceHold = 0;
function surfaceCheck(dt) {
  if (!inProjectView()) {
    surfaceArmed = false;
    surfaceHold = 0;
    return;
  }
  const page = projectPages.find(p => !p.hidden);
  if (!page) return;
  const top = page.getBoundingClientRect().top;
  if (top < H * 0.5) surfaceArmed = true;
  if (!surfaceArmed) return;
  surfaceHold = top >= H - 1 ? surfaceHold + dt : 0;
  if (surfaceHold > 0.3) surface();
}
function surface() {
  surfaceArmed = false;
  surfaceHold = 0;
  document.body.classList.remove("proj-view");
  projectPages.forEach(p => (p.hidden = true));
  // a new history entry without the hash: the back button returns to the project
  try {
    history.pushState(null, "", location.pathname + location.search);
  } catch (e) {}
  addRipple(W / 2, H * 0.6, 170 * SC, 1, 55);
}

$("enterS").onclick = () => enter(true);

// ---- reading mode: the page without the pond (also stops the animation) -----
const btnRead = $("bRead");
function setRead(on) {
  document.body.classList.toggle("plain", on);
  btnRead.classList.toggle("off", !on);
  try { localStorage.setItem("pondRead", on ? "1" : ""); } catch (e) {}
}
btnRead.onclick = () => setRead(!document.body.classList.contains("plain"));
btnRead.classList.add("off");

// ---- returning visitors come straight in (quietly); reading mode is remembered ----
try {
  if (localStorage.getItem("pondRead")) setRead(true);
  if (localStorage.getItem("pondVisited")) enter(false);
  localStorage.setItem("pondVisited", "1");
} catch (e) {}
$("enterQ").onclick = () => enter(false);
