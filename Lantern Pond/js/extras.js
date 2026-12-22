/* =============================================================================
   Extras: filtering work by a tag, keyboard jumping,
   and day mode. Loaded after main.js; the pond itself is unchanged.
   ============================================================================= */

/* ---- tags: click any number of them to see the work that uses them; click again to drop one ---- */
const workCards = [...document.querySelectorAll("#projects .proj")];
const activeTags = new Set(); // lower-case tag -> shown as typed
const tagLabel = new Map();
const tagsOf = c => [...c.querySelectorAll(".chips span")].map(s => s.textContent.toLowerCase());
function applyFilter() {
  let shown = 0;
  workCards.forEach(c => {
    const has = !activeTags.size || tagsOf(c).some(t => activeTags.has(t));
    c.classList.toggle("dim", !has);
    if (has) shown++;
  });
  document.querySelectorAll(".chips span").forEach(s => s.classList.toggle("on", activeTags.has(s.textContent.toLowerCase())));
  $("filterBar").hidden = !activeTags.size;
  // the active tags as pills, each removable
  $("filterTag").innerHTML = [...activeTags].map(t => `<button type="button" class="ftag" data-t="${t}">${tagLabel.get(t)} ×</button>`).join(" ");
  $("filterNone").hidden = !activeTags.size || shown > 0;
}
function toggleTag(label) {
  const t = label.toLowerCase();
  if (activeTags.has(t)) activeTags.delete(t);
  else {
    activeTags.add(t);
    tagLabel.set(t, label);
    const r = $("projects").getBoundingClientRect();
    addRipple(W / 2, Math.min(H - 40, Math.max(40, r.top + 60)), 140 * SC, 0.8, 60);
  }
  applyFilter();
}
document.addEventListener("click", e => {
  const pill = e.target.closest(".ftag");
  if (pill) {
    activeTags.delete(pill.dataset.t);
    applyFilter();
    return;
  }
  const chip = e.target.closest(".chips:not(.static) span");
  if (!chip) return;
  e.preventDefault();
  e.stopPropagation(); // don't also open the card
  const fromPage = inProjectView();
  if (fromPage) location.hash = "projects";
  toggleTag(chip.textContent);
  // bring the work into view when the tag was clicked somewhere else
  const r = $("projects").getBoundingClientRect();
  if (fromPage || r.top > H * 0.6 || r.bottom < 0) setTimeout(() => $("projects").scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" }), 60);
}, true);
$("filterClear").onclick = () => {
  activeTags.clear();
  applyFilter();
};

/* ---- keyboard: / to jump anywhere, ← → between projects, esc to go back ---- */
const listOf = p => p.querySelector("a.back").hash.slice(1); // the list a page belongs to: "projects", "coursework" or "side"
const nextOf = p => p.querySelector("a.next").hash.slice(1); // the arrow keys follow the page's own "next" link
const JUMPS = [
  ...["about", "projects", "coursework", "side", "experience", "tools", "contact"]
    .filter(id => $(id))
    .map(id => ({ id, kind: "section", label: { projects: "selected work", side: "side projects" }[id] || id })),
  ...projectPages.map(p => ({ id: p.id, kind: { coursework: "course", side: "side" }[listOf(p)] || "project", label: p.querySelector("h2").textContent })),
];
const pal = $("palette"), palIn = $("palIn"), palList = $("palList");
let palItems = [], palSel = 0;
function drawPalette() {
  const q = palIn.value.trim().toLowerCase();
  palItems = JUMPS.filter(j => !q || (j.label + " " + j.kind + " " + j.id).toLowerCase().includes(q));
  palSel = Math.min(palSel, Math.max(0, palItems.length - 1));
  palList.innerHTML = palItems.map((j, k) => `<li class="${k === palSel ? "sel" : ""}" data-k="${k}"><span>${j.kind}</span>${j.label}</li>`).join("") || `<li class="none">nothing called that in the pond</li>`;
  const sel = palList.querySelector("li.sel");
  if (sel) sel.scrollIntoView({ block: "nearest" }); // keep the highlighted row in view while arrowing
}
function openPalette() {
  pal.hidden = false;
  palIn.value = "";
  palSel = 0;
  drawPalette();
  palIn.focus();
}
$("bJump").onclick = openPalette;
function closePalette() {
  pal.hidden = true;
}
function go(id) {
  closePalette();
  if (id.startsWith("project-") || id.startsWith("course-") || inProjectView()) location.hash = id;
  else $(id).scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
}
palIn.addEventListener("input", () => {
  palSel = 0;
  drawPalette();
});
palList.addEventListener("click", e => {
  const li = e.target.closest("li[data-k]");
  if (li) go(palItems[+li.dataset.k].id);
});
pal.addEventListener("click", e => {
  if (e.target === pal) closePalette();
});
addEventListener("keydown", e => {
  const typing = /input|textarea/i.test(document.activeElement && document.activeElement.tagName);
  if (!pal.hidden) {
    if (e.key === "Escape") closePalette();
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      palSel = (palSel + (e.key === "ArrowDown" ? 1 : -1) + palItems.length) % Math.max(1, palItems.length);
      drawPalette();
      e.preventDefault();
    } else if (e.key === "Enter" && palItems[palSel]) go(palItems[palSel].id);
    return;
  }
  if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "/") {
    e.preventDefault();
    openPalette();
    return;
  }
  const cur = projectPages.find(p => !p.hidden);
  if (!cur || !inProjectView()) return;
  if (e.key === "ArrowRight") location.hash = nextOf(cur);
  else if (e.key === "ArrowLeft") location.hash = projectPages.find(p => nextOf(p) === cur.id).id;
  else if (e.key === "Escape") location.hash = listOf(cur);
});

/* ---- day mode: a paper page, always read without the pond ----------------- */
const btnDay = $("bDay");
let readBeforeDay = false; // what reading mode was before day turned it on
function setDay(on) {
  const wasDay = document.body.classList.contains("day");
  if (on && !wasDay) {
    readBeforeDay = document.body.classList.contains("plain");
    try {
      // a reload during day mode must still know it (reading mode is saved as on while it's day)
      if (localStorage.getItem("pondDay")) readBeforeDay = !!localStorage.getItem("pondReadBeforeDay");
      else localStorage.setItem("pondReadBeforeDay", readBeforeDay ? "1" : "");
    } catch (e) {}
  }
  document.body.classList.toggle("day", on);
  if (on) setRead(true);
  else if (wasDay) setRead(readBeforeDay);
  PAL = CONFIG.palettes[on ? "day" : "night"];
  btnDay.classList.toggle("off", !on);
  try {
    localStorage.setItem("pondDay", on ? "1" : "");
  } catch (e) {}
}
btnDay.onclick = () => setDay(!document.body.classList.contains("day"));
// turning reading mode off while it's day brings the night pond back
btnRead.addEventListener("click", () => {
  if (!document.body.classList.contains("plain") && document.body.classList.contains("day")) {
    readBeforeDay = false;
    setDay(false);
  }
});
try {
  setDay(!!localStorage.getItem("pondDay"));
} catch (e) {
  setDay(false);
}

/* ---- settings: the gear unfolds read, day, rain and sound beside it ---- */
const ui = $("ui"), btnSettings = $("bSettings");
function setSettings(open) {
  ui.classList.toggle("open", open);
  btnSettings.setAttribute("aria-expanded", open);
}
btnSettings.onclick = () => setSettings(!ui.classList.contains("open"));
document.addEventListener("pointerdown", e => {
  if (!ui.contains(e.target)) setSettings(false);
});
addEventListener("keydown", e => {
  if (e.key !== "Escape" || !ui.classList.contains("open") || !pal.hidden) return;
  setSettings(false);
  btnSettings.focus();
  e.stopImmediatePropagation(); // only fold the settings, don't also leave a project page
}, true);
