/* =============================================================================
   Fast painting.
   1. The water on the graphics card: every cell's character and colours go into two
      tiny textures (one pixel per cell), and one draw call turns them into the whole
      picture. Nothing is drawn letter by letter, so it costs the same standing still
      or scrolling. Without WebGL 2, render.js paints the cells on a 2D canvas instead.
   2. The frosted glass: blurring the real picture behind every card, on every frame, is
      slow. But the pond is a grid of known colours, so its blurred version can be worked
      out directly, one pixel per cell, and stretched behind each card.
   ============================================================================= */

/* ---- the glyph atlas: every character in use, drawn once, white on black ---- */
const ATLAS_COLS = 32, ATLAS_ROWS = 8;
const atlas = document.createElement("canvas");
const atlasCtx = atlas.getContext("2d", { alpha: false, willReadFrequently: true });
const glyphSlot = new Uint8Array(65536);  // character code -> its slot (0 = not drawn yet)
const glyphInk = new Float32Array(256);   // how much of its cell each slot covers, 0..1
const glyphWide = new Uint8Array(256);    // 1 = wider than a cell (a flower): drawn as text on top
let glyphCount = 1, slotW = 0, slotH = 0, slotMiddle = 0, atlasChanged = false, atlasStale = true; // slot 0 stays empty: a blank cell

function resetAtlas(cellW, cellH, scale) {
  slotW = Math.ceil(cellW) + 2; // a pixel spare on each side, so neighbours don't touch
  slotH = Math.ceil(cellH);
  slotMiddle = cellH / 2;
  atlas.width = ATLAS_COLS * slotW;
  atlas.height = ATLAS_ROWS * slotH;
  atlasCtx.font = `${FS * scale}px ${FONT}`;
  atlasCtx.textBaseline = "middle";
  atlasCtx.fillStyle = "#fff";
  glyphSlot.fill(0);
  glyphCount = 1;
  atlasStale = false;
  atlasChanged = true;
}

function addGlyph(code) {
  if (glyphCount >= ATLAS_COLS * ATLAS_ROWS) return 0;
  const n = glyphCount++, x = (n % ATLAS_COLS) * slotW, y = ((n / ATLAS_COLS) | 0) * slotH, ch = String.fromCharCode(code);
  glyphWide[n] = atlasCtx.measureText(ch).width > slotW - 1 ? 1 : 0;
  atlasCtx.save();
  atlasCtx.beginPath();
  atlasCtx.rect(x, y, slotW, slotH);
  atlasCtx.clip();
  atlasCtx.fillText(ch, x + 1, y + slotMiddle);
  atlasCtx.restore();
  const d = atlasCtx.getImageData(x, y, slotW, slotH).data;
  let ink = 0;
  for (let k = 0; k < d.length; k += 4) ink += d[k];
  glyphInk[n] = ink / 255 / ((slotW - 2) * slotH);
  glyphSlot[code] = n;
  atlasChanged = true;
  return n;
}

/* ---- the water, on the graphics card ---- */
const waterCanvas = document.createElement("canvas");
let gl = null, glInfo = null;

const WATER_VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`;
const WATER_FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D text, back, atlas; // per cell: colour + character, background; the characters
uniform ivec2 grid, slot;            // columns and rows, size of an atlas slot
uniform vec2 size;                   // cell size in screen pixels, not always whole
uniform int height;
out vec4 colour;
ivec2 corner(ivec2 c) { return ivec2(floor(vec2(c) * size + .5)); } // top left pixel of a cell
void main() {
  ivec2 p = ivec2(gl_FragCoord.x, height - 1 - int(gl_FragCoord.y));
  ivec2 cell = ivec2(vec2(p) / size);
  cell -= ivec2(lessThan(p, corner(cell)));
  cell += ivec2(greaterThanEqual(p, corner(cell + 1)));
  cell = min(cell, grid - 1);
  vec4 t = texelFetch(text, cell, 0);
  int g = int(t.a * 255. + .5);
  float ink = g == 0 ? 0. : texelFetch(atlas, ivec2(g % ${ATLAS_COLS}, g / ${ATLAS_COLS}) * slot + p - corner(cell) + ivec2(1, 0), 0).r;
  colour = vec4(mix(texelFetch(back, cell, 0).rgb, t.rgb, ink), 1.);
}`;

function startWater() {
  // "major performance caveat" = no real graphics card behind it: the 2D canvas is faster then
  const g = waterCanvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: true });
  if (!g) return;
  const program = g.createProgram();
  for (const [type, source] of [[g.VERTEX_SHADER, WATER_VERTEX], [g.FRAGMENT_SHADER, WATER_FRAGMENT]]) {
    const shader = g.createShader(type);
    g.shaderSource(shader, source);
    g.compileShader(shader);
    g.attachShader(program, shader);
  }
  g.linkProgram(program);
  if (!g.getProgramParameter(program, g.LINK_STATUS)) return;
  g.useProgram(program);
  const at = name => g.getUniformLocation(program, name);
  glInfo = { at: { grid: at("grid"), slot: at("slot"), size: at("size"), height: at("height") }, cells: 0 };
  ["text", "back", "atlas"].forEach((name, unit) => {
    g.activeTexture(g.TEXTURE0 + unit);
    g.bindTexture(g.TEXTURE_2D, g.createTexture());
    for (const p of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, p, g.NEAREST);
    for (const p of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, p, g.CLAMP_TO_EDGE);
    g.uniform1i(at(name), unit);
  });
  canvas.before(waterCanvas); // under the 2D canvas, which keeps the lanterns, the name and the pointer
  waterCanvas.addEventListener("webglcontextlost", () => {
    gl = null; // the driver took it away: carry on with the 2D canvas
    waterCanvas.remove();
  });
  gl = g;
}
startWater();

let textPixels, backPixels; // what goes to the card: 4 bytes per cell
let wideCells = [];         // cells whose character is wider than a cell

/** collects every cell's slot and colours, for the card and for the glass */
function gatherCells(scale) {
  if (!textPixels || textPixels.length !== N * 4) {
    textPixels = new Uint8Array(N * 4);
    backPixels = new Uint8Array(N * 4);
  }
  if (atlasStale) resetAtlas(CW * scale, CH * scale, scale);
  wideCells = [];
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
    textPixels[o + 3] = glyphSlot[code] || addGlyph(code);
  }
}

function paintWater(scale) {
  const g = gl, at = glInfo.at;
  if (waterCanvas.width !== canvas.width || waterCanvas.height !== canvas.height) {
    waterCanvas.width = canvas.width;
    waterCanvas.height = canvas.height;
    g.viewport(0, 0, canvas.width, canvas.height);
  }
  // characters under a lantern's glow, and wide ones, are drawn on the 2D canvas above
  for (let k = 0, o = 3; k < N; k++, o += 4) {
    if (!textPixels[o]) continue;
    if (cellUnderGlow[k]) textPixels[o] = 0;
    else if (glyphWide[textPixels[o]]) {
      wideCells.push(k);
      textPixels[o] = 0;
    }
  }
  g.pixelStorei(g.UNPACK_ALIGNMENT, 4);
  const resized = glInfo.cells !== COLS * 65536 + ROWS;
  glInfo.cells = COLS * 65536 + ROWS;
  [textPixels, backPixels].forEach((pixels, unit) => {
    g.activeTexture(g.TEXTURE0 + unit);
    if (resized) g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, COLS, ROWS, 0, g.RGBA, g.UNSIGNED_BYTE, pixels);
    else g.texSubImage2D(g.TEXTURE_2D, 0, 0, 0, COLS, ROWS, g.RGBA, g.UNSIGNED_BYTE, pixels);
  });
  if (atlasChanged) {
    g.activeTexture(g.TEXTURE2);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, atlas);
    atlasChanged = false;
  }
  g.uniform2i(at.grid, COLS, ROWS);
  g.uniform2i(at.slot, slotW, slotH);
  g.uniform2f(at.size, CW * scale, CH * scale);
  g.uniform1i(at.height, canvas.height);
  g.drawArrays(g.TRIANGLES, 0, 3);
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
      const k = j * COLS + i, o = k * 4, ink = glyphInk[textPixels[o + 3]] * (textPixels[o + 3] ? 1 : 0);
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
