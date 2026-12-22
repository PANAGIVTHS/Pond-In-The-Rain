/* =============================================================================
   Fast painting.
   1. The pond on the graphics card: every cell's character and colours go into two tiny
      textures (one pixel per cell), and one draw call turns them into the whole picture.
      The name is a second grid drawn the same way; flowers and the lanterns' kanji are
      small stamps. Nothing is drawn letter by letter, so scrolling costs no more than
      standing still. Without WebGL 2, render.js paints on a 2D canvas instead.
   2. The frosted glass: blurring the real picture behind every card, on every frame, is
      slow. But the pond is a grid of known colours, so its blurred version can be worked
      out directly, one pixel per cell, and stretched behind each card.
   ============================================================================= */

/* ---- glyph atlases: every character in use, drawn once, white on black ---- */
const ATLAS_COLS = 32;
function makeAtlas(rows) {
  const sheet = document.createElement("canvas"), c = sheet.getContext("2d", { alpha: false, willReadFrequently: true });
  return {
    sheet,
    slot: new Uint8Array(65536), // character code -> its place on the sheet (0 = not drawn yet)
    ink: new Float32Array(256),  // how much of its cell each one covers, 0..1
    wide: new Uint8Array(256),   // 1 = wider than a cell (a flower)
    slotW: 0, slotH: 0, middle: 0, count: 1, changed: false, // place 0 stays empty: a blank cell

    reset(cellW, cellH, fontSize) {
      this.slotW = Math.ceil(cellW) + 2; // a pixel spare on each side, so neighbours don't touch
      this.slotH = Math.ceil(cellH);
      this.middle = cellH / 2;
      sheet.width = ATLAS_COLS * this.slotW;
      sheet.height = rows * this.slotH;
      c.font = `${fontSize}px ${FONT}`;
      c.textBaseline = "middle";
      c.fillStyle = "#fff";
      this.slot.fill(0);
      this.count = 1;
      this.changed = true;
    },

    add(code) {
      if (this.count >= ATLAS_COLS * rows) return 0;
      const { slotW, slotH } = this, n = this.count++, ch = String.fromCharCode(code);
      const x = (n % ATLAS_COLS) * slotW, y = ((n / ATLAS_COLS) | 0) * slotH;
      this.wide[n] = c.measureText(ch).width > slotW - 1 ? 1 : 0;
      c.save();
      c.beginPath();
      c.rect(x, y, slotW, slotH);
      c.clip();
      c.fillText(ch, x + 1, y + this.middle);
      c.restore();
      const d = c.getImageData(x, y, slotW, slotH).data;
      let ink = 0;
      for (let k = 0; k < d.length; k += 4) ink += d[k];
      this.ink[n] = ink / 255 / ((slotW - 2) * slotH);
      this.slot[code] = n;
      this.changed = true;
      return n;
    },
  };
}
const pondAtlas = makeAtlas(8), nameAtlas = makeAtlas(4);
let atlasStale = true; // set when the font or the sizes change

/* ---- the graphics card ---- */
const waterCanvas = document.createElement("canvas");
let gl = null, card = null;
const MAX_GLOWS = 16;

const FULL_SCREEN = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`;

// a grid of characters: the water (with backgrounds and lantern glows), or the name (just ink, over the water)
const GRID_SHADER = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D text, back, atlas; // per cell: colour + character, background; the characters
uniform ivec2 grid, slot;            // columns and rows, size of a place on the atlas
uniform vec2 size, origin;           // cell size and the grid's corner, in screen pixels, not always whole
uniform int height, glows;
uniform bool inkOnly;
uniform vec4 glowBox[${MAX_GLOWS}];  // x, y, width, height
uniform float glowLight[${MAX_GLOWS}], pixel;
out vec4 colour;
ivec2 corner(ivec2 c) { return ivec2(floor(origin + vec2(c) * size + .5)); } // top left pixel of a cell
float inside(vec2 q, vec2 a, vec2 b) {
  vec2 e = clamp(min(q - a, b - q) + .5, 0., 1.);
  return e.x * e.y;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.x, height - 1 - int(gl_FragCoord.y));
  ivec2 cell = ivec2(floor((vec2(p) - origin) / size));
  cell -= ivec2(lessThan(p, corner(cell)));
  cell += ivec2(greaterThanEqual(p, corner(cell + 1)));
  if (inkOnly && (any(lessThan(cell, ivec2(0))) || any(greaterThanEqual(cell, grid)))) discard;
  cell = clamp(cell, ivec2(0), grid - 1);
  vec4 t = texelFetch(text, cell, 0);
  int g = int(t.a * 255. + .5);
  float ink = g == 0 ? 0. : texelFetch(atlas, ivec2(g % ${ATLAS_COLS}, g / ${ATLAS_COLS}) * slot + p - corner(cell) + ivec2(1, 0), 0).r;
  if (inkOnly) {
    colour = vec4(t.rgb * ink, ink);
    return;
  }
  vec3 b = texelFetch(back, cell, 0).rgb;
  vec2 q = vec2(p) + .5;
  for (int n = 0; n < glows; n++) { // a lantern's light: a warm box, then a soft round glow around it
    vec2 at = glowBox[n].xy, wh = glowBox[n].zw;
    float a = glowLight[n];
    b = mix(b, vec3(255., 150., 60.) / 255., a * inside(q, at, at + wh));
    float d = clamp((distance(q, at + wh / 2.) - 2. * pixel) / (wh.x * .9 - 2. * pixel), 0., 1.);
    b = mix(b, mix(vec3(255., 190., 110.), vec3(255., 140., 50.), d) / 255., a * .9 * (1. - d) * inside(q, at - wh * vec2(.4, .6), at + wh * vec2(1.4, 1.6)));
  }
  colour = vec4(mix(b, t.rgb, ink), 1.);
}`;

// a stamp: a rectangle copied from a sheet to the screen, in its own colours or tinted
const STAMP_PLACE = `#version 300 es
uniform vec4 place;   // x, y, width, height on screen
uniform vec2 screen;
out vec2 at;
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  at = c * place.zw;
  vec2 p = (place.xy + at) / screen;
  gl_Position = vec4(p.x * 2. - 1., 1. - p.y * 2., 0., 1.);
}`;
const STAMP_SHADER = `#version 300 es
precision highp float;
uniform sampler2D sheet;
uniform vec2 from;    // the rectangle's corner on the sheet
uniform vec4 tint;    // colour for white-on-black sheets; tint.a = 0 keeps the sheet's own colours
in vec2 at;
out vec4 colour;
void main() {
  vec4 s = texelFetch(sheet, ivec2(from + at), 0);
  colour = tint.a > 0. ? vec4(tint.rgb * s.r, s.r) : s;
}`;

function buildProgram(g, vertex, fragment, uniforms) {
  const program = g.createProgram();
  for (const [type, source] of [[g.VERTEX_SHADER, vertex], [g.FRAGMENT_SHADER, fragment]]) {
    const shader = g.createShader(type);
    g.shaderSource(shader, source);
    g.compileShader(shader);
    g.attachShader(program, shader);
  }
  g.linkProgram(program);
  if (!g.getProgramParameter(program, g.LINK_STATUS)) return null;
  const at = {};
  for (const u of uniforms) at[u] = g.getUniformLocation(program, u);
  return { program, at };
}

const TEXTURES = ["text", "back", "atlas", "nameText", "nameAtlas", "flowers", "kanji"]; // texture unit = position here
function startCard() {
  // "major performance caveat" = no real graphics card behind it: the 2D canvas is faster then
  const g = waterCanvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: true });
  if (!g) return;
  const grid = buildProgram(g, FULL_SCREEN, GRID_SHADER, ["text", "back", "atlas", "grid", "slot", "size", "origin", "height", "glows", "inkOnly", "glowBox", "glowLight", "pixel"]);
  const stamp = buildProgram(g, STAMP_PLACE, STAMP_SHADER, ["sheet", "place", "screen", "from", "tint"]);
  if (!grid || !stamp) return;
  const unit = {};
  TEXTURES.forEach((name, n) => {
    unit[name] = n;
    g.activeTexture(g.TEXTURE0 + n);
    g.bindTexture(g.TEXTURE_2D, g.createTexture());
    for (const p of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, p, g.NEAREST);
    for (const p of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, p, g.CLAMP_TO_EDGE);
  });
  g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
  card = { grid, stamp, unit, sizes: {} };
  canvas.before(waterCanvas); // under the 2D canvas, which then stays empty and only takes the pointer
  waterCanvas.addEventListener("webglcontextlost", () => leaveCard("the graphics card was taken away"));
  gl = g;
}

/** whatever goes wrong with the card, the pond carries on with the 2D canvas */
function leaveCard(why) {
  if (!gl) return;
  gl = null;
  waterCanvas.remove();
  resize(); // sizes and sheets are set up a little differently without the card
  console.warn("pond: drawing without the graphics card (" + why + ")");
}

/** did the first frames really arrive? the water is never pure black, so black means the card didn't draw */
let cardChecks = 3;
function checkCard() {
  if (!cardChecks) return;
  cardChecks--;
  const p = new Uint8Array(4), error = gl.getError();
  gl.readPixels((canvas.width / 2) | 0, (canvas.height / 2) | 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p);
  if (error || p[0] + p[1] + p[2] === 0) throw new Error(error ? "error " + error : "it drew nothing");
}

try {
  startCard();
} catch (e) {
  gl = null;
}

/** sends pixels (4 bytes each) to a texture; the texture is only made anew when its size changes */
function sendPixels(name, w, h, pixels) {
  gl.activeTexture(gl.TEXTURE0 + card.unit[name]);
  if (card.sizes[name] !== w * 65536 + h) {
    card.sizes[name] = w * 65536 + h;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
}
function sendSheet(name, sheet, premultiply) {
  gl.activeTexture(gl.TEXTURE0 + card.unit[name]);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
}

let textPixels, backPixels; // what goes to the card: 4 bytes per cell
let flowerCells = [];       // cells whose character is wider than a cell: stamped on top

/** collects every cell's character and colours, for the card and for the glass */
function gatherCells(scale) {
  if (!textPixels || textPixels.length !== N * 4) {
    textPixels = new Uint8Array(N * 4);
    backPixels = new Uint8Array(N * 4);
  }
  if (atlasStale) {
    pondAtlas.reset(CW * scale, CH * scale, FS * scale);
    if (nameCW) nameAtlas.reset(nameCW * scale, nameCH * scale, +nameFS.toFixed(2) * scale);
    flowerSheet.width = 0;
    atlasStale = false;
  }
  const slot = pondAtlas.slot;
  for (let k = 0, o = 0; k < N; k++, o += 4) {
    const back = cellBack[k], ch = cellGlyph[k];
    backPixels[o] = back >> 16;
    backPixels[o + 1] = back >> 8;
    backPixels[o + 2] = back;
    if (!ch || ch === " ") {
      textPixels[o + 3] = 0;
      continue;
    }
    const code = ch.charCodeAt(0);
    // colours in steps of 8, exactly like rgb()
    textPixels[o] = (clamp(cellR[k], 0, 255) & 248) | 4;
    textPixels[o + 1] = (clamp(cellG[k], 0, 255) & 248) | 4;
    textPixels[o + 2] = (clamp(cellB[k], 0, 255) & 248) | 4;
    textPixels[o + 3] = slot[code] || pondAtlas.add(code);
  }
}

/** the whole pond, on the card: the water with the lanterns' light, the flowers, the name, the kanji */
function paintOnCard({ glows, kanji }, scale) {
  if (waterCanvas.width !== canvas.width || waterCanvas.height !== canvas.height) {
    waterCanvas.width = canvas.width;
    waterCanvas.height = canvas.height;
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  flowerCells = [];
  for (let k = 0, o = 3; k < N; k++, o += 4)
    if (textPixels[o] && pondAtlas.wide[textPixels[o]]) {
      flowerCells.push(k);
      textPixels[o] = 0;
    }

  const { at, program } = card.grid, unit = card.unit;
  gl.useProgram(program);
  sendPixels("text", COLS, ROWS, textPixels);
  sendPixels("back", COLS, ROWS, backPixels);
  if (pondAtlas.changed) sendSheet("atlas", pondAtlas.sheet, false);
  pondAtlas.changed = false;
  const lights = glows.slice(0, MAX_GLOWS);
  gl.uniform1i(at.glows, lights.length);
  if (lights.length) {
    gl.uniform4fv(at.glowBox, lights.flatMap(([x, y, w, h]) => [x * scale, y * scale, w * scale, h * scale]));
    gl.uniform1fv(at.glowLight, lights.map(g => g[4]));
  }
  gl.uniform1f(at.pixel, scale);
  gl.uniform1i(at.height, canvas.height);
  gl.uniform1i(at.inkOnly, 0);
  gl.uniform1i(at.text, unit.text);
  gl.uniform1i(at.back, unit.back);
  gl.uniform1i(at.atlas, unit.atlas);
  gl.uniform2i(at.grid, COLS, ROWS);
  gl.uniform2i(at.slot, pondAtlas.slotW, pondAtlas.slotH);
  gl.uniform2f(at.size, CW * scale, CH * scale);
  gl.uniform2f(at.origin, 0, 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);

  gl.enable(gl.BLEND);
  if (nameFade > 0.01 && nameCells.length) stampName(scale);
  gl.useProgram(card.stamp.program);
  gl.uniform2f(card.stamp.at.screen, canvas.width, canvas.height);
  if (flowerCells.length) stampFlowers(scale);
  if (kanji.length) stampKanji(kanji, scale);
  gl.disable(gl.BLEND);
  checkCard();
}

/** the name: its own finer grid, only the part of the screen it covers */
let namePixels;
function stampName(scale) {
  const { cols, rows, x, y } = nameGrid, at = card.grid.at;
  if (!namePixels || namePixels.length !== cols * rows * 4) namePixels = new Uint8Array(cols * rows * 4);
  namePixels.fill(0);
  for (const nc of nameCells) {
    if (nc.k >= 0 && cellGlyph[nc.k] !== "" && nameFade > 0.4) continue; // something else is in front of it
    const a = nc.a * nameFade, o = (nc.row * cols + nc.col) * 4, code = nc.g.charCodeAt(0);
    namePixels[o] = (clamp(lerp(PAL.bg[0], nc.r, a), 0, 255) & 248) | 4;
    namePixels[o + 1] = (clamp(lerp(PAL.bg[1], nc.gg, a), 0, 255) & 248) | 4;
    namePixels[o + 2] = (clamp(lerp(PAL.bg[2], nc.b, a), 0, 255) & 248) | 4;
    namePixels[o + 3] = nameAtlas.slot[code] || nameAtlas.add(code);
  }
  sendPixels("nameText", cols, rows, namePixels);
  if (nameAtlas.changed) sendSheet("nameAtlas", nameAtlas.sheet, false);
  nameAtlas.changed = false;
  gl.uniform1i(at.inkOnly, 1);
  gl.uniform1i(at.text, card.unit.nameText);
  gl.uniform1i(at.atlas, card.unit.nameAtlas);
  gl.uniform2i(at.grid, cols, rows);
  gl.uniform2i(at.slot, nameAtlas.slotW, nameAtlas.slotH);
  gl.uniform2f(at.size, nameCW * scale, nameCH * scale);
  gl.uniform2f(at.origin, x * scale, y * scale);
  const h = Math.ceil(rows * nameCH * scale) + 2;
  gl.enable(gl.SCISSOR_TEST);
  gl.scissor(Math.floor(x * scale) - 1, canvas.height - Math.floor(y * scale) - h, Math.ceil(cols * nameCW * scale) + 2, h);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.disable(gl.SCISSOR_TEST);
}

function stamp(x, y, w, h, fromX, fromY) {
  gl.uniform4f(card.stamp.at.place, x, y, w, h);
  gl.uniform2f(card.stamp.at.from, fromX, fromY);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

/** flowers are wider than a cell, so they can't be part of the grid */
const flowerSheet = document.createElement("canvas"), flowerCtx = flowerSheet.getContext("2d", { alpha: false });
let flowerKinds = [];
function stampFlowers(scale) {
  const w = Math.ceil(CW * scale * 3), h = Math.ceil(CH * scale * 1.5), kinds = 8;
  if (flowerSheet.width !== w * kinds || flowerSheet.height !== h) {
    flowerSheet.width = w * kinds;
    flowerSheet.height = h;
    flowerKinds = [];
  }
  let added = false;
  for (const k of flowerCells) {
    const ch = cellGlyph[k];
    if (flowerKinds.includes(ch) || flowerKinds.length >= kinds) continue;
    flowerCtx.font = `${FS * scale}px ${FONT}`;
    flowerCtx.textBaseline = "middle";
    flowerCtx.fillStyle = "#fff";
    flowerCtx.fillText(ch, flowerKinds.length * w + 1, h / 2);
    flowerKinds.push(ch);
    added = true;
  }
  if (added) sendSheet("flowers", flowerSheet, false);
  gl.uniform1i(card.stamp.at.sheet, card.unit.flowers);
  for (const k of flowerCells) {
    const n = flowerKinds.indexOf(cellGlyph[k]), o = k * 4;
    if (n < 0) continue;
    gl.uniform4f(card.stamp.at.tint, textPixels[o] / 255, textPixels[o + 1] / 255, textPixels[o + 2] / 255, 1);
    stamp(Math.round((k % COLS) * CW * scale) - 1, Math.round((((k / COLS) | 0) + 0.5) * CH * scale - h / 2), w, h, n * w, 0);
  }
}

/** the kanji flicker and have a soft halo: drawn on a small sheet, then stamped onto their lanterns */
const kanjiSheet = document.createElement("canvas"), kanjiCtx = kanjiSheet.getContext("2d", { willReadFrequently: true });
function stampKanji(kanji, scale) {
  const s = Math.ceil(72 * scale); // room for the halo
  if (kanjiSheet.width !== s * kanji.length || kanjiSheet.height !== s) {
    kanjiSheet.width = s * kanji.length;
    kanjiSheet.height = s;
  } else kanjiCtx.clearRect(0, 0, kanjiSheet.width, s);
  const places = kanji.map(([x, y, ...look], n) => {
    const left = Math.floor(x * scale - s / 2), top = Math.floor(y * scale - s / 2);
    kanjiCtx.save();
    kanjiCtx.translate(n * s - left, -top);
    kanjiCtx.scale(scale, scale);
    drawKanji(kanjiCtx, [x, y, ...look]);
    kanjiCtx.restore();
    return [left, top];
  });
  sendSheet("kanji", kanjiSheet, true);
  gl.uniform1i(card.stamp.at.sheet, card.unit.kanji);
  gl.uniform4f(card.stamp.at.tint, 0, 0, 0, 0);
  places.forEach(([x, y], n) => stamp(x, y, s, s, n * s, 0));
}

/* ---- the frosted glass ---- */
const frosts = [...document.querySelectorAll(".glass")].map(card => {
  const frost = document.createElement("div"), c = document.createElement("canvas");
  frost.className = "frost";
  frost.append(c);
  card.prepend(frost);
  return { card, c, ctx: c.getContext("2d", { alpha: false }) };
});
const mist = document.createElement("canvas"), mistCtx = mist.getContext("2d");
let mistImage, mistRow, edgeDark; // the blurred picture, one row of it unblurred, the vignette's darkness per cell

function paintFrost({ glows, kanji }) {
  const visible = [];
  let top = H, bottom = 0, left = W, right = 0;
  for (const f of frosts) {
    const r = f.card.getBoundingClientRect();
    if (!r.height || r.bottom < 0 || r.top > H) continue;
    visible.push(f);
    top = Math.min(top, r.top);
    bottom = Math.max(bottom, r.bottom);
    left = Math.min(left, r.left);
    right = Math.max(right, r.right);
  }
  if (!visible.length) return;
  if (!mistImage || mist.width !== COLS || mist.height !== ROWS) {
    mist.width = COLS;
    mist.height = ROWS;
    mistImage = mistCtx.createImageData(COLS, ROWS);
    mistImage.data.fill(255);
    mistRow = new Float32Array((COLS + 2) * 3);
    edgeDark = new Float32Array(N); // as .vignette in style.css
    for (let k = 0; k < N; k++) {
      const x = (((k % COLS) + 0.5) * CW - W * 0.5) / (W * 0.75), y = ((((k / COLS) | 0) + 0.5) * CH - H * 0.46) / (H * 0.7);
      edgeDark[k] = 1 - 0.6 * clamp((Math.hypot(x, y) - 0.52) / 0.48, 0, 1);
    }
  }
  const j0 = clamp((top / CH - 1) | 0, 0, ROWS), j1 = clamp(Math.ceil(bottom / CH + 1), 0, ROWS), out = mistImage.data, row = mistRow;
  const i0 = clamp((left / CW - 2) | 0, 0, COLS), i1 = clamp(Math.ceil(right / CW + 2), 0, COLS);
  const shade = +shadeEl.style.opacity || 0, dark = [2 * shade, 7 * shade, 10 * shade];
  const near = [];
  for (const [x, y, w, h, a] of glows) near.push([x + w / 2, y + h / 2, w * 0.9, a, x, y, w, h]);
  const lit = new Map(); // the lit character in the middle of a lantern covers about two cells
  for (const [x, y] of kanji)
    for (const dx of [-0.5, 0.5]) {
      const k = cellAt(x + dx * CW, y);
      if (k >= 0) lit.set(k, PAL.kanji);
    }
  const names = new Map(); // the name's characters, by the cell they're in
  if (nameFade > 0.01) for (const nc of nameCells) if (nc.k >= 0) names.set(nc.k, nc);

  for (let j = j0; j < j1; j++) {
    for (let i = i0; i < i1; i++) {
      // a cell's average colour: its background, covered by as much ink as its character has
      const k = j * COLS + i, o = k * 4, ink = textPixels[o + 3] ? pondAtlas.ink[textPixels[o + 3]] : 0;
      let r = lerp(backPixels[o], textPixels[o], ink), g = lerp(backPixels[o + 1], textPixels[o + 1], ink), b = lerp(backPixels[o + 2], textPixels[o + 2], ink);
      if (cellUnderGlow[k]) {
        const px = (i + 0.5) * CW, py = (j + 0.5) * CH;
        for (const [cx, cy, rad, a, x, y, w, h] of near) {
          let q = px > x && px < x + w && py > y && py < y + h ? a : 0;
          q += a * 0.9 * clamp(1 - Math.hypot(px - cx, py - cy) / rad, 0, 1);
          if (q > 0) {
            q = Math.min(1, q);
            r = lerp(r, 255, q);
            g = lerp(g, 165, q);
            b = lerp(b, 75, q);
          }
        }
      }
      const kj = lit.size && lit.get(k);
      if (kj) {
        r = lerp(r, kj[0], 0.4);
        g = lerp(g, kj[1] * 0.9, 0.4);
        b = lerp(b, kj[2] * 0.75, 0.4);
      }
      const nc = names.size && names.get(k);
      if (nc) {
        const a = nc.a * nameFade * 0.3;
        r = lerp(r, nc.r, a);
        g = lerp(g, nc.gg, a);
        b = lerp(b, nc.b, a);
      }
      // what lies between the water and the cards (vignette, shade), then a touch more saturation
      const e = edgeDark[k] * (1 - shade);
      r = r * e + dark[0];
      g = g * e + dark[1];
      b = b * e + dark[2];
      const grey = (r * 0.213 + g * 0.715 + b * 0.072) * -0.15, q = (i + 1) * 3;
      row[q] = r * 1.15 + grey;
      row[q + 1] = g * 1.15 + grey;
      row[q + 2] = b * 1.15 + grey;
    }
    for (let c = 0; c < 3; c++) {
      row[i0 * 3 + c] = row[i0 * 3 + 3 + c];
      row[(i1 + 1) * 3 + c] = row[i1 * 3 + c];
    }
    // a small blur along the row; stretching the picture smooths the rest, about 7px in all
    for (let i = i0, o = (j * COLS + i0) * 4; i < i1; i++, o += 4)
      for (let c = 0; c < 3; c++) out[o + c] = row[i * 3 + c] * 0.22 + row[i * 3 + 3 + c] * 0.56 + row[i * 3 + 6 + c] * 0.22;
  }
  mistCtx.putImageData(mistImage, 0, 0, i0, j0, i1 - i0, j1 - j0);
  for (const f of visible) {
    if (f.c.width !== COLS || f.c.height !== ROWS || f.cw !== CW) {
      f.c.width = COLS;
      f.c.height = ROWS;
      f.cw = CW;
      f.c.style.width = COLS * CW + "px";
      f.c.style.height = ROWS * CH + "px";
    }
    f.ctx.drawImage(mist, 0, 0);
  }
}
