/* =============================================================================
   Lantern Pond: settings
   The things you're most likely to want to change live here. The page text
   (about, projects, contact…) is in index.html.
   ============================================================================= */

const CONFIG = {
  // the name drawn on the water; use "\n" to split it over two lines
  name: "Panagiotis\nTsogkas",
  tagline: "hardware  ·  software",
  // how the name is drawn: "ascii" (classic density ramp) or "soft" (shaded blocks)
  titleStyle: "ascii",
  // how many characters wide the name is drawn, on every screen (104 = how it looks on a 2560px-wide display)
  nameCols: 104,
  fishCount: 8,

  // the lanterns are a floating map: clicking one glides to its section
  lanterns: [
    { kanji: "私", label: "about",   target: "about" },
    { kanji: "作", label: "work",    target: "projects" },
    { kanji: "学", label: "courses", target: "coursework" },
    { kanji: "歴", label: "experience", target: "experience" },
    { kanji: "道", label: "tools",   target: "tools" },
    { kanji: "文", label: "contact", target: "contact" },
  ],

  // the pond's mood in each section (by section id):
  // rain = how hard it rains, warm = dusk lantern light, moon = cool moonlight
  moods: {
    top:            { rain: 1,    warm: 0,    moon: 0 },
    about:          { rain: 0.8,  warm: 0.1,  moon: 0 },
    projects:       { rain: 0.55, warm: 0.55, moon: 0 },
    coursework:     { rain: 0.9,  warm: 0.3,  moon: 0.2 },
    side:           { rain: 0.7,  warm: 0.35, moon: 0.1 },
    experience:     { rain: 0.5,  warm: 0.45, moon: 0.15 },
    tools:          { rain: 1.7,  warm: 0,    moon: 0 },
    contact:        { rain: 0.35, warm: 0.1,  moon: 0.8 },
    "project-gpgpu":    { rain: 0.5,  warm: 0.45, moon: 0.1 },
    "project-cv32e40p": { rain: 0.7,  warm: 0.3,  moon: 0.2 },
    "project-nbody":    { rain: 0.4,  warm: 0.1,  moon: 0.6 },
    "project-airgap":   { rain: 1.3,  warm: 0,    moon: 0.4 },
    "project-fpga-hls": { rain: 0.8,  warm: 0.4,  moon: 0 },
    "project-agentsync":  { rain: 0.7,  warm: 0.2,  moon: 0.4 },
    "project-enchanting": { rain: 0.5,  warm: 0.5,  moon: 0.2 },
    "project-textures":   { rain: 0.8,  warm: 0.35, moon: 0.1 },
    "course-ece216":    { rain: 0.9,  warm: 0.3,  moon: 0.2 },
    "course-ece333":    { rain: 0.9,  warm: 0.3,  moon: 0.2 },
    "course-ece219":    { rain: 0.9,  warm: 0.3,  moon: 0.2 },
    "course-ece433":    { rain: 0.6,  warm: 0.2,  moon: 0.5 },
    "course-ece318":    { rain: 1.1,  warm: 0.2,  moon: 0.2 },
    "course-ece321":    { rain: 1.1,  warm: 0.2,  moon: 0.2 },
  },

  // sound
  volume: 0.28,        // master volume (0–1)
  rainVolume: 0.1,     // rain, relative to the other sounds
  thunderVolume: 0.18, // thunder (at its loudest about 3× the rain)
  bellVolume: 0.7,     // the lantern bell

  // the pond's colours. "night" is the usual pond; "day" is the light one (the ☼ day button).
  // water = base + slow variation (dn) + light on the water (light, shifted by the section's warm / moon mood)
  palettes: {
    night: {
      bg: [4, 12, 17], base: [5, 16, 24], dn: [6, 12, 14], light: [45, 120, 130],
      warmLight: [70, -20, -50], moonLight: [30, 30, 70], warmTint: [6, 2, 0], moonTint: [0, 0, 10],
      glow: [120, 72, 30], ripple: [120, 150, 160], koiRipple: [90, 110, 120], shadow: 0.55,
      flash: [110, 125, 140], koiFade: [10, 28, 36], name: [212, 218, 206], rain: [40, 58, 66],
      lantern: [232, 186, 128], reflection: [230, 150, 70], label: [250, 226, 190], kanji: [255, 232, 196],
    },
    day: {
      bg: [234, 227, 212], base: [228, 221, 206], dn: [-10, -9, -6], light: [-118, -70, -46],
      warmLight: [-6, -22, -44], moonLight: [-18, -8, 12], warmTint: [0, -3, -8], moonTint: [-4, -2, 2],
      glow: [12, -18, -70], ripple: [-125, -88, -66], koiRipple: [-90, -66, -52], shadow: 0.2,
      flash: [-24, -20, -14], koiFade: [228, 221, 206], name: [42, 38, 32], rain: [-80, -58, -44],
      lantern: [168, 98, 40], reflection: [196, 120, 50], label: [92, 62, 34], kanji: [110, 52, 18],
    },
  },
};
let PAL = CONFIG.palettes.night; // the palette in use
let koiFillOn = true; // colour the cells behind the koi bodies (the ▦ fill button)
