/* =============================================================================
   Rendering. Each frame, in order:
   1. light layers: the caustic net, ripple rings, lantern glow
   2. koi, deepest first, into the koi layer
   3. composite: every cell becomes koi or water, plus ripples, light, mood, lightning
   4. things on the surface: lily pads, leaves, the name, rain, food, sparks, lanterns
   5. paint: one character per cell onto the canvas (only the cells that changed)
   ============================================================================= */

const KOI_RAMP = "@%#&8o*+:"; // koi shading: dense in shadow → sparse in light
const LIGHT_DIR = (() => {    // light from the upper left
  const v = [-0.42, -0.56, 0.72], l = Math.hypot(...v);
  return v.map(x => x / l);
})();

// painted under the characters each frame (see paint)
let cellTints = []; // a solid tint behind a cell: [i, j, r, g, b, alpha, …] (leaves)

function render() {
  cellTints = [];
  rippleStrength.fill(0);
  lanternGlow.fill(0);
  koiShadow.fill(0);
  koiDepth.fill(-1);
  const aspect = CH / CW, scrollRows = gl ? scrollPix / CH : Math.floor(scrollPix / CH); // the 2D canvas drifts by whole rows: see cellCanvas

  drawCaustics(aspect, scrollRows);
  drawRipples();
  drawLanternGlow();
  fish.sort((a, b) => a.depth - b.depth); // deep koi first
  for (const f of fish) stampKoi(f);
  composite(aspect, scrollRows);

  drawPads();
  renderLeaves();
  drawTitle();
  drawSurfaceBits();
  const lanternSprites = drawLanterns();
  paint(lanternSprites);
}

/** the moving net of light on the water: bright where two drifting noise fields meet */
let rowA = new Float64Array(0); // a row of noise values
function drawCaustics(aspect, scrollRows) {
  if (rowA.length !== COLS) rowA = new Float64Array(COLS);
  for (let j = 0; j < ROWS; j++) {
    const y = (j + scrollRows) * aspect * 0.085;
    // the difference of the two fields, each made of a broad and a fine layer
    rowA.fill(0);
    noiseRow(rowA, COLS, t * 0.085, 0.085 * 0.9, y * 1.25 + t * 0.03, 1);
    noiseRow(rowA, COLS, -t * 0.05, 0.085 * 2.1, y * 2.4 + t * 0.04, 0.5);
    noiseRow(rowA, COLS, -t * 0.06 + 13.7, 0.085 * 1.1, y * 1.0 - t * 0.045 + 7.1, -1);
    noiseRow(rowA, COLS, t * 0.07 + 3.3, 0.085 * 1.9, y * 2.2 - t * 0.03 + 9.9, -0.5);
    for (let i = 0, k = j * COLS; i < COLS; i++, k++) {
      const v = 1 - Math.abs(rowA[i]) * 3.1;
      causticNet[k] = v < 0 ? 0 : v * v * v;
    }
  }
}

/** ripple rings, drawn with the character that follows the ring's tangent at each cell */
function drawRipples() {
  for (const rp of ripples) {
    if (rp.r < 0) continue; // not started yet
    const life = Math.pow(1 - rp.r / rp.max, 1.3) * rp.strength;
    const { i0, i1, j0, j1 } = cellRange(rp.x, rp.y, rp.r + CH);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const dx = (i + 0.5) * CW - rp.x, dy = (j + 0.5) * CH - rp.y, d = Math.hypot(dx, dy) || 1;
        const width = Math.hypot((0.62 * CW * dx) / d, (0.6 * CH * dy) / d) + 0.5; // a ring one cell thick, whatever its direction
        const off = Math.abs(d - rp.r) / width;
        if (off > 1) continue;
        const s = (1 - off) * life, k = j * COLS + i;
        if (s > rippleStrength[k]) {
          rippleStrength[k] = s;
          rippleGlyph[k] = rp.r < 5 * SC ? (rp.strength > 1 ? "o" : "°") : lineGlyph(Math.atan2(dy, dx) + Math.PI / 2);
        }
      }
  }
}

/** warm lantern light on the water, flickering */
function drawLanternGlow() {
  for (const L of lanterns) {
    const R = (130 + L.hover * 30) * SC * Math.max(1, L.intensity);
    const flicker = 0.86 + 0.1 * Math.sin(L.phase * 7.3) + 0.06 * Math.sin(L.phase * 13.1);
    const { i0, i1, j0, j1 } = cellRange(L.x, L.y, R);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot((i + 0.5) * CW - L.x, (j + 0.5) * CH - L.y) / R;
        if (d < 1) {
          const q = 1 - d;
          lanternGlow[j * COLS + i] += q * q * flicker * (0.8 + 0.35 * L.hover);
        }
      }
  }
}

/** draws one koi into the koi layer: a shaded tube around the spine, eyes, a forked tail,
    pectoral fins, its shadow on the floor and a dark rim of water around it */
function stampKoi(f) {
  const nd = f.nodes, n = nd.length, R = f.radius, rad = BODY_PROFILE.map(p => p * R);

  // cells to visit: the spine's bounding box plus room for fins and tail
  let minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
  for (const p of nd) {
    minx = Math.min(minx, p.x);
    maxx = Math.max(maxx, p.x);
    miny = Math.min(miny, p.y);
    maxy = Math.max(maxy, p.y);
  }
  const pad = R * 2.6;
  const i0 = Math.max(0, ((minx - pad) / CW) | 0), i1 = Math.min(COLS - 1, ((maxx + pad) / CW) | 0);
  const j0 = Math.max(0, ((miny - pad) / CH) | 0), j1 = Math.min(ROWS - 1, ((maxy + pad) / CH) | 0);

  // tail: sways a beat after the body
  const lx = nd[n - 1].x, ly = nd[n - 1].y;
  let tdx = lx - nd[n - 2].x, tdy = ly - nd[n - 2].y;
  const tl = Math.hypot(tdx, tdy) || 1;
  tdx /= tl;
  tdy /= tl;
  const sway = Math.sin(f.tailPhase - 2.4) * 0.5, cs = Math.cos(sway), sn = Math.sin(sway);
  const tailX = tdx * cs - tdy * sn, tailY = tdx * sn + tdy * cs, tailLen = R * 2.1;

  // pectoral fins: either side of node 2, flapping slowly
  let bx = nd[3].x - nd[1].x, by = nd[3].y - nd[1].y;
  const bl = Math.hypot(bx, by) || 1;
  bx /= bl;
  by /= bl;
  const bodyAngle = Math.atan2(by, bx);
  const fins = [-1, 1].map(side => {
    const a = bodyAngle + side * (0.95 + 0.25 * Math.sin(f.tailPhase * 0.8 + side));
    return { x: nd[2].x - by * side * rad[2] * 0.75, y: nd[2].y + bx * side * rad[2] * 0.75, dx: Math.cos(a), dy: Math.sin(a) };
  });

  // eyes
  let hx = nd[0].x - nd[1].x, hy = nd[0].y - nd[1].y;
  const hl = Math.hypot(hx, hy) || 1;
  hx /= hl;
  hy /= hl;
  const eyes = [-1, 1].map(side => ({
    x: nd[0].x + hx * rad[0] * 0.2 - hy * side * rad[0] * 0.62,
    y: nd[0].y + hy * rad[0] * 0.2 + hx * side * rad[0] * 0.62,
  }));

  const shadowDX = Math.round((15 * SC) / CW), shadowDY = Math.round((20 * SC) / CH);
  const depthFade = 0.25 + 0.75 * f.depth; // deeper koi fade toward the water colour
  const finC = f.variety.fin.map(c => lerp(c, 235, 0.25));

  for (let j = j0; j <= j1; j++) {
    const py = (j + 0.5) * CH;
    for (let i = i0; i <= i1; i++) {
      const px = (i + 0.5) * CW, idx = j * COLS + i;

      // nearest spine segment: bk = segment, bu = how far along it, bs = which side (signed)
      let best = 1e18, bk = 0, bu = 0, bs = 0, svx = 1, svy = 0;
      for (let k = 0; k < n - 1; k++) {
        const ax = nd[k].x, ay = nd[k].y, vx = nd[k + 1].x - ax, vy = nd[k + 1].y - ay, L2 = vx * vx + vy * vy || 1;
        let u = ((px - ax) * vx + (py - ay) * vy) / L2;
        u = u < 0 ? 0 : u > 1 ? 1 : u;
        const qx = ax + vx * u - px, qy = ay + vy * u - py, d2 = qx * qx + qy * qy;
        if (d2 < best) {
          best = d2;
          bk = k;
          bu = u;
          bs = vx * (py - ay) - vy * (px - ax);
          svx = vx;
          svy = vy;
        }
      }
      const d = Math.sqrt(best), rr = rad[bk] + (rad[bk + 1] - rad[bk]) * bu;

      let g = null, r = 0, gg = 0, b = 0;
      if (d < rr) {
        // body: treat it as a round tube and light it from the upper left
        const sl = Math.hypot(svx, svy) || 1, pxn = -svy / sl, pyn = svx / sl;
        const q = clamp(bs / sl / rr, -1, 1), hz = Math.sqrt(1 - q * q); // q = across the body, hz = height of the tube there
        const lam = Math.max(0, pxn * q * LIGHT_DIR[0] + pyn * q * LIGHT_DIR[1] + hz * LIGHT_DIR[2]);
        const tt = (bk + bu) / (n - 1), shade = clamp(0.12 + 0.88 * lam - tt * 0.15, 0, 1);
        const pc = koiBodyColour(f, tt, q);
        const k = 0.28 + 0.95 * shade, spec = Math.pow(lam, 14) * 70;
        r = pc[0] * k + spec;
        gg = pc[1] * k + spec;
        b = pc[2] * k + spec;
        g = KOI_RAMP[Math.min(KOI_RAMP.length - 1, (shade * KOI_RAMP.length) | 0)];
        // fill the cell with the body colour too (like the leaves), softer toward the edges and the tail
        const onEye = tt < 0.12 && eyes.some(e => Math.hypot(px - e.x, (py - e.y) * 0.8) < CW * 0.8);
        const fillA = 0.2 * (1 - q * q) * (1 - Math.pow(tt, 1.4) * 0.92) * depthFade;
        const fk = k * (onEye ? 0.38 : 0.72); // the eye cells are a darker shade of the body, not black
        if (koiFillOn && fillA > 0.02) cellTints.push(i, j, pc[0] * fk, pc[1] * fk, pc[2] * fk, fillA);
        if (causticNet[idx] > 0.62 && lam > 0.55) {
          g = "*"; // light glinting off its back
          r += 40;
          gg += 40;
          b += 40;
        }
        if (onEye) {
          // a darker shade of the body around it, so the eye sits in the fish instead of punching a black hole
          g = "•";
          r = pc[0] * k * 0.42;
          gg = pc[1] * k * 0.42;
          b = pc[2] * k * 0.42;
        }
        if (j + shadowDY < ROWS && i + shadowDX < COLS) {
          const s2 = (j + shadowDY) * COLS + i + shadowDX; // shadow on the floor
          koiShadow[s2] = Math.max(koiShadow[s2], 0.75 * f.depth);
        }
      } else {
        if (d < rr + CW * 0.9) koiShadow[idx] = Math.max(koiShadow[idx], 0.95); // dark rim of water around the body
        // forked tail
        const ux = px - lx, uy = py - ly, u = (ux * tailX + uy * tailY) / tailLen;
        if (u > 0 && u < 1) {
          const lat = Math.abs(-ux * tailY + uy * tailX), width = R * (0.18 + 0.95 * u) * (1 - 0.25 * u);
          const fork = u > 0.7 && lat < R * 0.35 * (u - 0.7) * 3;
          if (lat < width && !fork) {
            g = lineGlyph(Math.atan2(uy, ux));
            const a = 0.95 - 0.35 * u;
            r = finC[0] * a;
            gg = finC[1] * a;
            b = finC[2] * a;
          }
        }
        // pectoral fins: thin ellipses
        if (!g)
          for (const fn of fins) {
            const ux2 = px - fn.x, uy2 = py - fn.y, a = ux2 * fn.dx + uy2 * fn.dy, c = -ux2 * fn.dy + uy2 * fn.dx;
            if (a > 0 && (a * a) / (R * R * 1.15) + (c * c) / (R * R * 0.18) < 1) {
              g = lineGlyph(Math.atan2(fn.dy, fn.dx));
              const al = 0.9 - (0.3 * a) / R;
              r = finC[0] * al;
              gg = finC[1] * al;
              b = finC[2] * al;
              break;
            }
          }
      }
      if (g) {
        koiGlyph[idx] = g;
        koiDepth[idx] = f.depth;
        koiR[idx] = lerp(PAL.koiFade[0], r, depthFade);
        koiG[idx] = lerp(PAL.koiFade[1], gg, depthFade);
        koiB[idx] = lerp(PAL.koiFade[2], b, depthFade);
      }
    }
  }
}

/** every cell becomes koi or water, with ripples, light, the section's mood and lightning */
function composite(aspect, scrollRows) {
  const fl = flash * flash, warm = mood.warm, moon = mood.moon, P = PAL;
  for (let j = 0; j < ROWS; j++) {
    const y = (j + scrollRows) * aspect;
    rowA.fill(0);
    noiseRow(rowA, COLS, t * 0.01, 0.03, y * 0.03, 1); // slow dark/light variation of the water
    for (let i = 0; i < COLS; i++) {
      const k = j * COLS + i;
      const dn = rowA[i];
      const gw = lanternGlow[k], rp = rippleStrength[k], nt = causticNet[k], sh = koiShadow[k];
      let r, g, b, ch;
      if (koiDepth[k] >= 0) {
        ch = koiGlyph[k];
        r = koiR[k] + gw * 95 + nt * 14;
        g = koiG[k] + gw * 60 + nt * 20;
        b = koiB[k] + gw * 25 + nt * 22;
        if (rp > 0.35) {
          ch = rippleGlyph[k];
          r += rp * P.koiRipple[0];
          g += rp * P.koiRipple[1];
          b += rp * P.koiRipple[2];
        }
      } else {
        const L = nt * 0.9 * (1 - sh * 0.8) + gw * 0.35;
        r = P.base[0] + dn * P.dn[0] + L * (P.light[0] + warm * P.warmLight[0] + moon * P.moonLight[0]) + gw * P.glow[0] + warm * P.warmTint[0] + moon * P.moonTint[0];
        g = P.base[1] + dn * P.dn[1] + L * (P.light[1] + warm * P.warmLight[1] + moon * P.moonLight[1]) + gw * P.glow[1] + warm * P.warmTint[1] + moon * P.moonTint[1];
        b = P.base[2] + dn * P.dn[2] + L * (P.light[2] + warm * P.warmLight[2] + moon * P.moonLight[2]) + gw * P.glow[2] + warm * P.warmTint[2] + moon * P.moonTint[2];
        if (sh > 0) {
          r *= 1 - sh * P.shadow;
          g *= 1 - sh * P.shadow;
          b *= 1 - sh * P.shadow;
        }
        if (rp > 0.22) {
          ch = rippleGlyph[k];
          r += rp * P.ripple[0];
          g += rp * P.ripple[1];
          b += rp * P.ripple[2];
        } else ch = L > 0.62 ? "~" : L > 0.4 ? "-" : L > 0.2 ? "·" : dn > 0.8 && hash2(i, gl ? j : j + scrollRows) > 0.93 ? "." : " ";
      }
      if (fl > 0.001) {
        r += fl * P.flash[0];
        g += fl * P.flash[1];
        b += fl * P.flash[2];
        if (ch === " " && fl > 0.25) ch = ".";
      }
      cellGlyph[k] = ch;
      cellR[k] = r;
      cellG[k] = g;
      cellB[k] = b;
    }
  }
}

/** lily pads (above the koi): radial veins, a notch, the odd flower */
function drawPads() {
  for (const p of pads) {
    const R = p.radius, px0 = p.x, py0 = p.y + Math.sin(t * 0.5 + p.bobPhase) * 1.5;
    const { i0, i1, j0, j1 } = cellRange(px0, py0, R);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const dx = (i + 0.5) * CW - px0, dy = (j + 0.5) * CH - py0, d = Math.hypot(dx, dy);
        if (d > R) continue;
        const a = Math.atan2(dy, dx);
        if (Math.abs(wrapAngle(a - p.notch)) < 0.28 && d > R * 0.12) continue;
        const k = j * COLS + i, e = d / R, v = noise(i * 0.4, j * 0.4), s = (0.55 + 0.45 * (1 - e)) * (0.8 + 0.3 * v) + lanternGlow[k] * 0.5;
        let ch = e > 0.86 ? (v > 0.5 ? "@" : "%") : e < 0.15 ? "o" : lineGlyph(a);
        let r = 48 * s + lanternGlow[k] * 60, g = 118 * s + lanternGlow[k] * 40, b = 62 * s;
        if (p.flower && d < R * 0.3) {
          const fd = d / (R * 0.3);
          ch = fd < 0.35 ? "*" : (i + j) & 1 ? "✿" : "❀";
          r = 236 - fd * 40;
          g = 150 - fd * 30;
          b = 170 - fd * 20;
        }
        cellGlyph[k] = ch;
        cellR[k] = r + flash * 80;
        cellG[k] = g + flash * 90;
        cellB[k] = b + flash * 90;
      }
  }
}

/** the name, tinted by koi passing beneath; fades out as you scroll.
    The name's characters live on their own grid (painted in paint()); here the pond cells under them are
    cleared ("" = reserved for the name, so later layers like rain skip them) and each character's colour is set. */
let nameFade = 0;
function drawTitle() {
  const fade = clamp(1 - scrollY / (H * 0.55), 0, 1);
  nameFade = fade;
  if (fade <= 0.01) return;
  if (fade > 0.4) for (let k = 0; k < N; k++) if (nameMask[k]) cellGlyph[k] = "";
  for (const nc of nameCells) {
    const k = cellAt(nc.x, nc.y);
    let [r, g, b] = PAL.name;
    if (k >= 0 && koiDepth[k] >= 0) {
      r = lerp(r, koiR[k] * 1.25, 0.6);
      g = lerp(g, koiG[k] * 1.25, 0.6);
      b = lerp(b, koiB[k] * 1.25, 0.6);
    }
    const glow = k >= 0 ? lanternGlow[k] : 0;
    nc.r = r + glow * 60;
    nc.gg = g + glow * 40;
    nc.b = b;
    nc.k = k;
  }
  for (let k = 0; k < N; k++) {
    const c = titleGlyph[k];
    if (!c) continue;
    const a = titleAlpha[k] * fade;
    let [r, g, b] = PAL.name;
    if (koiDepth[k] >= 0) {
      r = lerp(r, koiR[k] * 1.25, 0.6);
      g = lerp(g, koiG[k] * 1.25, 0.6);
      b = lerp(b, koiB[k] * 1.25, 0.6);
    }
    cellGlyph[k] = c;
    cellR[k] = lerp(cellR[k], r + lanternGlow[k] * 60, a);
    cellG[k] = lerp(cellG[k], g + lanternGlow[k] * 40, a);
    cellB[k] = lerp(cellB[k], b, a);
  }
}

/** rain streaks, food pellets and sparks from rising lanterns */
function drawSurfaceBits() {
  for (const s of streaks) {
    const k = cellAt(s.x, s.y);
    if (k < 0) continue;
    if (cellGlyph[k] === " " || cellGlyph[k] === "·") {
      cellGlyph[k] = Math.random() < 0.5 ? "'" : ",";
      cellR[k] += PAL.rain[0];
      cellG[k] += PAL.rain[1];
      cellB[k] += PAL.rain[2];
    }
  }
  for (const p of pellets) {
    const k = cellAt(p.x, p.y);
    if (k < 0) continue;
    const a = Math.min(1, p.life / 3);
    cellGlyph[k] = "•";
    cellR[k] = lerp(cellR[k], 196, a);
    cellG[k] = lerp(cellG[k], 142, a);
    cellB[k] = lerp(cellB[k], 86, a);
  }
  for (const s of sparks) {
    const k = cellAt(s.x, s.y);
    if (k < 0) continue;
    const a = Math.min(1, s.life);
    cellGlyph[k] = s.life > 0.7 ? "*" : "·";
    cellR[k] = 255 * a + cellR[k] * (1 - a);
    cellG[k] = 190 * a + cellG[k] * (1 - a);
    cellB[k] = 110 * a + cellB[k] * (1 - a);
  }
}

/** lanterns: a paper box, its reflection and a label in the grid; returns the glows and kanji
    that are painted separately (on top, in a serif font) */
function drawLanterns() {
  const glows = [], kanji = [];
  const box = ["╭─────╮", "│     │", "╰─────╯"];
  for (const L of lanterns) {
    const cx = Math.round(L.x / CW - 0.5), cy = Math.round(L.y / CH - 0.5);
    const flicker = 0.85 + 0.1 * Math.sin(L.phase * 7.3) + 0.05 * Math.sin(L.phase * 17), hv = L.hover;
    for (let rr = 0; rr < 3; rr++)
      for (let cc = 0; cc < 7; cc++) {
        const i = cx - 3 + cc, j = cy - 1 + rr;
        if (i < 0 || i >= COLS || j < 0 || j >= ROWS) continue;
        const k = j * COLS + i;
        cellGlyph[k] = box[rr][cc];
        cellR[k] = (PAL.lantern[0] + hv * 20) * flicker;
        cellG[k] = (PAL.lantern[1] + hv * 30) * flicker;
        cellB[k] = (PAL.lantern[2] + hv * 40) * flicker;
      }
    glows.push([(cx - 2) * CW, (cy - 1) * CH + CH * 0.5, 5 * CW, CH * 2, (0.22 + 0.12 * hv) * flicker * Math.min(1.6, L.intensity)]);
    kanji.push([(cx + 0.5) * CW, (cy + 0.5) * CH, L.info.kanji, flicker, hv]);

    // reflection: a wobbling column of ~ ≈ below it
    if (L.state !== "rise")
      for (let n = 2; n <= 5; n++) {
        const j = cy + n;
        if (j >= ROWS) break;
        const w = Math.round(Math.sin(t * 2.2 + n * 1.3 + L.phase) * 0.9);
        for (const o of [0, w]) {
          const i = cx + o;
          if (i < 0 || i >= COLS) continue;
          const k = j * COLS + i, a = (1 - n / 6) * 0.55 * flicker;
          cellGlyph[k] = n % 2 ? "~" : "≈";
          cellR[k] = lerp(cellR[k], PAL.reflection[0], a);
          cellG[k] = lerp(cellG[k], PAL.reflection[1], a);
          cellB[k] = lerp(cellB[k], PAL.reflection[2], a);
        }
      }

    // label above a map lantern ("→ about"), brighter on hover
    if (L.kind === "nav" && L.state === "float") {
      const s = "→ " + L.info.label, row = cy - 2, start = Math.round(L.x / CW - s.length / 2), a = Math.max(hv, 0.28);
      if (row >= 0 && row < ROWS)
        for (let n = 0; n < s.length; n++) {
          const i = start + n;
          if (i < 0 || i >= COLS || s[n] === " ") continue;
          const k = row * COLS + i;
          cellGlyph[k] = s[n];
          cellR[k] = lerp(cellR[k], PAL.label[0], a);
          cellG[k] = lerp(cellG[k], PAL.label[1], a);
          cellB[k] = lerp(cellB[k], PAL.label[2], a);
        }
    }
  }
  return { glows, kanji };
}

/** puts it all on the canvas: background, lantern glows, leaf tints, the characters, then the kanji */
// ---- without a graphics card (see fast-paint.js): the painted cells are kept between frames ----
// Drawing text is the slowest part of a frame, but only about a tenth of the cells change from one frame
// to the next. So the cells live on a canvas of their own, and only the ones that changed are repainted.
// Scrolling drifts the water by whole rows. That canvas is a loop of rows, so a drift only moves its starting
// row (topRow): what's painted stays where it is, and just the rows coming into view are painted.
const cellCanvas = document.createElement("canvas");
const cellCtx = cellCanvas.getContext("2d", { alpha: false });
let paintedText, paintedBack; // what each cell was last painted with: character + colour, background
let cellBack;                 // this frame's background of each cell (water, plus any tint)
let cellUnderGlow;            // 1 where a lantern's glow lies: those characters are drawn over it, every frame
let rowPx, topRow = 0;         // a row's height in screen pixels, and the canvas row shown at the top
let sweepRow = 0;             // one row per frame is repainted anyway, so nothing stray can linger

function resetCellCanvas() {
  cellCanvas.width = canvas.width;
  rowPx = Math.round((CH * canvas.width) / W);
  cellCanvas.height = ROWS * rowPx;
  paintedText = new Uint32Array(N).fill(0xffffffff);
  paintedBack = new Uint32Array(N).fill(0xffffffff);
}

/** a cell's character and colour as one number (0 = blank); colours have 5 bits per channel, like rgb() */
function textKey(k) {
  const ch = cellGlyph[k];
  if (!ch || ch === " ") return 0;
  const r = clamp(cellR[k], 0, 255) >> 3, g = clamp(cellG[k], 0, 255) >> 3, b = clamp(cellB[k], 0, 255) >> 3;
  return ((ch.charCodeAt(0) << 15) | (r << 10) | (g << 5) | b) >>> 0;
}

/** every cell's background, and which cells a lantern's glow falls on */
function prepareCells(glows) {
  if (!cellBack || cellBack.length !== N) {
    cellBack = new Uint32Array(N);
    cellUnderGlow = new Uint8Array(N);
  }
  // backgrounds: the water (lighter during lightning), then the tints on top of each other
  const f = flash > 0.02 ? flash * 0.12 : 0, bg = PAL.bg;
  cellBack.fill((lerp(bg[0], 150, f) << 16) | (lerp(bg[1], 170, f) << 8) | lerp(bg[2], 190, f));
  for (let n = 0; n < cellTints.length; n += 6) {
    const i = cellTints[n], j = cellTints[n + 1], a = cellTints[n + 5];
    if (i < 0 || i >= COLS || j < 0 || j >= ROWS) continue;
    const k = j * COLS + i, v = cellBack[k];
    const r = lerp(v >> 16, clamp(cellTints[n + 2], 0, 255), a), g = lerp((v >> 8) & 255, clamp(cellTints[n + 3], 0, 255), a), b = lerp(v & 255, clamp(cellTints[n + 4], 0, 255), a);
    cellBack[k] = (r << 16) | (g << 8) | b;
  }
  cellUnderGlow.fill(0);
  for (const [x, y, w, h] of glows) {
    const i0 = Math.max(0, ((x - w * 0.4) / CW) | 0), i1 = Math.min(COLS - 1, ((x + w * 1.4) / CW) | 0);
    const j0 = Math.max(0, ((y - h * 0.6) / CH) | 0), j1 = Math.min(ROWS - 1, ((y + h * 1.6) / CH) | 0);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) cellUnderGlow[j * COLS + i] = 1;
  }
}

function paintCells() {
  if (cellCanvas.width !== canvas.width || !paintedText || paintedText.length !== N) resetCellCanvas();
  const D = canvas.width / W, c = cellCtx;

  c.setTransform(1, 0, 0, 1, 0, 0);
  c.font = `${FS * D}px ${FONT}`;
  c.textBaseline = "middle";
  c.textAlign = "left";
  sweepRow = (sweepRow + 1) % ROWS;
  topRow = ((Math.floor(scrollPix / CH) % ROWS) + ROWS) % ROWS;
  for (let j = 0; j < ROWS; j++) {
    const row = (j + topRow) % ROWS, y0 = row * rowPx, y = y0 + rowPx / 2;
    for (let i = 0; i < COLS; i++) {
      const k = j * COLS + i, p = row * COLS + i, text = cellUnderGlow[k] ? 0 : textKey(k), back = cellBack[k];
      if (text === paintedText[p] && back === paintedBack[p] && j !== sweepRow) continue;
      paintedText[p] = text;
      paintedBack[p] = back;
      const x0 = Math.round(i * CW * D);
      c.fillStyle = `rgb(${back >> 16},${(back >> 8) & 255},${back & 255})`;
      c.fillRect(x0, y0, Math.round((i + 1) * CW * D) - x0, rowPx);
      if (!text) continue;
      c.fillStyle = rgb(cellR[k], cellG[k], cellB[k]);
      c.fillText(cellGlyph[k], i * CW * D, y);
    }
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // the loop, unrolled: from the top row down, then the rest from its beginning
  const cut = topRow * rowPx, below = cellCanvas.height - cut, w = cellCanvas.width;
  ctx.drawImage(cellCanvas, 0, cut, w, below, 0, 0, w, below);
  if (cut) ctx.drawImage(cellCanvas, 0, 0, w, cut, 0, below, w, cut);
  ctx.restore();
}

function paint({ glows, kanji }) {
  const scale = canvas.width / W;
  prepareCells(glows);
  gatherCells(scale);
  paintFrost({ glows, kanji });
  if (gl) {
    paintWater(scale);
    ctx.clearRect(0, 0, W, H);
  } else paintCells();
  for (const [x, y, w, h, a] of glows) {
    ctx.fillStyle = `rgba(255,150,60,${a})`;
    ctx.fillRect(x, y, w, h);
    const g = ctx.createRadialGradient(x + w / 2, y + h / 2, 2, x + w / 2, y + h / 2, w * 0.9);
    g.addColorStop(0, `rgba(255,190,110,${a * 0.9})`);
    g.addColorStop(1, "rgba(255,140,50,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - w * 0.4, y - h * 0.6, w * 1.8, h * 2.2);
  }

  ctx.font = `${FS}px ${FONT}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  for (let k = 0; k < N; k++) {
    if (!cellUnderGlow[k] || !textKey(k)) continue;
    ctx.fillStyle = rgb(cellR[k], cellG[k], cellB[k]);
    ctx.fillText(cellGlyph[k], (k % COLS) * CW, (((k / COLS) | 0) + 0.5) * CH);
  }
  if (gl)
    for (const k of wideCells) {
      ctx.fillStyle = rgb(cellR[k], cellG[k], cellB[k]);
      ctx.fillText(cellGlyph[k], (k % COLS) * CW, (((k / COLS) | 0) + 0.5) * CH);
    }
  let lastStyle = null; // only change fillStyle when the colour changes

  // the name, on its own grid, where nothing else has claimed the pond cell under it since drawTitle
  if (nameFade > 0.01 && nameCells.length) {
    ctx.font = `${nameFS.toFixed(2)}px ${FONT}`;
    lastStyle = null;
    for (const nc of nameCells) {
      if (nc.k >= 0 && cellGlyph[nc.k] !== "" && nameFade > 0.4) continue;
      const a = nc.a * nameFade;
      const s = rgb(lerp(PAL.bg[0], nc.r, a), lerp(PAL.bg[1], nc.gg, a), lerp(PAL.bg[2], nc.b, a));
      if (s !== lastStyle) {
        ctx.fillStyle = s;
        lastStyle = s;
      }
      ctx.fillText(nc.g, nc.x - nameCW / 2, nc.y);
    }
  }

  ctx.textAlign = "center";
  ctx.font = `600 ${Math.round(FS * 1.15)}px "Noto Serif JP",serif`;
  for (const [x, y, kj, flicker, hv] of kanji) {
    ctx.fillStyle = `rgba(${PAL.kanji[0]},${(PAL.kanji[1] + hv * 20) | 0},${(PAL.kanji[2] + hv * 40) | 0},${0.85 * flicker + 0.15})`;
    ctx.shadowColor = "rgba(255,160,70,.9)";
    ctx.shadowBlur = 10 + hv * 8;
    ctx.fillText(kj, x, y + 1);
  }
  ctx.shadowBlur = 0;
}
