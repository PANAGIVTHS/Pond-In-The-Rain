/* =============================================================================
   Input: the water, the cards, the lanterns and the contact form.
   On the water: move = a small wake, click = a ripple that scares koi,
   right-click / long-press = food, click a lantern = go to its section.
   ============================================================================= */

/** koi within radius of (x, y) dart away for `time` seconds */
function scare(x, y, radius, time) {
  for (const f of fish) {
    const h = f.nodes[0];
    if (Math.hypot(h.x - x, h.y - y) < radius) {
      f.fleeTimer = time;
      f.fleeAngle = Math.atan2(h.y - y, h.x - x);
    }
  }
}

/** scatters six food pellets, each landing with a small ripple */
function feed(x, y) {
  for (let n = 0; n < 6; n++) {
    const px = x + rnd(-34, 34) * SC, py = y + rnd(-22, 22) * SC;
    pellets.push({ x: px, y: py, life: 14 });
    setTimeout(() => {
      addRipple(px, py, 16 * SC, 0.55, 30);
      tick(px);
    }, n * 45);
  }
}

/** a click on the water */
function poke(x, y) {
  addRipple(x, y, 150 * SC, 1.25, 70);
  addRipple(x, y, 105 * SC, 0.8, 62, 0.32);
  plop(x);
  scare(x, y, 190 * SC, 0.9);
}

/** a lantern was clicked: it rings, one nearby koi comes to look, and the page goes to its section */
function openLantern(L) {
  bell();
  L.intensity = 2.6;
  addRipple(L.x, L.y, 90 * SC, 1, 55);
  let visitor = null, best = 1e9;
  for (const f of fish) {
    const d = Math.hypot(f.nodes[0].x - L.x, f.nodes[0].y - L.y) * rnd(0.6, 1.4); // usually the nearest, not always
    if (d < best) {
      best = d;
      visitor = f;
    }
  }
  if (visitor) {
    visitor.visitTimer = rnd(6, 9);
    visitor.visitLantern = L;
    visitor.orbit = Math.atan2(visitor.nodes[0].y - L.y, visitor.nodes[0].x - L.x);
  }
  if (inProjectView()) {
    location.hash = L.info.target; // leave the project page; route() scrolls there
    return;
  }
  const el = $(L.info.target);
  if (el) el.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
}

// ---- the cards: hovering sends ripples from their corners, clicking ripples under the glass
glassEls.forEach(el => {
  el.addEventListener("pointerenter", () => {
    const r = el.getBoundingClientRect();
    addRipple(r.left, r.top, 70 * SC, 0.55, 48);
    addRipple(r.right, r.bottom, 70 * SC, 0.55, 48, 0.15);
  });
  el.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    const x = e.clientX, y = e.clientY;
    addRipple(x, y, 120 * SC, 1.05, 65);
    addRipple(x, y, 80 * SC, 0.65, 58, 0.3);
    plop(x);
    scare(x, y, 150 * SC, 0.6);
  });
});

// ---- contact form: keystrokes are raindrops, sending releases a lantern
// and opens the visitor's mail app with the message written, addressed to the email in the contact section
const formName = $("fName"), formMsg = $("fMsg"), formNote = $("fNote");
[formName, formMsg].forEach(inp =>
  inp.addEventListener("input", () => {
    const r = inp.getBoundingClientRect(), x = r.left + 14 + ((inp.value.length * 7.8) % Math.max(40, r.width - 28));
    addRipple(x, r.bottom - 8, 22 * SC, 0.6, 34);
    drip(x, 0.012);
  })
);
$("form").addEventListener("submit", e => {
  e.preventDefault();
  if (!formMsg.value.trim()) {
    formNote.textContent = "write a few words first ~";
    return;
  }
  const r = e.target.querySelector(".send").getBoundingClientRect(), x = r.left + r.width / 2;
  releaseLantern(x, r.top);
  addRipple(x, r.top, 120 * SC, 1.1, 60);
  bell();
  const mail = document.querySelector('#contact a[href^="mailto:"]').href, name = formName.value.trim();
  const subject = name ? `A lantern from ${name}` : "A lantern from your pond";
  location.href = `${mail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(formMsg.value.trim() + (name ? `\n\n${name}` : ""))}`;
  // the message stays in the box, in case no mail app opens
  formNote.textContent = `✦ lantern released. Your mail app should open with the message; press send there. If it doesn't, write to ${mail.slice(7)}.`;
});

// ---- the water itself
canvas.addEventListener("contextmenu", e => e.preventDefault());
canvas.addEventListener("pointermove", e => {
  pointer.x = e.clientX;
  pointer.y = e.clientY;
  hovered = lanternAt(pointer.x, pointer.y);
  canvas.style.cursor = hovered ? "pointer" : "default";
  const w = pointer.lastWake; // a small wake every so often as the pointer moves
  if (Math.hypot(pointer.x - w.x, pointer.y - w.y) > 34 * SC && t - w.t > 0.09) {
    w.x = pointer.x;
    w.y = pointer.y;
    w.t = t;
    if (!hovered) addRipple(pointer.x, pointer.y, 24 * SC, 0.38, 34);
  }
  if (pressTimer) {
    clearTimeout(pressTimer);
    pressTimer = null;
  }
});
canvas.addEventListener("pointerleave", () => {
  hovered = null;
});
canvas.addEventListener("pointerdown", e => {
  const x = e.clientX, y = e.clientY;
  const L = lanternAt(x, y);
  if (L) {
    openLantern(L);
    return;
  }
  if (e.button === 2) {
    feed(x, y);
    return;
  }
  if (e.pointerType === "touch") {
    pressTimer = setTimeout(() => {
      pressTimer = null;
      feed(x, y);
    }, 420);
    return;
  }
  poke(x, y);
});
canvas.addEventListener("pointerup", e => {
  if (pressTimer) {
    clearTimeout(pressTimer);
    pressTimer = null;
    poke(e.clientX, e.clientY);
  }
});
