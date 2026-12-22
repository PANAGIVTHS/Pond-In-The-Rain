/* =============================================================================
   The name on the water, and the lily pads.
   The name is drawn once (on resize) onto a hidden canvas, then each cell is
   sampled to see how much of it the letters cover; coverage picks a character.
   ============================================================================= */

// The name is pre-rendered (js/title-image.js) so it looks identical on every device,
// whatever fonts it has. It's used when CONFIG.name matches; otherwise the name is typed in the web font.
const titleImg = new Image();
titleImg.onload = () => {
  if (N) resize();
};
titleImg.src = TITLE_IMG.src;

// how a cell's coverage (c, 0..1) becomes a character: [glyph, opacity], or null for an empty cell.
// e.edge = the cell sits on an outline, e.angleFrom45 = how far that outline is from a 45° diagonal,
// e.slash = the / or \ that follows it. (Copied verbatim from headers/header_soft.html and header_ascii.html.)
const TITLE_STYLES = {
  soft: (c, e) => {
    if (c < 0.07) return null;
    return [c > 0.74 ? "█" : c > 0.52 ? "▓" : c > 0.32 ? "▒" : c > 0.18 ? "░" : c > 0.11 ? ":" : "·", c > 0.32 ? 0.9 : 0.6];
  },
  ascii: (c, e) => {
    if (c < 0.1) return null;
    const ramp = ".:-=+*#%@";
    let g = ramp[Math.min(ramp.length - 1, Math.floor(c * ramp.length * 1.05))];
    if (e.edge && e.angleFrom45 < 20 && c > 0.18 && c < 0.65) g = e.slash;
    return [g, 0.95];
  },
};

function buildTitle() {
  titleGlyph = new Array(N).fill(null);
  titleAlpha = new Float32Array(N);

  // 1. draw the name, white on transparent, onto an offscreen canvas the size of the screen
  const off = document.createElement("canvas");
  off.width = W;
  off.height = H;
  const o = off.getContext("2d");
  const lines = CONFIG.name.split("\n"), nl = lines.length;
  const useImg = CONFIG.name === TITLE_IMG.name && titleImg.complete && titleImg.naturalWidth > 0;
  let size = Math.min(H * (nl > 1 ? 0.2 : 0.21), W * 0.2);
  const setFont = () => (o.font = `italic 500 ${size}px "Cormorant Garamond", Georgia, serif`);
  setFont();
  const textW = useImg ? TITLE_IMG.twRatio * size : Math.max(...lines.map(l => o.measureText(l).width));
  if (textW > W * 0.86) {
    size *= (W * 0.86) / textW;
    setFont();
  }
  const lineH = size * 0.92;
  const lastY = H * 0.29 + ((nl - 1) * lineH) / 2; // the last line sits where a one-line name would
  if (useImg) {
    const k = size / TITLE_IMG.S0, iw = titleImg.naturalWidth * k, ih = titleImg.naturalHeight * k;
    o.drawImage(titleImg, W / 2 - iw / 2, H * 0.29 - ih / 2, iw, ih);
  } else {
    o.fillStyle = "#fff";
    o.textAlign = "center";
    o.textBaseline = "middle";
    lines.forEach((l, n) => o.fillText(l, W / 2, lastY - (nl - 1 - n) * lineH));
  }

  // 2. the name has its own grid: always CONFIG.nameCols characters across its width, so it keeps the
  //    same shape on every screen (the characters just get smaller). The pond's grid is unchanged.
  const drawnW = useImg ? TITLE_IMG.twRatio * size : Math.max(...lines.map(l => o.measureText(l).width));
  nameCW = drawnW > 0 ? drawnW / (CONFIG.nameCols || 104) : CW; // (no name: nothing gets drawn, keep the grid sane)
  nameFS = nameCW / (CW / FS);
  nameCH = nameFS * 1.22;
  const x0n = Math.max(0, Math.floor((W / 2 - drawnW * 0.6) / nameCW)), x1n = Math.min(Math.ceil(W / nameCW), Math.ceil((W / 2 + drawnW * 0.6) / nameCW));
  const y0n = Math.max(0, Math.floor((H * 0.29 - size * 1.3) / nameCH)), y1n = Math.min(Math.ceil(H / nameCH), Math.ceil((lastY + size * 0.7) / nameCH));
  const NC = x1n - x0n + 2, NR = y1n - y0n + 2;

  // 3. sample each name cell at 3×3 points: average coverage and the strongest single sample
  const px = o.getImageData(0, 0, W, H).data;
  const cover = new Float32Array(NC * NR), peak = new Float32Array(NC * NR);
  for (let j = 0; j < NR; j++)
    for (let i = 0; i < NC; i++) {
      const s = [];
      for (const oy of [0.17, 0.5, 0.83])
        for (const ox of [0.17, 0.5, 0.83]) {
          const x = Math.min(W - 1, ((x0n + i + ox) * nameCW) | 0), y = Math.min(H - 1, ((y0n + j + oy) * nameCH) | 0);
          s.push(x < 0 || y < 0 ? 0 : px[(y * W + x) * 4 + 3] / 255);
        }
      const k = j * NC + i;
      let sum = 0;
      for (const v of s) sum += v;
      cover[k] = sum / 9;
      peak[k] = Math.max(...s);
    }

  // 4. coverage → characters, with outline direction from the coverage gradient
  const rule = TITLE_STYLES[CONFIG.titleStyle] || TITLE_STYLES.ascii;
  nameCells = [];
  nameGrid = { cols: NC, rows: NR, x: x0n * nameCW, y: y0n * nameCH };
  nameMask = new Uint8Array(N);
  for (let j = 1; j < NR - 1; j++)
    for (let i = 1; i < NC - 1; i++) {
      const k = j * NC + i, c = cover[k];
      if (peak[k] < 0.05) continue;
      const gx = (cover[k + 1] - cover[k - 1]) / nameCW, gy = (cover[k + NC] - cover[k - NC]) / nameCH;
      const m = Math.hypot(gx * nameCW, gy * nameCH);
      const e = {
        edge: c < 0.85 && (m > 0.3 || c < 0.45),
        angleFrom45: Math.abs((Math.atan2(Math.abs(gy) * nameCH, Math.abs(gx) * nameCW) * 180) / Math.PI - 45),
        slash: lineGlyph(Math.atan2(gy, gx) + Math.PI / 2),
      };
      const r = rule(c, e);
      if (!r) continue;
      const x = (x0n + i + 0.5) * nameCW, y = (y0n + j + 0.5) * nameCH;
      nameCells.push({ x, y, col: i, row: j, g: r[0], a: r[1] });
      const mk = cellAt(x, y);
      if (mk >= 0) nameMask[mk] = 1; // the pond's cell under this character is cleared for the name
    }

  // 5. a tight box around each line of the name: the koi keep out so it stays readable
  titleBoxes = lines
    .map((_, n) => {
      const cy = lastY - (nl - 1 - n) * lineH;
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const nc of nameCells) {
        const x = nc.x, y = nc.y;
        if (Math.abs(y - cy) > lineH * 0.62) continue;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      const pad = CW * 0.8;
      return x1 > x0 ? { x0: x0 - pad, y0: y0 - CH * 0.6, x1: x1 + pad, y1: y1 + CH * 0.6 } : null;
    })
    .filter(Boolean);

  // 5. the tagline, one row under the name
  const row = Math.round((lastY + size * 0.58) / CH) + 1;
  const tag = CONFIG.tagline.toLowerCase(), start = Math.round(COLS / 2 - tag.length / 2);
  for (let n = 0; n < tag.length; n++) {
    const i = start + n;
    if (i < 0 || i >= COLS || tag[n] === " ") continue;
    const k = row * COLS + i;
    titleGlyph[k] = tag[n];
    titleAlpha[k] = 0.7;
  }
}

/** is the name showing? (it fades out as you scroll down) */
const titleVisible = () => scrollY < H * 0.4;

/** distance from a point to a box (0 inside) and the unit direction out of it */
function boxAway(b, x, y) {
  const dx = x < b.x0 ? x - b.x0 : x > b.x1 ? x - b.x1 : 0;
  const dy = y < b.y0 ? y - b.y0 : y > b.y1 ? y - b.y1 : 0;
  if (dx || dy) {
    const d = Math.hypot(dx, dy);
    return { d, ux: dx / d, uy: dy / d };
  }
  // inside: leave by the nearest side
  const l = x - b.x0, r = b.x1 - x, t = y - b.y0, bt = b.y1 - y, m = Math.min(l, r, t, bt);
  return { d: 0, ux: m === l ? -1 : m === r ? 1 : 0, uy: m === t ? -1 : m === bt ? 1 : 0 };
}

// ---- lily pads -------------------------------------------------------------
let pads = [];
function placePads() {
  // x, y (fractions of the screen), radius, has a flower
  const spots = [[0.09, 0.8, 62, 1], [0.9, 0.72, 54, 0], [0.14, 0.16, 44, 0], [0.85, 0.17, 50, 1], [0.6, 0.9, 40, 0], [0.38, 0.62, 30, 0]];
  pads = spots.map(([x, y, r, flower]) => ({
    x: x * W,
    y: y * H,
    radius: r * SC * (W < 640 ? 0.8 : 1),
    notch: rnd(0, 6.28),
    flower,
    bobPhase: rnd(0, 6),
  }));
}
