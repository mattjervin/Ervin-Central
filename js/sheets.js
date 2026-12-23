// Print Station's printable sheets, drawn in code: each one is a letter page (8.5 × 11 in) as an SVG
// string, 100 units to the inch, mostly black on white, with color where it helps. No AI, no network — they work the moment the page
// opens. Pure functions (no DOM), so tests/sheets.test.mjs can check them.
//
// To add a sheet: write make(opts, rnd) and add it to SHEETS. `options` become choice pills,
// `fields(opts)` the typing boxes, `ready(opts)` says what's missing before it can print, `how` the steps
// shown on screen, `wide` a page designed sideways. An option with `on(opts)` only shows when that's true.
// `picture` is a part the AI makes from a kid's own words (print.js asks): a drawing for its `slot` (printing.js
// places it; `words` is what gets lettered into the art, `full` a picture that is the whole page), or with
// `style` an answer in words (cleanAnswer() checks it) that make() gets as `answer`. `fresh: true` means every "New one" is different (it draws from `rnd`, seeded,
// so what's on screen is exactly what prints).

import { esc } from './util.js';

export const W = 850;
export const H = 1100;
const M = 25; // a quarter inch: about as close to the edge as home printers go

// Colors are picked to print well on white. "Just black" turns them all off (black toner only).
const HUES = { red: '#e0262e', orange: '#f07c00', yellow: '#f2b200', green: '#12994a', teal: '#0097a7', blue: '#1467d3', purple: '#7a3fc4', pink: '#e0348b' };
const RAINBOW = Object.keys(HUES);
let vivid = true; // set by drawSheet() for the page being drawn
const hue = (name) => (vivid ? HUES[name] : '#000');
const hueAt = (i) => hue(RAINBOW[((i % RAINBOW.length) + RAINBOW.length) % RAINBOW.length]);
const tint = (color, svg) => (vivid ? `<g stroke="${color}">${svg}</g>` : svg);

/** One set of names for how hard or how detailed something is, everywhere on Print Station. */
export const LEVELS = [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard'], ['expert', 'Expert']];
const levelOption = (def = 'medium', more) => ({ key: 'level', label: 'Level', def, choices: LEVELS, ...more });

const FONT = "'Chalkboard SE','Comic Sans MS','Marker Felt','Trebuchet MS',Arial,sans-serif";

/** A small seeded random (mulberry32): the same seed always draws the same page. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- Drawing helpers ---------------------------------------------------------------------------

const n = (v) => Math.round(v * 10) / 10;
const line = (x1, y1, x2, y2, w = 3, extra = '') => `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" stroke-width="${w}" ${extra}/>`;
const rect = (x, y, w, h, r = 0, sw = 4) => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${r}" stroke-width="${sw}"/>`;
const circle = (x, y, r, sw = 3, fill = 'none') => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" stroke-width="${sw}" fill="${fill}"/>`;
const path = (d, sw = 3) => `<path d="${d}" stroke-width="${sw}"/>`;
const text = (x, y, s, size = 28, { anchor = 'middle', weight = 700, extra = '', fill = '#000' } = {}) =>
  `<text x="${n(x)}" y="${n(y)}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${fill}" stroke="none" ${extra}>${esc(s)}</text>`;

/** Wrap a page's body as a full SVG document. */
const page = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}"><rect width="${W}" height="${H}" fill="#fff"/><g fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;

/** Where a described picture goes. The page only keeps the spot: the view lays the picture over it on screen and
 *  printing.js paints it in for paper, because Safari can drop a picture inside an SVG picture. */
const photo = ({ x, y, w, h }, made) => (made ? '' : `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="14" stroke-width="2.5" stroke-dasharray="10 9"/>`
  + text(x + w / 2, y + h / 2, 'Your picture', n(Math.min(26, w / 9)), { weight: 400 }) + text(x + w / 2, y + h / 2 + Math.min(32, w / 7), 'goes here', n(Math.min(26, w / 9)), { weight: 400 }));

/** The title across the top. Returns [svg, y where the page starts]. */
function heading(title, color = 'blue') {
  return [text(M, 64, title, Math.min(42, Math.floor((42 * (W - 2 * M)) / textW(title, 42))), { anchor: 'start', fill: hue(color) }), 92];
}

// ---- Comic -------------------------------------------------------------------------------------

const COMIC = {
  // rows of relative panel widths
  four: [[1, 1], [1, 1]],
  six: [[1, 1], [1, 1], [1, 1]],
  mixed: [[1.7, 1], [1], [1, 1.7]],
  strip: [[1], [1], [1]],
};

const FULL_PIC = { x: M, y: M, w: W - 2 * M, h: H - 2 * M };
function comic({ art = 'mine', layout = 'six', bubbles = 'yes', picture }, rnd) {
  if (art === 'ai') return page(photo(FULL_PIC, picture));
  const gap = 18;
  const rows = COMIC[layout] || COMIC.six;
  let out = text(M, 54, 'Title', 22, { anchor: 'start', weight: 400 }) + line(M + 62, 58, W - M, 58, 3);
  const top = 80, h = (H - M - top - gap * (rows.length - 1)) / rows.length;
  rows.forEach((row, r) => {
    const sum = row.reduce((a, b) => a + b, 0);
    let x = M;
    const y = top + r * (h + gap);
    row.forEach((part, c) => {
      const w = ((W - 2 * M - gap * (row.length - 1)) * part) / sum;
      out += tint(hueAt(r * 3 + c * 2 + 4), rect(x, y, w, h, 6, 6));
      if (bubbles === 'yes') out += bubble(x, y, w, h, (r + c) % 3, rnd);
      x += w + gap;
    });
  });
  return page(out);
}

/** A speech, thought or caption box in the top of a panel. */
function bubble(x, y, w, h, kind, rnd) {
  const bw = Math.min(w * 0.62, 300), bh = Math.min(h * 0.26, 78);
  const left = rnd() < 0.5;
  const bx = left ? x + 16 : x + w - bw - 16, by = y + 16;
  if (kind === 2) return rect(bx, by, bw, bh * 0.62, 0, 3);
  const tx = left ? bx + bw * 0.3 : bx + bw * 0.7, dir = left ? 1 : -1;
  if (kind === 1) return `<ellipse cx="${n(bx + bw / 2)}" cy="${n(by + bh / 2)}" rx="${n(bw / 2)}" ry="${n(bh / 2)}" stroke-width="3" stroke-dasharray="14 9"/>`
    + circle(tx + dir * 6, by + bh + 14, 8) + circle(tx + dir * 18, by + bh + 34, 5);
  const r = 24, b = by + bh, a = Math.min(tx, tx + dir * 28), z = Math.max(tx, tx + dir * 28);
  return path(`M${n(bx + r)} ${n(by)}H${n(bx + bw - r)}Q${n(bx + bw)} ${n(by)} ${n(bx + bw)} ${n(by + r)}V${n(b - r)}Q${n(bx + bw)} ${n(b)} ${n(bx + bw - r)} ${n(b)}H${n(z)}L${n(tx + dir * 40)} ${n(b + 34)}L${n(a)} ${n(b)}H${n(bx + r)}Q${n(bx)} ${n(b)} ${n(bx)} ${n(b - r)}V${n(by + r)}Q${n(bx)} ${n(by)} ${n(bx + r)} ${n(by)}Z`);
}

// ---- Games -------------------------------------------------------------------------------------

/** Easy is the usual game; harder levels have more squares, and Expert is nine little boards inside a big one. */
const TIC = { easy: [3, 'Get 3 in a row to win.'], medium: [4, 'Get 4 in a row to win.'], hard: [6, 'Get 4 in a row to win. Watch every direction!'], expert: [9, 'Win 3 little boards in a row. The square you pick says which board your friend plays in next.'] };
function ticTacToe({ size = 'six', level = 'easy' }) {
  const [k, rule] = TIC[level] || TIC.easy, big = level === 'expert';
  const [cols, rows] = big ? [1, 2] : { six: [2, 3], twelve: [3, 4] }[size] || [2, 3];
  const [head] = heading('Tic-Tac-Toe', 'purple'), top = 112;
  let out = head + text(W - M, 64, 'X wins ____   O wins ____', 22, { anchor: 'end', weight: 400 }) + text(M, 98, rule, 18, { anchor: 'start', weight: 400 });
  const cw = (W - 2 * M) / cols, ch = (H - M - top) / rows, s = Math.min(cw, ch) * (big ? 0.94 : 0.82), step = s / k;
  const grid = (x, y, w, lines, sw) => Array.from({ length: lines - 1 }, (_, i) => line(x + ((i + 1) * w) / lines, y, x + ((i + 1) * w) / lines, y + w, sw) + line(x, y + ((i + 1) * w) / lines, x + w, y + ((i + 1) * w) / lines, sw)).join('');
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = M + c * cw + (cw - s) / 2, y = top + r * ch + (ch - s) / 2;
    if (big) {
      out += grid(x, y, s, 3, 8);
      for (let b = 0; b < 9; b++) out += tint(hueAt(b), grid(x + (b % 3) * 3 * step + 14, y + Math.floor(b / 3) * 3 * step + 14, 3 * step - 28, 3, 3.5));
    } else out += tint(hueAt(r * cols + c), grid(x, y, s, k, k > 3 || size === 'twelve' ? 4.5 : 7));
  }
  return page(out);
}

function dotsAndBoxes({ level = 'medium' }) {
  const step = { easy: 92, medium: 66, hard: 46, expert: 34 }[level] || 66;
  const [head, top] = heading('Dots & Boxes', 'pink');
  const cols = Math.floor((W - 2 * M) / step), rows = Math.floor((H - top - 130) / step);
  const x0 = (W - cols * step) / 2, y0 = top + 18;
  let out = head;
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) out += circle(x0 + c * step, y0 + r * step, step < 40 ? 4 : 5.5, 0, hueAt(r + c));
  out += text(W / 2, H - 78, 'Take turns drawing one line. Finish a box, put your letter in it and go again!', 19, { weight: 400 })
    + text(W / 2, H - 42, 'Player 1 ______________   boxes ____        Player 2 ______________   boxes ____', 19, { weight: 400 });
  return page(out);
}

// ---- Mazes -------------------------------------------------------------------------------------
// Every shape is a list of cells: { next: [[neighbor, wall]], edge: { side: wall } }, where a wall is a
// piece of SVG. carve() opens walls between cells; what's left gets drawn. A new shape only needs cells.

const LEVEL = { easy: 0, medium: 1, hard: 2, expert: 3 };

/** Depth-first carving: every cell reachable, exactly one way between any two. Returns the open pairs. */
function carve(cells, start, rnd) {
  const open = new Set(), seen = new Set([start]), stack = [start];
  while (stack.length) {
    const at = stack[stack.length - 1];
    const next = cells[at].next.filter(([to]) => !seen.has(to));
    if (!next.length) { stack.pop(); continue; }
    const [to] = next[Math.floor(rnd() * next.length)];
    open.add(`${Math.min(at, to)}-${Math.max(at, to)}`);
    seen.add(to);
    stack.push(to);
  }
  return open;
}

/** Is this spot inside the shape? u and v run from -1 to 1 across the box. */
const starPoints = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 0.52 : 1.08, a = (i * Math.PI) / 5; return [r * Math.sin(a), 0.1 - r * Math.cos(a)]; });
const INSIDE = {
  square: () => true,
  diamond: (u, v) => Math.abs(u) + Math.abs(v) <= 1.03,
  heart: (u, v) => { const x = 1.15 * u, y = 0.12 - 1.12 * v, k = x * x + y * y - 1; return k * k * k - x * x * y * y * y <= 0; },
  star: (u, v) => starPoints.reduce((hit, [x1, y1], i) => { const [x2, y2] = starPoints[(i + 9) % 10]; return (y1 > v) !== (y2 > v) && u < ((x2 - x1) * (v - y1)) / (y2 - y1) + x1 ? !hit : hit; }, false),
};

/** Square cells, kept only where the shape is. */
function gridMaze(shape, cols, rows, s, x0, y0, sw) {
  const on = (c, r) => c >= 0 && r >= 0 && c < cols && r < rows && INSIDE[shape](((c + 0.5) / cols) * 2 - 1, ((r + 0.5) / rows) * 2 - 1);
  // Keep the biggest connected piece, so a stray corner of a star can't be cut off from the rest.
  const id = new Map();
  let best = [];
  const seen = new Set();
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (!on(c, r) || seen.has(`${c},${r}`)) continue;
    const piece = [[c, r]];
    seen.add(`${c},${r}`);
    for (const [x, y] of piece) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = `${x + dx},${y + dy}`;
      if (on(x + dx, y + dy) && !seen.has(k)) { seen.add(k); piece.push([x + dx, y + dy]); }
    }
    if (piece.length > best.length) best = piece;
  }
  best.sort((a, b) => a[1] - b[1] || a[0] - b[0]).forEach(([c, r], i) => id.set(`${c},${r}`, i));
  const cells = best.map(([c, r]) => {
    const x = x0 + c * s, y = y0 + r * s;
    const cell = { next: [], edge: {} };
    for (const [side, dx, dy, wall] of [['top', 0, -1, line(x, y, x + s, y, sw)], ['bottom', 0, 1, line(x, y + s, x + s, y + s, sw)], ['left', -1, 0, line(x, y, x, y + s, sw)], ['right', 1, 0, line(x + s, y, x + s, y + s, sw)]]) {
      const to = id.get(`${c + dx},${r + dy}`);
      if (to === undefined) cell.edge[side] = wall; else cell.next.push([to, wall]);
    }
    return cell;
  });
  const mid = ([c, r], down) => [x0 + (c + 0.5) * s, y0 + (r + down) * s];
  const last = best.length - 1;
  return { cells, start: [0, 'top', ...mid(best[0], 0)], finish: [last, 'bottom', ...mid(best[last], 1)] };
}

/** Rings around a middle circle; rings split in two as they get longer. The finish is the middle. */
function circleMaze(rings, cx, cy, R, sw) {
  const w = R / (rings + 1), count = [1], first = [0];
  for (let r = 1; r <= rings; r++) {
    const prev = count[r - 1], ratio = Math.max(1, Math.round((2 * Math.PI * r * w) / prev / w / (r === 1 ? 1 : 1.35)));
    count.push(prev * ratio);
    first.push(first[r - 1] + prev);
  }
  const at = (rad, a) => [n(cx + rad * Math.sin(a)), n(cy - rad * Math.cos(a))];
  const arc = (rad, a, b) => path(`M${at(rad, a).join(' ')}A${n(rad)} ${n(rad)} 0 0 1 ${at(rad, b).join(' ')}`, sw);
  const cells = Array.from({ length: first[rings] + count[rings] }, () => ({ next: [], edge: {} }));
  const join = (a, b, wall) => { cells[a].next.push([b, wall]); cells[b].next.push([a, wall]); };
  for (let r = 1; r <= rings; r++) for (let c = 0; c < count[r]; c++) {
    const me = first[r] + c, step = (2 * Math.PI) / count[r], a = c * step, b = a + step;
    join(me, first[r - 1] + Math.floor(c / (count[r] / count[r - 1])), arc(r * w, a, b));
    join(me, first[r] + ((c + 1) % count[r]), line(...at(r * w, b), ...at((r + 1) * w, b), sw));
    if (r === rings) cells[me].edge.out = arc(R, a, b);
  }
  return { cells, start: [first[rings], 'out', ...at(R, Math.PI / count[rings])], finish: [0, null, cx, cy], middle: w };
}

/** Honeycomb: six-sided cells in a big six-sided shape. */
function honeycombMaze(R, cx, cy, sw) {
  const a = Math.min(800 / (3 * R + 2), 870 / ((2 * R + 1) * Math.sqrt(3)));
  const spots = [];
  for (let q = -R; q <= R; q++) for (let r = Math.max(-R, -q - R); r <= Math.min(R, -q + R); r++) spots.push([q, r]);
  const id = new Map(spots.map(([q, r], i) => [`${q},${r}`, i]));
  const xy = (q, r) => [cx + a * 1.5 * q, cy + a * Math.sqrt(3) * (r + q / 2)];
  const DIR = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]]; // the neighbor across side k
  const cells = spots.map(([q, r]) => {
    const [x, y] = xy(q, r), cell = { next: [], edge: {} };
    DIR.forEach(([dq, dr], k) => {
      const p = (j) => [x + a * Math.cos((j * Math.PI) / 3), y + a * Math.sin((j * Math.PI) / 3)];
      const wall = line(...p(k), ...p(k + 1), sw), to = id.get(`${q + dq},${r + dr}`);
      if (to === undefined) cell.edge[k] = wall; else cell.next.push([to, wall]);
    });
    return cell;
  });
  const half = (a * Math.sqrt(3)) / 2, [tx, ty] = xy(0, -R), [bx, by] = xy(0, R);
  return { cells, start: [id.get(`0,${-R}`), 4, tx, ty - half], finish: [id.get(`0,${R}`), 1, bx, by + half] };
}

/** The maze itself, before drawing: tests solve these. */
export function buildMaze(shape, level, rnd) {
  const L = LEVEL[level] ?? 1, cx = W / 2, cy = 590;
  let m;
  if (shape === 'circle') m = circleMaze([5, 9, 13, 18][L], cx, cy, 395, [6, 5, 4, 3][L]);
  else if (shape === 'honeycomb') m = honeycombMaze([4, 7, 11, 15][L], cx, cy, [6, 5, 4, 3][L]);
  else if (INSIDE[shape] && shape !== 'square') {
    const cols = [15, 23, 33, 45][L], s = 800 / cols;
    m = gridMaze(shape, cols, cols, s, cx - 400, cy - 400, [6, 5, 4, 3][L]);
  } else {
    const cols = [9, 15, 25, 36][L], s = (W - 2 * M) / cols;
    m = gridMaze('square', cols, Math.floor(895 / s), s, M, 138, [6, 6, 4, 3][L]);
  }
  return { ...m, open: carve(m.cells, m.start[0], rnd) };
}

function maze({ shape = 'square', level = 'medium' }, rnd) {
  const { cells, open, start, finish, middle } = buildMaze(shape, level, rnd);
  const color = RAINBOW[Math.floor(rnd() * RAINBOW.length)];
  let out = '';
  cells.forEach((cell, i) => {
    for (const [to, wall] of cell.next) if (i < to && !open.has(`${i}-${to}`)) out += wall;
    for (const [side, wall] of Object.entries(cell.edge)) if (!(i === start[0] && side === String(start[1])) && !(i === finish[0] && side === String(finish[1]))) out += wall;
  });
  out = heading('Maze', color)[0] + tint(hue(color === 'yellow' ? 'orange' : color), out);
  out += text(Math.max(start[2], M + 36), start[3] - 12, 'START', 20, { fill: hue('green') });
  out += middle ? tint(hue('red'), star(finish[2], finish[3], middle * 0.55)) : text(Math.min(finish[2], W - M - 40), finish[3] + 26, 'FINISH', 20, { fill: hue('red') });
  return page(out);
}

// ---- Word search -------------------------------------------------------------------------------

// Each search picks a fresh handful from its theme, so the same theme is a new puzzle every time.
const WORDS = {
  animals: 'HORSE PANDA KITTEN PUPPY TURTLE RABBIT PENGUIN GIRAFFE OTTER ZEBRA MONKEY ELEPHANT KOALA HAMSTER TIGER RACCOON SLOTH HEDGEHOG FLAMINGO KANGAROO LLAMA SQUIRREL FOX OWL',
  ocean: 'DOLPHIN WHALE SHARK OCTOPUS SEAHORSE STARFISH CORAL LOBSTER JELLYFISH CRAB SEAL SQUID CLAM PEARL WAVES REEF STINGRAY SEAWEED ANCHOR SHELL NARWHAL SUBMARINE',
  dinos: 'FOSSIL RAPTOR STEGOSAUR TRICERATOPS CLAWS JURASSIC EGG VOLCANO SPIKES HORNS TAIL BONES ROAR SWAMP PLATES NEST GIANT SCALES FERNS TEETH TRACKS EXTINCT',
  bugs: 'BUTTERFLY LADYBUG BEETLE CRICKET ANT BUMBLEBEE DRAGONFLY MOTH SPIDER FIREFLY WASP CATERPILLAR SNAIL WORM COCOON ANTENNA WINGS HIVE MANTIS GRASSHOPPER',
  space: 'ROCKET PLANET COMET SATURN ASTRONAUT GALAXY MOON STARS ORBIT ALIEN METEOR JUPITER MARS VENUS TELESCOPE CRATER ECLIPSE SUN NEPTUNE GRAVITY SATELLITE EARTH',
  magic: 'UNICORN DRAGON FAIRY CASTLE WIZARD WAND POTION MERMAID KNIGHT CROWN SPARKLE RAINBOW PRINCESS GNOME PEGASUS TREASURE QUEST PHOENIX ENCHANTED GOBLIN TOWER SPELL',
  sweets: 'COOKIE CUPCAKE SPRINKLES BROWNIE DONUT CANDY SUNDAE FUDGE LOLLIPOP PIE CARAMEL CHOCOLATE GUMDROP FROSTING MARSHMALLOW MILKSHAKE TAFFY WAFFLE VANILLA JELLYBEAN PUDDING TRUFFLE',
  food: 'PIZZA TACO PANCAKE SPAGHETTI BURRITO POPCORN CHEESE NOODLES PICKLE SANDWICH BAGEL CARROT BANANA MANGO PEACH STRAWBERRY PRETZEL SOUP AVOCADO BROCCOLI WATERMELON MUFFIN',
  sports: 'SOCCER TENNIS SOFTBALL SWIMMING HOCKEY GOAL TEAM COACH BASKETBALL DANCE GYMNASTICS KICK RUNNING VOLLEYBALL SKATING GOLF TROPHY WHISTLE BIKING KARATE MEDAL BOWLING',
  school: 'PENCIL ERASER BACKPACK RECESS LIBRARY SCIENCE MATH READING CRAYON GLUE TEACHER MUSIC SPELLING DESK NOTEBOOK LUNCHBOX SCISSORS HISTORY RULER BUS PLAYGROUND MARKERS',
  music: 'PIANO GUITAR DRUMS VIOLIN FLUTE TRUMPET SINGER MELODY RHYTHM CHORUS CELLO UKULELE CONCERT NOTES BANJO STAGE HARP TEMPO CLARINET BAND SONG TROMBONE',
  weather: 'SUNSHINE THUNDER LIGHTNING RAINBOW CLOUDS TORNADO SNOWFLAKE BREEZE PUDDLE HAIL FOG STORM ICICLE UMBRELLA DRIZZLE FROST WINDY HUMID FORECAST BLIZZARD SLEET SUNSET',
  summer: 'BEACH POOL POPSICLE SUNSCREEN CAMPING SANDCASTLE LEMONADE FIREWORKS SPRINKLER VACATION SANDALS PICNIC FIREFLIES HAMMOCK SURFING BUBBLES FISHING BARBECUE CANOE TENT',
  halloween: 'PUMPKIN GHOST COSTUME CANDY WITCH BAT SPIDER MUMMY SKELETON VAMPIRE CAULDRON MASK OCTOBER BROOM MONSTER WEREWOLF COBWEB LANTERN SPOOKY MOONLIGHT OWL TREAT',
  winter: 'SNOWMAN MITTENS SLED COCOA ICICLE SCARF PENGUIN SKATES BLIZZARD IGLOO SNOWFLAKE BOOTS FIREPLACE JACKET FROZEN SHOVEL SNOWBALL SKIING BLANKET CHILLY POLAR SWEATER',
  christmas: 'SANTA REINDEER PRESENT STOCKING ORNAMENT ELF CAROLS TREE GINGERBREAD SLEIGH MISTLETOE WREATH TINSEL ANGEL CHIMNEY BELLS EGGNOG RIBBON HOLLY RUDOLPH COOKIES STAR',
};
const THEMES = [['surprise', '🎁 Surprise'], ['ask', '✨ Ask for anything'], ['animals', 'Animals'], ['ocean', 'Ocean'], ['dinos', 'Dinosaurs'], ['bugs', 'Bugs'], ['space', 'Space'], ['magic', 'Magic'], ['sweets', 'Sweets'], ['food', 'Food'],
  ['sports', 'Sports'], ['school', 'School'], ['music', 'Music'], ['weather', 'Weather'], ['summer', 'Summer'], ['halloween', 'Halloween'], ['winter', 'Winter'], ['christmas', 'Christmas'], ['mine', '✏️ My words']];
// Harder = a bigger grid with more letters to look through (and a few more words).
const WORD_LEVELS = { easy: { size: 10, words: 8 }, medium: { size: 14, words: 10 }, hard: { size: 18, words: 12 }, expert: { size: 22, words: 15 } };

/** `count` words picked at random from a theme (or a list), all short enough for the grid. */
export function pickWords(theme, count, max, rnd) {
  const pool = (Array.isArray(theme) ? theme : WORDS[theme].split(' ')).filter((w) => w.length <= max);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  return pool.slice(0, count);
}

const DIRS = { straight: [[1, 0], [0, 1]], all: [[1, 0], [0, 1], [1, 1], [1, -1], [-1, 0], [0, -1], [-1, -1], [-1, 1]] };

/** What was typed → up to 15 words, letters only, 3–12 long. */
export function cleanWords(s) {
  const list = String(s || '').toUpperCase().split(/[\s,;]+/).map((w) => w.replace(/[^A-Z]/g, '')).filter((w) => w.length >= 3 && w.length <= 12);
  return [...new Set(list)].slice(0, 15);
}

/** Hide the words in a grid that grows until they all fit. Fillers have no vowels, so no surprise words. */
export function buildWordSearch(words, rnd, dirs = DIRS.straight, min = 10) {
  const order = [...words].sort((a, b) => b.length - a.length);
  for (let size = Math.max(min, ...words.map((w) => w.length)); ; size++) {
    const g = Array.from({ length: size }, () => Array(size).fill(''));
    const spots = {};
    const ok = order.every((w) => {
      for (let t = 0; t < 250; t++) {
        const [dx, dy] = dirs[Math.floor(rnd() * dirs.length)];
        const x = Math.floor(rnd() * size), y = Math.floor(rnd() * size);
        const ex = x + dx * (w.length - 1), ey = y + dy * (w.length - 1);
        if (ex < 0 || ey < 0 || ex >= size || ey >= size) continue;
        if (![...w].every((l, i) => !g[y + dy * i][x + dx * i] || g[y + dy * i][x + dx * i] === l)) continue;
        [...w].forEach((l, i) => { g[y + dy * i][x + dx * i] = l; });
        spots[w] = { x, y, dx, dy };
        return true;
      }
      return false;
    });
    if (!ok) continue;
    const fill = 'BCDFGHJKLMNPRSTVWYZ';
    return { size, spots, grid: g.map((row) => row.map((l) => l || fill[Math.floor(rnd() * fill.length)])) };
  }
}

function wordSearch({ theme = 'surprise', level = 'easy', way = 'straight', words = '', answer }, rnd) {
  if (theme === 'ask' && !answer) return askPage('Word Search', 'What should your words be about?');
  const lv = WORD_LEVELS[level] || WORD_LEVELS.easy;
  const mine = theme === 'mine' ? cleanWords(words) : [];
  const names = Object.keys(WORDS);
  const t = WORDS[theme] ? theme : names[Math.floor(rnd() * names.length)];
  const asked = theme === 'ask' && answer;
  const list = mine.length ? mine : pickWords(asked ? answer.items : t, lv.words, lv.size, rnd);
  const { size, grid } = buildWordSearch(list, rnd, DIRS[way] || DIRS.straight, lv.size);
  const color = names.indexOf(t) + (mine.length ? 3 : 0);
  const [head, top] = heading(mine.length ? 'Word Search' : `${asked ? answer.title : THEMES.find(([id]) => id === t)[1]} Word Search`, RAINBOW[color % RAINBOW.length]);
  const box = 750, s = box / size, x0 = (W - box) / 2;
  let out = head + tint(hueAt(color), rect(x0 - 8, top, box + 16, box + 8, 14, 5));
  grid.forEach((row, r) => row.forEach((l, c) => { out += text(x0 + (c + 0.5) * s, top + 4 + (r + 0.72) * s, l, n(s * 0.62), { extra: 'font-family="Menlo,Consolas,Courier New,monospace"' }); }));
  list.forEach((w, i) => { out += text(x0 + 6 + (i % 3) * (box / 3), top + box + 48 + Math.floor(i / 3) * 37, `☐ ${w}`, 23, { anchor: 'start', weight: 400, fill: hueAt(i) === HUES.yellow ? hue('orange') : hueAt(i) }); });
  return page(out);
}

// ---- Coloring without AI -----------------------------------------------------------------------

/** Harder levels have more rings, smaller shapes and finer lines. */
const MANDALA = { easy: { rings: 3, shape: 190, sw: 5 }, medium: { rings: 5, shape: 108, sw: 3.5 }, hard: { rings: 7, shape: 72, sw: 2.6 }, expert: { rings: 10, shape: 46, sw: 1.8 } };
function mandala({ petals = '8', level = 'medium' }, rnd) {
  const { rings, shape, sw } = MANDALA[level] || MANDALA.medium;
  const k = Number(petals) || 8, cx = W / 2, cy = 590, hub = 48 + (rings < 4 ? 30 : 0), outer = 398;
  const [head] = heading('Mandala', 'purple');
  const at = (r, a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  const first = Math.floor(rnd() * RAINBOW.length);
  let all = head + tint(hueAt(first), circle(cx, cy, hub, sw + 0.8) + circle(cx, cy, hub * 0.5, sw));
  for (let i = 1; i <= rings; i++) {
    const r0 = hub + ((outer - hub) * (i - 1)) / rings, r1 = hub + ((outer - hub) * i) / rings, mid = (r0 + r1) / 2;
    const count = k * Math.max(1, Math.round((2 * Math.PI * mid) / k / shape)), kind = Math.floor(rnd() * 4), turn = rnd() < 0.5 ? 0.5 : 0;
    let out = circle(cx, cy, r1, sw + 0.8);
    for (let j = 0; j < count; j++) {
      const a = ((j + turn) * 2 * Math.PI) / count, half = Math.PI / count;
      const [x0, y0] = at(r0, a), [x1, y1] = at(r1, a);
      const petal = (s, rr) => { const [lx, ly] = at(mid, a - half * s), [rx, ry] = at(mid, a + half * s); const [tx, ty] = at(rr, a); return path(`M${n(x0)} ${n(y0)}Q${n(lx)} ${n(ly)} ${n(tx)} ${n(ty)}Q${n(rx)} ${n(ry)} ${n(x0)} ${n(y0)}`, sw); };
      if (kind === 0) out += petal(1.7, r1) + petal(0.7, mid + (r1 - r0) * 0.2);
      else if (kind === 1) { const [ax, ay] = at(r0, a - half), [bx, by] = at(r0, a + half); out += path(`M${n(ax)} ${n(ay)}L${n(x1)} ${n(y1)}L${n(bx)} ${n(by)}`, sw); const [px, py] = at(r0 + (r1 - r0) * 0.38, a); out += circle(px, py, Math.min(11, r0 * half * 0.35), sw); }
      else if (kind === 2) { const [px, py] = at(mid, a); const rr = Math.min((r1 - r0) * 0.38, mid * half * 0.8); out += circle(px, py, rr, sw) + circle(px, py, rr * 0.45, sw); }
      else { const [ax, ay] = at(r1, a - half), [bx, by] = at(r1, a + half); out += path(`M${n(ax)} ${n(ay)}Q${n(x0)} ${n(y0)} ${n(bx)} ${n(by)}`, sw) + line(x0, y0, x1, y1, sw); }
    }
    all += tint(hueAt(first + i * 3), out);
  }
  return page(all);
}

// ---- Crafts ------------------------------------------------------------------------------------

const FORTUNES = ['A fun surprise is coming!', 'Give someone a big hug today', 'You will laugh until it hurts', 'Your next snack will be yummy', 'A friend is thinking about you', 'Try something brand new', 'You will have a silly dream', 'Yes! Definitely yes!'];

/** Cootie catcher. In units of a quarter page side, centre (0,0): corner squares are the outside flaps
 *  (colors), the triangles beside them hold the numbers, and the middle square holds the fortunes. */
function fortuneTeller({ fill = 'ready', answer }) {
  if (fill === 'ask' && !answer) return askPage('Fortune Teller', 'What should your fortunes be about?');
  const say = fill === 'ask' ? answer.items : FORTUNES;
  const S = 800, u = S / 4, cx = W / 2, cy = 100 + S / 2;
  const P = (x, y) => [cx + x * u, cy + y * u];
  const seg = (a, b, w = 2, dash = '') => line(...P(...a), ...P(...b), w, dash);
  const fold = 'stroke-dasharray="8 7"';
  const [head] = heading('Fortune Teller', 'purple');
  let out = head + rect(cx - S / 2, cy - S / 2, S, S, 0, 5);
  out += seg([-2, 0], [0, -2], 2, fold) + seg([0, -2], [2, 0], 2, fold) + seg([2, 0], [0, 2], 2, fold) + seg([0, 2], [-2, 0], 2, fold);
  for (const s of [-1, 1]) out += seg([s, -2], [s, 2], 2, fold) + seg([-2, s], [2, s], 2, fold);
  out += seg([-1, -1], [1, 1]) + seg([-1, 1], [1, -1]) + seg([0, -1], [0, 1]) + seg([-1, 0], [1, 0]);
  let num = 1;
  for (let q = 0; q < 4; q++) {
    out += `<g transform="rotate(${q * 90} ${cx} ${cy})">`;
    // The bottom side, turned four times.
    const [sx, sy] = P(1.5, 1.5);
    const flap = ['red', 'blue', 'green', 'orange'][q];
    out += vivid ? circle(sx, sy, u * 0.3, 0, hue(flap)) + text(sx, sy + 7, flap, 21, { fill: '#fff' }) : circle(sx, sy, u * 0.3) + text(sx, sy + 6, 'color', 17, { weight: 400 });
    for (const side of [-1, 1]) {
      const [nx, ny] = P(side * 0.68, 1.72);
      out += text(nx, ny + 12, num, 38, { fill: hueAt(num - 1) });
      const [fx, fy] = P(side * 0.37, 0.77);
      const words = fill === 'blank' ? [] : wrap(say[num - 1], 12);
      words.forEach((l, i) => { out += text(fx, fy + i * 15 - (words.length - 2) * 8, l, 12.5, { weight: 400 }); });
      num++;
    }
    out += '</g>';
  }
  const how = ['1. Cut out the square. Put the drawing face down and fold all 4 corners to the middle.', '2. Flip it over. Fold the 4 new corners to the middle.', '3. Fold it in half both ways, then slide your fingers under the 4 color flaps.'];
  how.forEach((l, i) => { out += text(M, 945 + i * 34, l, 18.5, { anchor: 'start', weight: 400 }); });
  return page(out);
}

function wrap(s, max) {
  const out = [''];
  for (const w of s.split(' ')) {
    if ((`${out[out.length - 1]} ${w}`).trim().length > max && out[out.length - 1]) out.push(w);
    else out[out.length - 1] = `${out[out.length - 1]} ${w}`.trim();
  }
  return out;
}

const heart = (x, y, s, sw = 3) => path(`M${n(x)} ${n(y + s * 0.8)}C${n(x - s * 1.5)} ${n(y - s * 0.2)} ${n(x - s * 0.7)} ${n(y - s)} ${n(x)} ${n(y - s * 0.3)}C${n(x + s * 0.7)} ${n(y - s)} ${n(x + s * 1.5)} ${n(y - s * 0.2)} ${n(x)} ${n(y + s * 0.8)}Z`, sw);
const star = (x, y, s, sw = 3) => path(`M${Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? s * 0.42 : s, a = (i * Math.PI) / 5; return `${n(x + r * Math.sin(a))} ${n(y - r * Math.cos(a))}`; }).join('L')}Z`, sw);
const flower = (x, y, s, sw = 3) => Array.from({ length: 6 }, (_, i) => circle(x + s * 0.62 * Math.sin((i * Math.PI) / 3), y - s * 0.62 * Math.cos((i * Math.PI) / 3), s * 0.36, sw)).join('') + circle(x, y, s * 0.3, sw, '#fff');

const MARK_PICS = [0, 1, 2].map((i) => ({ x: 33 + i * 272, y: 190, w: 240, h: 710 }));
const MARKS = { easy: { rows: 5, cols: 1, nest: 1, sw: 4 }, medium: { rows: 8, cols: 1, nest: 1, sw: 3 }, hard: { rows: 11, cols: 1, nest: 2, sw: 2.6 }, expert: { rows: 16, cols: 2, nest: 3, sw: 1.8 } };
function bookmarks({ design = 'ours', level = 'medium', picture }, rnd) {
  const [head] = heading('Bookmarks', 'teal');
  if (design === 'ai') return page(head + text(M, 118, 'Cut along the lines. One to keep, two to give away!', 22, { anchor: 'start', weight: 400 })
    + MARK_PICS.map((p) => photo(p, picture) + rect(p.x - 6, p.y - 6, p.w + 12, p.h + 12, 0, 1.5)).join(''));
  const { rows, cols, nest, sw } = MARKS[level] || MARKS.medium;
  const w = 182, gap = 24, top = 96, h = 970, x0 = (W - (w * 4 + gap * 3)) / 2, step = 864 / rows;
  const shapes = [heart, star, flower];
  let out = head + text(W - M, 64, 'Color, cut out, read!', 22, { anchor: 'end', weight: 400 });
  for (let b = 0; b < 4; b++) {
    const x = x0 + b * (w + gap), first = Math.floor(rnd() * 3);
    out += tint(hueAt([0, 3, 5, 7][b]), rect(x, top, w, h, 16, 4)) + circle(x + w / 2, top + 34, 11);
    if (b === 3) { // one to design herself
      out += rect(x + 14, top + 62, w - 28, h - 150, 10, 2) + text(x + w / 2, top + h - 52, 'design', 20, { weight: 400 }) + text(x + w / 2, top + h - 28, 'your own', 20, { weight: 400 });
      continue;
    }
    for (let i = 0; i < rows; i++) for (let c = 0; c < cols; c++) {
      const y = top + 58 + step * (i + 0.5), s = Math.min(step * 0.36, 46 / cols + 4) * (0.85 + rnd() * 0.15), cx = x + (w * (c + 0.5)) / cols + (rnd() - 0.5) * (cols > 1 ? 6 : 30);
      const shape = shapes[(first + i + c + (rnd() < 0.3 ? 1 : 0)) % 3];
      out += tint(hueAt(b * 2 + i + c * 3), Array.from({ length: nest }, (_, k) => shape(cx, y, s * (1 - k * 0.32), sw)).join(''));
      if (cols === 1) out += circle(x + 24 + rnd() * 10, y + step * 0.42, 5, sw) + circle(x + w - 30 + rnd() * 8, y + step * 0.38, 6, sw);
      else if (c) out += circle(x + w / 2, y + step / 2, 4, sw);
      if (nest > 1 && i && !c) out += line(x + 10, y - step / 2, x + (cols > 1 ? w - 10 : 26), y - step / 2, 1.2, 'stroke-dasharray="3 6"');
    }
  }
  return page(out);
}

// ---- Paper -------------------------------------------------------------------------------------

const STORY_PIC = { x: M, y: 98, w: W - 2 * M, h: 426 };
function storyPaper({ kind = 'picture', lines = 'big', picture }) {
  const [head, top] = heading('My Story');
  const step = lines === 'big' ? 74 : 44;
  let out = head, y = top + 6;
  if (kind === 'picture') { out += tint(hue('orange'), rect(M, y, W - 2 * M, 400, 14, 4)); y += 400; }
  if (kind === 'ai') { out += photo(STORY_PIC, picture); y += STORY_PIC.h; }
  for (y += step; y <= H - M; y += step) {
    out += tint(hue('blue'), line(M, y, W - M, y, 2.5));
    if (lines === 'big') out += tint(hue('pink'), line(M, y - 25, W - M, y - 25, 1.5, 'stroke-dasharray="9 9"')) + tint(hue('blue'), line(M, y - 50, W - M, y - 50, 1.5));
  }
  return page(out);
}

function weekPlan() {
  const [head, top] = heading('My Week');
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const gap = 16, w = (W - 2 * M - gap) / 2, h = (H - M - top - gap * 3) / 4;
  const out = [...days, 'I can’t wait for…'].map((d, i) => {
    const x = M + (i % 2) * (w + gap), y = top + Math.floor(i / 2) * (h + gap);
    const rules = i < 7 ? [1, 2, 3, 4].map((r) => line(x + 18, y + 48 + r * 36, x + w - 18, y + 48 + r * 36, 1.5)).join('') : '';
    return tint(hueAt(i), rect(x, y, w, h, 14, 4)) + text(x + 18, y + 38, d, 26, { anchor: 'start', fill: hueAt(i) }) + rules;
  }).join('');
  return page(head + out);
}

// ---- Text that wraps ---------------------------------------------------------------------------
// There's no browser here to measure text, so widths are estimated (a little wide, to be safe).

const textW = (s, size) => [...String(s)].reduce((w, ch) => w + (/[ilIj.,'!|:;]/.test(ch) ? 0.34 : /[mwMW]/.test(ch) ? 0.92 : /[A-Z0-9]/.test(ch) ? 0.7 : ch === ' ' ? 0.34 : ch.charCodeAt(0) > 0x2000 ? 1.1 : 0.57), 0) * size;

/** Break words into lines no wider than `max`; a single word that's too long is split. */
function wrapTo(s, size, max) {
  const out = [];
  let cur = '';
  for (let w of String(s).split(/\s+/).filter(Boolean)) {
    if (cur && textW(`${cur} ${w}`, size) > max) { out.push(cur); cur = ''; }
    while (textW(w, size) > max) { let k = w.length - 1; while (k > 1 && textW(w.slice(0, k), size) > max) k--; out.push(w.slice(0, k)); w = w.slice(k); }
    cur = cur ? `${cur} ${w}` : w;
  }
  return cur ? [...out, cur] : out;
}

/** The biggest size (from `big` down) at which the words fit the box: { size, lines }. */
function fitText(s, w, h, big, small = 14) {
  for (let size = big; ; size -= 1) {
    const lines = wrapTo(s, size, w);
    if (size <= small || lines.length * size * 1.3 <= h) return { size, lines };
  }
}

/** Hollow letters to color in. */
const bubbleText = (x, y, s, size) => `<text x="${n(x)}" y="${n(y)}" font-size="${size}" font-weight="700" text-anchor="middle" fill="#fff" stroke-width="${n(Math.max(2.5, size / 18))}">${esc(s)}</text>`;

/** What shows until the answer to her question is in. */
const askPage = (title, line1) => page(heading(title, 'purple')[0] + bubbleText(W / 2, 400, '?', 260) + fitText(line1, 640, 200, 44).lines.map((l, i) => text(W / 2, 520 + i * 56, l, 40, { weight: 400 })).join(''));

/** Tidy an answer from ChatGPT so it always fits its page; null when it can't be used. */
export function cleanAnswer(style, raw) {
  const tidy = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
  const title = tidy(raw?.title, 26), list = Array.isArray(raw?.items) ? raw.items : [];
  if (style === 'words') {
    const items = [...new Set(list.map((w) => String(w).toUpperCase().replace(/[^A-Z]/g, '')).filter((w) => w.length >= 3 && w.length <= 12))];
    return items.length >= 8 ? { title: title.replace(/ ?word search$/i, '') || 'My', items } : null;
  }
  if (style === 'fortunes') {
    const items = list.map((f) => tidy(f, 40)).filter(Boolean);
    return items.length >= 8 ? { title, items: items.slice(0, 8) } : null;
  }
  const body = tidy(raw?.body, 1200).replace(/\{(\w+)\}/g, (_, k) => (ASK[k.toLowerCase()] ? `{${k.toLowerCase()}}` : '{thing}')), blanks = body.match(/\{\w+\}/g)?.length || 0;
  return blanks >= 5 && blanks <= 16 && !/[{}]/.test(body.replace(/\{\w+\}/g, '')) ? { title: tidy(raw.title, 40) || 'A Silly Story', items: [], body } : null;
}

// ---- Silly story -------------------------------------------------------------------------------
// {kind} is a word to ask for; {=2} repeats the 2nd one. Avoid "a {…}", so "an" is never needed.

const ASK = {
  adj: ['Describing word', 'slimy'], animal: ['Animal', 'hippo'], food: ['Food', 'meatballs'], place: ['Place', 'the moon'], num: ['Number', '47'],
  sound: ['Silly sound', 'BLORP'], ing: ['Action ending in -ing', 'wiggling'], things: ['Things (more than one)', 'socks'], body: ['Body part', 'elbow'], color: ['Color', 'purple'], thing: ['Thing', 'toaster'],
};
const STORIES = {
  school: ['The Strangest School Day', 'This morning my teacher walked in wearing {adj} pajamas and riding one very large {animal}. “Good morning, class!” said the teacher. “Today we will learn about {things}.” Suddenly the lunch bell went {sound}! We all ran to the cafeteria, where they were serving {num} plates of {color} {food}. I got some stuck to my {body}. At recess everyone was {ing} until it was time to go home. My homework? Bring one {adj} {thing} to school tomorrow!'],
  dragon: ['My Pet Dragon', 'Last night I found one {adj} egg in {place}. It went {sound}, and out popped a baby dragon with {color} wings! I named it Captain {food}. It eats {num} {things} for breakfast and sleeps on my {body}. When it sneezes, fire comes out of its {thing}! Its best friend is the {animal} next door, and they spend all day {ing}. Everyone says my dragon is too {adj}, but I love it anyway.'],
  pizza: ['The World’s Weirdest Pizza', 'Welcome to our {adj} pizza shop! First, stretch the dough with your {body}. Next, spread on some {color} sauce and add {num} pieces of {food}. Now sprinkle on plenty of {things}. Bake it inside the {thing} until you hear it go {sound}. Serve it to one hungry {animal} from {place}. Warning: this pizza is so {adj} that people start {ing} after just one bite!'],
  space: ['Blast Off!', 'Three, two, one, {sound}! Our rocket was made of {things} and it flew all the way to Planet {food}. The sky there was {color} and everything smelled {adj}. An alien with {num} eyes shook my {body} and said, “Take me to {place}!” So we did. The alien loved {ing} and wanted to bring home a pet {animal}. We traded it for one {adj} {thing}, and then it was time to fly home.'],
  sleepover: ['The Sleepover', 'My friends came over with sleeping bags full of {things}. We stayed up until {num} o’clock telling {adj} stories about {place}. At midnight we heard a strange noise: {sound}! We grabbed the {thing} and tiptoed to the kitchen. There stood the biggest {animal} we had ever seen, {ing} in the dark and eating all of our {food}! It had {color} frosting on its {body}. It was the most {adj} sleepover ever.'],
  hero: ['Super Me', 'By day I look like a regular kid. But when I hear someone yell {sound}, I turn into the Amazing {color} {animal}! I have {num} superpowers, and the best one is super {ing}. I can shoot {food} out of my {body}! Yesterday a very {adj} villain stole all the {things} from {place}. I stopped the bad guy using only my trusty {thing}. The whole town cheered, and I felt so {adj}!'],
  party: ['The Birthday Surprise', 'I blew out all {num} candles and made a wish for my very own {animal}. Then the cake went {sound}! Out jumped {adj} dancers wearing {color} {things} on their heads. Everybody started {ing}. Someone dropped the {food}, and it landed on my {body}! My best present was one {adj} {thing} all the way from {place}. Next year I am wishing for something a little quieter.'],
  zoo: ['Zookeeper for a Day', 'Today I am in charge of the zoo in {place}! First I gave the {adj} {animal} a bath with {color} bubbles. Then I fed {num} buckets of {food} to the monkeys, who threw it right at my {body}. The lions were {ing} and the parrots kept yelling {sound}! When I turned around, the penguins had stolen my {thing} and all of the {things}. It was the most {adj} job I ever had. Can I come back tomorrow?'],
};
/** The story to use: one of ours, or the one she asked for (null until it's written). */
const storyOf = ({ story, answer }) => (story === 'ask' ? answer && [answer.title, answer.body] : STORIES[story] || STORIES.school);
const storyKinds = (o) => [...(storyOf(o)?.[1] || '').matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
const storyFields = ({ story, how, answer }) => (how === 'paper' ? [] : storyKinds({ story, answer }).map((k, i) => ({ key: `${story}${i}`, label: ASK[k][0], hint: ASK[k][1], max: 24 })));
const missing = (o) => storyFields(o).filter((f) => !String(o[f.key] || '').trim());

function sillyStory(o) {
  if (!storyOf(o)) return askPage('Silly Story', 'What should your story be about?');
  const story = o.story === 'ask' || STORIES[o.story] ? o.story : 'school', [title, body] = storyOf(o), kinds = storyKinds(o);
  const paper = o.how === 'paper';
  let [out, y] = heading(paper ? 'Silly Story' : title, 'purple');
  const left = missing({ ...o, story });
  if (left.length) { // no peeking: the story stays hidden until every word is in
    out = heading('Silly Story')[0] + bubbleText(W / 2, 330, left.length === 1 ? '1 word to go!' : `${left.length} words to go!`, 76) + text(W / 2, 400, 'Your story shows up here when they’re all in.', 26, { weight: 400 });
    left.forEach((f, i) => { out += text(W / 2, 490 + i * 42, f.label, 26, { weight: 400 }); });
    return page(out);
  }
  if (paper) {
    out += text(W - M, 64, 'Ask a friend for these words first', 22, { anchor: 'end', weight: 400 });
    kinds.forEach((k, i) => {
      const x = M + (i % 2) * 380, yy = y + 40 + Math.floor(i / 2) * 50;
      const label = `${i + 1}. ${ASK[k][0]}`;
      out += text(x, yy, label, 19, { anchor: 'start', weight: 400 }) + line(x + Math.min(270, textW(label, 19) + 6), yy + 4, x + 360, yy + 4, 2);
    });
    y += 40 + Math.ceil(kinds.length / 2) * 50;
    out += line(M, y, W - M, y, 2, 'stroke-dasharray="9 8"') + text(W / 2, y + 26, 'Fold here. No peeking!', 18, { weight: 400 });
    y += 82;
    out += text(M, y, title, 30, { anchor: 'start' });
    y += 6;
  }
  // Flow the story: plain words and filled-in words share lines, and the filled-in ones are underlined.
  const parts = [];
  let num = 0;
  for (const bit of body.split(/(\{\w+\})/)) {
    if (/^\{/.test(bit)) { parts.push({ fill: paper ? `____${num + 1}____` : String(o[`${story}${num}`]).trim(), glue: false }); num++; }
    else bit.split(/(\s+)/).filter(Boolean).forEach((w) => parts.push(/^\s/.test(w) ? { space: true } : { word: w }));
  }
  const chunks = []; // what must stay together: a filled-in word and the punctuation touching it
  for (const p of parts) { if (p.space || !chunks.length) chunks.push([]); if (!p.space) chunks[chunks.length - 1].push(p); }
  const flow = (size) => {
    const lines = [[]];
    let used = 0;
    for (const c of chunks.filter((x) => x.length)) {
      const w = c.reduce((t, p) => t + textW(p.fill ?? p.word, size) * (p.fill && !paper ? 1.08 : 1), size * 0.34);
      if (used + w > W - 2 * M && used) { lines.push([]); used = 0; }
      lines[lines.length - 1].push(c); used += w;
    }
    return lines;
  };
  let size = paper ? 21 : 26, lines = flow(size); // long words: a little smaller, so it always fits
  while (size > 14 && y + lines.length * size * 1.78 > H - M - 10) lines = flow(--size);
  const step = size * 1.78;
  let tone = 0;
  for (const l of lines) {
    y += step;
    out += `<text x="${M}" y="${n(y)}" font-size="${size}" text-anchor="start" fill="#000" stroke="none">${l.map((c) => c.map((p) => (p.fill !== undefined ? `<tspan ${paper ? '' : `font-weight="700" text-decoration="underline" fill="${hueAt(tone++) === HUES.yellow ? hue('orange') : hueAt(tone - 1)}"`}>${esc(p.fill)}</tspan>` : esc(p.word))).join('')).join(' ')}</text>`;
  }
  y += 34;
  if (H - M - y > 130) out += text(M, y + 14, 'Draw the silliest part:', 22, { anchor: 'start', weight: 400 }) + tint(hue('orange'), rect(M, y + 30, W - 2 * M, H - M - y - 30, 14, 4));
  return page(out);
}

// ---- Connect the dots --------------------------------------------------------------------------
// Each picture is one closed outline in a 100 × 100 box (M, L, Q and C only) plus the bits already drawn
// in. Where two pieces of an outline meet there's always a dot, so points and corners stay sharp.

const eye = (x, y, r = 2.2) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#000"/>`;
const ink = (d) => `<path d="${d}"/>`;
const OUTLINES = {
  star: ['Star', `M${Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 21 : 49, a = (i * Math.PI) / 5; return `${(50 + r * Math.sin(a)).toFixed(1)} ${(52 - r * Math.cos(a)).toFixed(1)}`; }).join('L')}`, eye(43, 48) + eye(57, 48) + ink('M42 56Q50 64 58 56')],
  heart: ['Heart', 'M50 28C42 5 5 8 8 40C10 62 35 78 50 94C65 78 90 62 92 40C95 8 58 5 50 28', eye(40, 42) + eye(60, 42) + ink('M40 54Q50 64 60 54')],
  fish: ['Fish', 'M5 50Q25 18 55 25Q70 30 80 45L97 22Q90 50 97 78L80 55Q70 70 55 75Q25 82 5 50', eye(23, 43, 2.6) + ink('M36 36Q44 50 36 64M50 42Q56 46 50 51M60 47Q66 51 60 56M50 56Q56 60 50 65M9 53Q14 56 18 54')],
  whale: ['Whale', 'M6 58C6 30 40 22 62 42Q72 50 81 42L81 32Q68 30 66 16Q80 16 85 26Q90 14 99 16Q98 30 90 34Q94 62 78 76Q60 88 30 84Q6 80 6 58', eye(22, 56, 2.4) + ink('M9 66Q20 74 32 66M48 66Q58 78 64 66M30 24Q30 12 20 12M30 24Q30 12 40 12')],
  cat: ['Cat', 'M20 8L38 26Q50 22 62 26L80 8Q88 28 86 45Q92 90 50 94Q8 90 14 45Q12 28 20 8', eye(35, 50, 3.4) + eye(65, 50, 3.4) + ink('M46 62L54 62L50 67ZM50 67Q48 76 40 73M50 67Q52 76 60 73M30 64L6 59M30 69L6 72M70 64L94 59M70 69L94 72')],
  bunny: ['Bunny', 'M36 45Q18 5 30 4Q44 6 46 40Q50 39 54 40Q56 6 70 4Q82 5 64 45Q84 55 80 74Q74 96 50 96Q26 96 20 74Q16 55 36 45', eye(39, 64, 3) + eye(61, 64, 3) + ink('M46 73L54 73L50 78ZM50 78V83M46 83H54V89H46ZM50 83V89M32 14Q36 24 39 36M68 14Q64 24 61 36')],
  rocket: ['Rocket', 'M50 3Q71 22 69 55L88 72L87 90L66 78L58 78L56 94L50 86L44 94L42 78L34 78L13 90L12 72L31 55Q29 22 50 3', '<circle cx="50" cy="38" r="9"/><circle cx="50" cy="38" r="5.5"/>' + ink('M37 22H63M32 62H68')],
  dino: ['Dinosaur', 'M3 68Q20 72 28 58Q40 40 58 46Q68 46 70 26Q70 8 84 8Q97 10 96 19Q92 25 82 25Q82 50 76 64L76 92L64 92L63 74Q52 78 42 74L41 92L29 92L28 74Q14 82 3 68', eye(85, 14, 1.8) + ink('M88 21Q92 21 94 18M44 56a3 3 0 1 0 .1 0M56 58a2.4 2.4 0 1 0 .1 0M50 65a2 2 0 1 0 .1 0M66 56a2.4 2.4 0 1 0 .1 0')],
  butterfly: ['Butterfly', 'M50 32Q60 5 84 8Q99 14 92 38Q86 52 66 52Q88 56 84 76Q74 94 58 78Q52 72 50 64Q48 72 42 78Q26 94 16 76Q12 56 34 52Q14 52 8 38Q1 14 16 8Q40 5 50 32', '<ellipse cx="50" cy="50" rx="2.6" ry="14"/><circle cx="77" cy="26" r="7"/><circle cx="23" cy="26" r="7"/><circle cx="71" cy="70" r="5"/><circle cx="29" cy="70" r="5"/>'],
  tree: ['Christmas tree', 'M50 3L68 28L60 28L79 52L68 52L91 80L58 80L58 96L42 96L42 80L9 80L32 52L21 52L40 28L32 28L50 3', '<circle cx="50" cy="24" r="3"/><circle cx="42" cy="42" r="3"/><circle cx="58" cy="44" r="3"/><circle cx="50" cy="59" r="3"/><circle cx="32" cy="70" r="3"/><circle cx="67" cy="70" r="3"/>'],
  snowman: ['Snowman', 'M35 3L65 3L65 20L75 20L75 26L64 26Q74 40 62 50Q88 62 80 82Q74 97 50 97Q26 97 20 82Q12 62 38 50Q26 40 36 26L25 26L25 20L35 20L35 3', eye(44, 34, 1.8) + eye(56, 34, 1.8) + eye(50, 62, 1.8) + eye(50, 72, 1.8) + eye(50, 82, 1.8) + ink('M50 38L62 41L50 42ZM43 45Q50 49 57 45M35 15H65')],
  duck: ['Duck', 'M8 48Q14 60 36 54Q48 52 46 42Q36 10 60 8Q80 8 80 28L96 34Q92 44 78 42Q74 48 84 58Q96 78 72 90Q40 98 20 86Q4 74 8 48', eye(66, 24, 2.6) + ink('M34 68Q50 60 64 68Q58 84 42 80Q36 76 34 68ZM80 34L90 36')],
  cupcake: ['Cupcake', 'M20 55Q6 44 20 34Q22 16 40 18Q50 2 60 18Q78 16 80 34Q94 44 80 55L70 95L30 95L20 55', ink('M20 55H80M35 58L40 92M50 58V92M65 58L60 92M34 30L38 33M52 24L55 28M64 34L68 31M28 45L32 42M46 42L50 45M60 47L64 44')],
  crown: ['Crown', 'M10 88L6 28L28 54L50 12L72 54L94 28L90 88L10 88', '<circle cx="50" cy="66" r="6"/><circle cx="28" cy="70" r="4"/><circle cx="72" cy="70" r="4"/>' + ink('M10 80H90')],
};

/** An outline as pieces, each a list of points close together. */
function flatten(d) {
  const pieces = [];
  let at = null;
  for (const [, op, nums] of d.matchAll(/([MLQC])([^MLQC]*)/g)) {
    const v = nums.trim().split(/\s+/).map(Number);
    if (op === 'M' || op === 'L') for (let i = 0; i < v.length; i += 2) { const to = [v[i], v[i + 1]]; if (at) pieces.push([at, to]); at = to; }
    else {
      const p = [at, ...Array.from({ length: v.length / 2 }, (_, i) => [v[i * 2], v[i * 2 + 1]])];
      const mix = (pts, t) => (pts.length === 1 ? pts[0] : mix(pts.slice(1).map((b, i) => [pts[i][0] + (b[0] - pts[i][0]) * t, pts[i][1] + (b[1] - pts[i][1]) * t]), t));
      pieces.push(Array.from({ length: 41 }, (_, i) => mix(p, i / 40)));
      at = p[p.length - 1];
    }
  }
  return pieces;
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Exactly `count` numbered dots around a picture, and where each number goes: { dots: [[x, y]], labels, size }. */
export function connectDots(id, count, rnd) {
  const s = 7.4, x0 = (W - 100 * s) / 2, y0 = 190, flip = rnd() < 0.5;
  const pieces = flatten(OUTLINES[id][1]).map((p) => p.map(([x, y]) => [x0 + (flip ? 100 - x : x) * s, y0 + y * s]));
  const len = pieces.map((p) => p.slice(1).reduce((t, b, i) => t + dist(p[i], b), 0));
  // Every piece gets one dot (where it starts); the rest go wherever the gaps are widest.
  const share = pieces.map(() => 1);
  for (let k = pieces.length; k < count; k++) { let best = 0; len.forEach((l, i) => { if (l / share[i] > len[best] / share[best]) best = i; }); share[best]++; }
  let dots = pieces.flatMap((p, i) => Array.from({ length: share[i] }, (_, k) => {
    let left = (len[i] * k) / share[i];
    for (let j = 1; j < p.length; j++) { const d = dist(p[j - 1], p[j]); if (left <= d) return [p[j - 1][0] + ((p[j][0] - p[j - 1][0]) * left) / (d || 1), p[j - 1][1] + ((p[j][1] - p[j - 1][1]) * left) / (d || 1)]; left -= d; }
    return p[p.length - 1];
  }));
  const from = Math.floor(rnd() * dots.length);
  dots = [...dots.slice(from), ...dots.slice(0, from)];
  // Numbers sit just outside the outline, in the first spot that touches no dot and no other number.
  const size = count <= 25 ? 25 : count <= 45 ? 21 : count <= 75 ? 17 : 14;
  const area = dots.reduce((t, [x, y], i) => { const [a, b] = dots[(i + 1) % dots.length]; return t + x * b - a * y; }, 0);
  const labels = [];
  dots.forEach(([x, y], i) => {
    const a = dots[(i + dots.length - 1) % dots.length], b = dots[(i + 1) % dots.length];
    const out = Math.atan2(b[1] - a[1], b[0] - a[0]) + (area > 0 ? -Math.PI / 2 : Math.PI / 2);
    const w = String(i + 1).length * size * 0.62 + 2, h = size * 0.8;
    let best = null;
    for (const far of [0, 5, 10, 16]) for (const turn of [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.7, -1.7, 2.3, -2.3, 3.1]) {
      const t = out + turn, c = Math.cos(t), q = Math.sin(t);
      const cx = x + c * (9 + w / 2 + far), cy = y + q * (9 + h / 2 + far);
      const hits = dots.filter(([p, r]) => Math.abs(p - cx) < w / 2 + 6 && Math.abs(r - cy) < h / 2 + 6).length + labels.filter((l) => Math.abs(l.x - cx) < (l.w + w) / 2 + 2 && Math.abs(l.y - cy) < (l.h + h) / 2 + 2).length;
      const cost = hits * 100 + far + Math.abs(turn) * 3;
      if (!best || cost < best.cost) best = { x: cx, y: cy, w, h, cost };
    }
    labels.push(best);
  });
  return { dots, labels, size, flip, s, x0, y0 };
}

export const DOT_LEVEL = { easy: 20, medium: 40, hard: 70, expert: 100 };
function dotToDot({ picture = 'surprise', level = 'medium' }, rnd) {
  const count = DOT_LEVEL[level] || 40;
  const all = Object.keys(OUTLINES);
  const pick = all[Math.floor(rnd() * all.length)];
  const id = OUTLINES[picture] ? picture : pick;
  const { dots, labels, size, flip, s, x0, y0 } = connectDots(id, count, rnd);
  let out = heading(OUTLINES[picture] ? OUTLINES[id][0] : 'What Could It Be?')[0] + text(M, 98, 'Start at 1 and go in order. Then join the last dot back to 1.', 21, { anchor: 'start', weight: 400 });
  out += `<g transform="translate(${flip ? x0 + 100 * s : x0} ${y0}) scale(${flip ? -s : s} ${s})" stroke-width="0.6">${OUTLINES[id][2]}</g>`;
  const tone = (i) => hue(['red', 'orange', 'green', 'teal', 'blue', 'purple', 'pink'][Math.floor(i / 10) % 7]); // each ten its own color
  dots.forEach(([x, y], i) => { out += circle(x, y, count === 100 ? 3.6 : 5, 0, tone(i)) + text(labels[i].x, labels[i].y + size * 0.36, i + 1, size, { weight: i ? 400 : 700, fill: tone(i) }); });
  out += tint(hue('red'), circle(dots[0][0], dots[0][1], 9, 2));
  return page(out);
}

// ---- Folding card ------------------------------------------------------------------------------
// One side of one sheet, folded twice. Folding the top half back and then closing it like a book puts the
// front at the bottom right, the back at the bottom left, and the inside message at the top left, upside down.

const balloon = (x, y, r) => `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${r}" ry="${n(r * 1.2)}" stroke-width="4" fill="#fff"/>` + path(`M${n(x)} ${n(y + r * 1.2)}l-6 10h12zM${n(x)} ${n(y + r * 1.2 + 10)}q-12 30 0 60`);
const CARDS = {
  birthday: { label: 'Birthday', front: ['Happy', 'Birthday!'], say: 'I hope your day is as awesome as you are!', art: (x, y) =>
    path(`M${x - 95} ${y + 95}V${y + 25}Q${x - 95} ${y + 10} ${x - 80} ${y + 10}H${x + 80}Q${x + 95} ${y + 10} ${x + 95} ${y + 25}V${y + 95}ZM${x - 65} ${y + 10}V${y - 40}H${x + 65}V${y + 10}`, 4)
    + path(`M${x - 95} ${y + 38}q16 26 32 0t32 0t32 0t32 0t32 0t30 0M${x - 65} ${y - 22}q13 20 26 0t26 0t26 0t26 0t26 0`, 4) + line(x - 120, y + 96, x + 120, y + 96, 5)
    + [-40, 0, 40].map((d) => rect(x + d - 6, y - 84, 12, 44, 2, 3) + path(`M${x + d} ${y - 90}q-11 -12 0 -28q11 16 0 28Z`)).join('') },
  thanks: { label: 'Thank you', front: ['Thank', 'You!'], say: 'Thank you so much! You made my day.', art: (x, y) =>
    [[-62, -30, 50], [0, -62, 54], [62, -30, 50]].map(([dx, dy, s]) => path(`M${x + dx} ${y + dy}Q${x + dx * 0.4} ${y + 40} ${x} ${y + 60}`, 4) + flower(x + dx, y + dy, s)).join('')
    + path(`M${x - 38} ${y + 40}H${x + 38}L${x + 26} ${y + 118}H${x - 26}Z`, 4) + heart(x, y + 78, 15) },
  love: { label: 'I love you', front: ['I Love', 'You!'], say: 'You are my favorite. I love you!', art: (x, y) => heart(x, y + 10, 100) + heart(x, y + 12, 72) + heart(x - 112, y - 74, 20) + heart(x + 112, y - 74, 20) + heart(x - 108, y + 82, 16) + heart(x + 108, y + 82, 16) },
  christmas: { label: 'Christmas', front: ['Merry', 'Christmas!'], say: 'Have a very merry Christmas!', art: (x, y) =>
    path(`M${x} ${y - 88}L${x + 48} ${y - 28}H${x + 28}L${x + 74} ${y + 28}H${x + 48}L${x + 102} ${y + 90}H${x - 102}L${x - 48} ${y + 28}H${x - 74}L${x - 28} ${y - 28}H${x - 48}Z`, 4) + rect(x - 16, y + 90, 32, 28, 0, 4) + star(x, y - 104, 24)
    + [[0, -44], [-24, 2], [24, 8], [-50, 62], [0, 52], [50, 64]].map(([a, b]) => circle(x + a, y + b, 11, 3)).join('') },
  well: { label: 'Get well', front: ['Get Well', 'Soon!'], say: 'Feel better soon! I am thinking about you.', art: (x, y) =>
    Array.from({ length: 12 }, (_, i) => { const a = (i * Math.PI) / 6, p = (r, t) => `${n(x + r * Math.sin(t))} ${n(y + 5 - r * Math.cos(t))}`; return path(`M${p(80, a - 0.17)}L${p(118, a)}L${p(80, a + 0.17)}Z`, 4); }).join('')
    + circle(x, y + 5, 70, 4) + circle(x - 24, y - 10, 7, 0, '#000') + circle(x + 24, y - 10, 7, 0, '#000') + path(`M${x - 32} ${y + 22}Q${x} ${y + 58} ${x + 32} ${y + 22}`, 4) },
  any: { label: 'Just because', front: ['Hi', 'There!'], say: 'I made this just for you.', art: (x, y) => flower(x, y + 6, 92) + heart(x - 104, y - 70, 22) + star(x + 104, y - 70, 24) + star(x - 104, y + 82, 24) + heart(x + 104, y + 82, 22) },
  yay: { label: 'Congrats', front: ['You', 'Did It!'], say: 'Congratulations! I am so proud of you.', art: (x, y) => balloon(x - 72, y - 30, 40) + balloon(x + 72, y - 30, 40) + balloon(x, y - 52, 46) + star(x, y - 50, 26) + heart(x - 72, y - 30, 16) + heart(x + 72, y - 30, 16) + star(x, y + 78, 36) },
};

const CARD_PIC = { x: 437, y: 566, w: 388, h: 502 }; // the whole front, as close to the folds and edges as looks even

function foldCard({ kind = 'birthday', front = 'ours', inside = 'mine', message = '', picture }, rnd) {
  const c = CARDS[kind] || CARDS.birthday, cx = 630;
  const tick = 'stroke-dasharray="7 7"';
  let out = line(20, 550, 60, 550, 1.5, tick) + line(W - 60, 550, W - 20, 550, 1.5, tick) + line(425, 20, 425, 60, 1.5, tick) + line(425, H - 60, 425, H - 20, 1.5, tick);
  // Front
  const big = (s) => Math.min(66, Math.floor((62 * 310) / textW(s, 62)));
  const first = Math.floor(rnd() * RAINBOW.length);
  if (front === 'ai') out += photo(CARD_PIC, picture); // its words are part of the picture
  else {
    out += tint(hueAt(first), rect(450, 575, 375, 500, 18, 4)) + tint(hueAt(first + 3), bubbleText(cx, 660, c.front[0], big(c.front[0])) + bubbleText(cx, 1010, c.front[1], big(c.front[1]))) + tint(hueAt(first + 5), c.art(cx, 812));
    // Little shapes in the corners of the front, new each time
    const bits = [heart, star, flower];
    [[492, 696], [768, 696], [492, 926], [768, 926]].forEach(([x, y], i) => { out += tint(hueAt(first + i), bits[Math.floor(rnd() * 3)](x, y, 13 + rnd() * 5)); });
  }
  // Back
  out += tint(hue('red'), heart(212, 985, 16)) + text(212, 1030, 'Handmade for you', 15, { weight: 400 });
  // Inside, upside down so it reads the right way once folded
  let msg = '';
  if (inside === 'lines') msg = Array.from({ length: 7 }, (_, i) => line(-140, -130 + i * 44, 140, -130 + i * 44, 2)).join('');
  else {
    const { size, lines } = fitText(message.trim() || c.say, 285, 330, 34);
    msg = lines.map((l, i) => text(0, (i - (lines.length - 1) / 2) * size * 1.3 + size * 0.35, l, size, { weight: 400 })).join('');
  }
  out += `<g transform="translate(220 285) rotate(180)">${msg}${tint(hue('pink'), heart(0, 200, 14) + heart(0, -205, 14))}</g>`;
  return page(out);
}

// ---- Mini book ---------------------------------------------------------------------------------
// One sheet, sideways, in eight boxes: folded, with one cut in the middle, it's an 8-page book.
//   top row, upside down:  7 6 5 4
//   bottom row:            8 1 2 3     (1 = front cover, 8 = back cover; the cut is between 1|6 and 2|5)

/** A page that's designed sideways (11 × 8.5). Printed turned; previewSheet() shows it upright. */
const TURN = `<g transform="translate(${W} 0) rotate(90)">`;
const widePage = (body) => page(`${TURN}${body}</g>`);

export const BOOK = [[7, 6, 5, 4], [8, 1, 2, 3]];
const BOOKS = {
  story: { cover: 'My Story', pages: ['Once upon a time…', 'One day…', 'Then suddenly…', 'Oh no!', 'So they decided to…', 'In the end…'] },
  facts: { cover: 'My Fact Book', pages: ['What it is:', 'What it looks like:', 'Where you find it:', 'Something amazing:', 'Something funny:', 'My favorite part:'] },
  comic: { cover: 'My Comic', pages: ['', '', '', '', '', ''] },
  blank: { cover: 'My Book', pages: ['', '', '', '', '', ''] },
};

const COVER_PIC = { x: H / 4 + 8, y: W / 2 + 8, w: H / 4 - 16, h: W / 2 - 33 };
function miniBook({ kind = 'story', title = '', cover = 'mine', picture }) {
  const b = BOOKS[kind] || BOOKS.story, pw = H / 4, ph = W / 2, w = pw - 50, h = ph - 50;
  const fold = 'stroke-dasharray="4 8"';
  // One little page, drawn around its own middle.
  const little = (no) => {
    const l = -w / 2, t = -h / 2;
    if (no === 1 && cover === 'ai') return ''; // the picture is the whole cover, title and all
    if (no === 1) {
      const { size, lines } = fitText(title.trim() || b.cover, w - 24, 116, 42, 16);
      return tint(hue('purple'), rect(l, t, w, h, 14, 4)) + tint(hue('pink'), lines.map((s, i) => bubbleText(0, t + 12 + size + i * size * 1.2, s, size)).join('')) + tint(hue('teal'), rect(l + 16, t + 148, w - 32, h - 164, 10, 2.5));
    }
    if (no === 8) return tint(hue('blue'), bubbleText(0, -40, 'The End', 44)) + tint(hue('orange'), [-2, -1, 0, 1, 2].map((i) => star(i * 38, 40, 16)).join('')) + text(0, 92, 'Color the stars to rate it!', 14, { weight: 400 });
    const foot = text(0, h / 2 - 1, no, 15, { weight: 400 });
    if (kind === 'blank') return foot;
    if (kind === 'comic') return tint(hueAt(no), rect(l, t, w, h / 2 - 16, 4, 4)) + tint(hueAt(no + 3), rect(l, 0, w, h / 2 - 16, 4, 4)) + foot;
    return tint(hueAt(no), rect(l, t, w, 178, 10, 3)) + text(l, t + 212, b.pages[no - 2], 18, { anchor: 'start', fill: hueAt(no) === HUES.yellow ? hue('orange') : hueAt(no) }) + [0, 1, 2, 3].map((i) => line(l, t + 246 + i * 32, l + w, t + 246 + i * 32, 1.8)).join('') + foot;
  };
  let out = '';
  BOOK.forEach((row, r) => row.forEach((no, c) => { out += `<g transform="translate(${n((c + 0.5) * pw)} ${n((r + 0.5) * ph)})${r ? '' : ' rotate(180)'}">${little(no)}</g>`; }));
  if (cover === 'ai') out += photo(COVER_PIC, picture);
  for (const c of [1, 2, 3]) out += line(c * pw, 24, c * pw, W - 24, 1, fold);
  out += line(24, ph, pw, ph, 1, fold) + line(3 * pw, ph, H - 24, ph, 1, fold) + line(pw, ph, 3 * pw, ph, 4, 'stroke-dasharray="16 10"');
  out += `<rect x="${H / 2 - 38}" y="${ph - 11}" width="76" height="22" fill="#fff" stroke="none"/>` + text(H / 2, ph + 6, 'cut here', 16);
  return widePage(out);
}

// ---- The list ----------------------------------------------------------------------------------

export const SHEETS = [
  { id: 'comic', icon: '💥', title: 'Comic page', blurb: 'Panels ready for your story', group: 'Draw & color', make: comic, fresh: true, picture: { key: 'art', on: (o) => o.art === 'ai', shape: 'comic', slot: FULL_PIC, full: true, label: 'What happens in your comic?', hint: 'A cat superhero saves a runaway pizza', ideas: ['A cat superhero saves a runaway pizza', 'Two puppies find a treasure map', 'A robot goes to school for the first time'],
      words: { key: 'name', label: 'Title (if you want one)', hint: () => 'Captain Whiskers', max: 40, def: () => '' } }, options: [
    { key: 'art', label: 'Pictures', def: 'mine', choices: [['mine', 'I’ll draw it'], ['ai', '✨ Tell it my story']] },
    { key: 'layout', label: 'Panels', on: (o) => o.art !== 'ai', def: 'six', choices: [['four', '4'], ['six', '6'], ['mixed', 'Mixed'], ['strip', '3 wide']] },
    { key: 'bubbles', label: 'Speech bubbles', on: (o) => o.art !== 'ai', def: 'yes', choices: [['yes', 'Yes'], ['no', 'No']] }] },
  { id: 'mandala', icon: '🌸', title: 'Mandala', blurb: 'A new pattern every time', group: 'Draw & color', make: mandala, fresh: true, options: [
    levelOption(),
    { key: 'petals', label: 'Petals', def: '8', choices: [['6', '6'], ['8', '8'], ['12', '12']] }] },
  { id: 'tictactoe', icon: '⭕', title: 'Tic-tac-toe', blurb: 'Boards for two players', group: 'Games', make: ticTacToe, options: [
    levelOption('easy'),
    { key: 'size', label: 'Boards', on: (o) => o.level !== 'expert', def: 'six', choices: [['six', '6'], ['twelve', '12']] }] },
  { id: 'dots', icon: '🔵', title: 'Dots & boxes', blurb: 'Connect dots, steal boxes', group: 'Games', make: dotsAndBoxes, options: [
    levelOption()] },
  { id: 'maze', icon: '🌀', title: 'Maze', blurb: 'Circles, hearts, stars and more', group: 'Games', make: maze, fresh: true, options: [
    { key: 'shape', label: 'Shape', def: 'square', choices: [['square', 'Square'], ['circle', 'Circle'], ['heart', 'Heart'], ['star', 'Star'], ['diamond', 'Diamond'], ['honeycomb', 'Honeycomb']] },
    levelOption()] },
  { id: 'words', icon: '🔎', title: 'Word search', blurb: 'Words about anything you like', group: 'Games', make: wordSearch, fresh: true,
    picture: { key: 'theme', on: (o) => o.theme === 'ask', style: 'words', label: 'What should the words be about?', hint: 'Horses, my soccer team, volcanoes', ideas: ['Horses', 'Volcanoes', 'A day at the beach', 'Baking cookies'], button: '✨ Find my words', again: '🔄 New words' },
    fields: (o) => (o.theme === 'mine' ? [{ key: 'words', label: 'Your words (3 to 12 letters each)', hint: 'pizza, puppy, soccer', max: 200, long: true }] : []), options: [
      { key: 'theme', label: 'Words about', def: 'surprise', choices: THEMES },
      levelOption('easy'),
      { key: 'way', label: 'Words can go', def: 'straight', choices: [['straight', 'Across & down'], ['all', 'Any way, even backwards']] }] },
  { id: 'connect', icon: '✳️', title: 'Connect the dots', blurb: 'Find the hidden picture', group: 'Games', make: dotToDot, fresh: true, options: [
    { key: 'picture', label: 'Picture', def: 'surprise', choices: [['surprise', '🎁 Surprise'], ...Object.entries(OUTLINES).map(([id, [name]]) => [id, name])] },
    levelOption('medium', { choices: LEVELS.map(([v, l]) => [v, `${l} · ${DOT_LEVEL[v]}`]) })] },
  { id: 'silly', icon: '🤪', title: 'Silly story', blurb: 'Pick words, get a goofy story', group: 'Games', make: sillyStory, fields: storyFields,
    picture: { key: 'story', on: (o) => o.story === 'ask', style: 'story', label: 'What’s the story about?', hint: 'A hamster who drives the school bus', ideas: ['A hamster who drives the school bus', 'The day it rained tacos', 'A snowman on vacation'], button: '✨ Write my story', again: '🔄 New story' },
    ready: (o) => (!storyOf(o) ? 'Get your story first ✨' : missing(o).length ? 'Fill in all the words first ✏️' : ''), options: [
      { key: 'story', label: 'Story', def: 'school', choices: [['ask', '✨ Ask for anything'], ['school', 'School'], ['dragon', 'Pet dragon'], ['pizza', 'Pizza'], ['space', 'Space'], ['sleepover', 'Sleepover'], ['hero', 'Superhero'], ['party', 'Birthday'], ['zoo', 'Zoo']] },
      { key: 'how', label: 'Fill in the words', def: 'screen', choices: [['screen', 'Here'], ['paper', 'On paper, with a friend']] }] },
  { id: 'card', icon: '💌', title: 'Card', blurb: 'Describe the front, fold it, give it', group: 'Make & write', make: foldCard, fresh: true,
    picture: { key: 'front', on: (o) => o.front === 'ai', shape: 'card', slot: CARD_PIC, label: 'What’s on the front?', hint: 'A puppy holding a giant cupcake', ideas: ['A puppy holding a giant cupcake', 'A bear giving a big hug', 'A dragon with balloons', 'A garden full of butterflies'],
      words: { key: 'words', label: 'Words in the picture (or leave it for ours)', hint: (o) => CARDS[o.kind].front.join(' '), max: 40, def: (o) => CARDS[o.kind].front.join(' ') } },
    fields: (o) => (o.inside === 'mine' ? [{ key: 'message', label: 'Your message (or leave it for ours)', hint: CARDS[o.kind].say, max: 160, long: true }] : []),
    how: ['Fold the top half back, behind the page.', 'Fold it in half again, like a book, with the picture on the front.'], options: [
      { key: 'kind', label: 'What’s it for?', def: 'birthday', choices: Object.entries(CARDS).map(([id, c]) => [id, c.label]) },
      { key: 'front', label: 'Front', def: 'ours', choices: [['ours', 'Our picture'], ['ai', '✨ Describe your own']] },
      { key: 'inside', label: 'Inside', def: 'mine', choices: [['mine', 'Type a message'], ['lines', 'Lines to write on']] }] },
  { id: 'book', icon: '📖', title: 'Mini book', blurb: 'One page folds into 8', group: 'Make & write', make: miniBook, wide: true,
    picture: { key: 'cover', on: (o) => o.cover === 'ai', shape: 'cover', slot: COVER_PIC, label: 'What’s on the cover?', hint: 'A sock flying over a city at night', ideas: ['A fox detective', 'A pirate ship at sunset', 'Two best friends in a treehouse'],
      words: { key: 'title', label: 'Title (if you want one)', hint: () => 'The Lost Sock', max: 40, def: (o) => BOOKS[o.kind].cover } },
    fields: (o) => (o.cover === 'ai' ? [] : [{ key: 'title', label: 'Title (if you want one)', hint: 'The Lost Sock', max: 40 }]),
    how: ['Fold it into 8 boxes along the dotted lines, then open it flat.', 'Fold it in half the short way and cut the thick dashed line in the middle.', 'Open it, then fold it in half the long way with the pages on the outside.', 'Push the two ends together so the middle pops open, then wrap the pages around so the cover is in front.'], options: [
      { key: 'kind', label: 'Kind of book', def: 'story', choices: [['story', 'Story'], ['facts', 'Fact book'], ['comic', 'Comic'], ['blank', 'Blank pages']] },
      { key: 'cover', label: 'Cover picture', def: 'mine', choices: [['mine', 'I’ll draw it'], ['ai', '✨ Describe it']] }] },
  { id: 'fortune', icon: '🔮', title: 'Fortune teller', blurb: 'Cut, fold and ask it', group: 'Make & write', make: fortuneTeller,
    picture: { key: 'fill', on: (o) => o.fill === 'ask', style: 'fortunes', label: 'What are the fortunes about?', hint: 'Dragons, summer camp, my cat', ideas: ['Dragons', 'Summer vacation', 'Silly animals', 'Being a superhero'], button: '✨ Make my fortunes', again: '🔄 New fortunes' }, options: [
    { key: 'fill', label: 'Fortunes', def: 'ready', choices: [['ready', 'Filled in'], ['ask', '✨ Ask for anything'], ['blank', 'Write my own']] }] },
  { id: 'bookmarks', icon: '🔖', title: 'Bookmarks', blurb: 'Four to color and cut out', group: 'Make & write', make: bookmarks, fresh: true,
    picture: { key: 'design', on: (o) => o.design === 'ai', shape: 'strip', slot: MARK_PICS, label: 'What’s on your bookmark?', hint: 'A tall giraffe reading a book', ideas: ['A tall giraffe reading a book', 'A rocket flying to the moon', 'A stack of sleepy cats', 'A mermaid deep in the sea'],
      words: { key: 'words', label: 'Words in the picture (if you want some)', hint: () => 'Read more books!', max: 40, def: () => '' } }, options: [
      { key: 'design', label: 'Design', def: 'ours', choices: [['ours', 'Our shapes'], ['ai', '✨ Describe your own']] },
      levelOption('medium', { on: (o) => o.design !== 'ai' })] },
  { id: 'story', icon: '📝', title: 'Story paper', blurb: 'Lines, with room for a picture', group: 'Make & write', make: storyPaper,
    picture: { key: 'kind', on: (o) => o.kind === 'ai', shape: 'banner', slot: STORY_PIC, label: 'What’s your story about?', hint: 'A penguin who wants to fly', ideas: ['A penguin who wants to fly', 'A haunted ice cream truck', 'A lost robot in the woods'] }, options: [
    { key: 'kind', label: 'Page', def: 'picture', choices: [['picture', 'Picture + lines'], ['ai', '✨ Describe the picture'], ['lines', 'Just lines']] },
    { key: 'lines', label: 'Lines', def: 'big', choices: [['big', 'Big'], ['small', 'Small']] }] },
  { id: 'week', icon: '🗓️', title: 'My week', blurb: 'Plan all seven days', group: 'Make & write', make: weekPlan, options: [] },
];

const INK = { key: 'ink', label: 'Ink', def: 'color', choices: [['color', '🌈 Colorful'], ['black', 'Just black']] };
for (const s of SHEETS) s.options.push(INK);

export const sheetById = (id) => SHEETS.find((s) => s.id === id);

/** Draw a sheet as SVG text. The same options and seed always give the same page. */
export function drawSheet(sheet, opts = {}, seed = 1) {
  const full = Object.fromEntries(sheet.options.map((o) => [o.key, o.def]));
  const o = { ...full, ...opts };
  vivid = o.ink !== 'black';
  try { return sheet.make(o, seeded(seed)); } finally { vivid = true; }
}

/** What to show on screen: the same page, except a sideways one is shown the right way up. */
export const previewSheet = (sheet, svg) => (sheet.wide ? svg.replaceAll(`viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"`, `viewBox="0 0 ${H} ${W}" width="${H}" height="${W}"`).replace(`<rect width="${W}" height="${H}" fill="#fff"/>`, `<rect width="${H}" height="${W}" fill="#fff"/>`).replace(TURN, '<g>') : svg);

/**
 * A dot picture: the drawing as a grid of circles. Dots on the picture get a thick ring and the rest a
 * thin one, so coloring the thick ones makes the picture appear. `ink(col, row)` is 0–1, how dark the
 * drawing is there.
 */
export const DOT_COLS = 44;
export const DOT_ROWS = 54;
/** Columns and rows for a level: harder means smaller circles and a sharper picture. */
export function dotGrid(level) {
  const cols = { easy: 30, medium: DOT_COLS, hard: 56, expert: 70 }[level] || DOT_COLS;
  return [cols, Math.floor((H - M - 84) / ((W - 2 * M) / cols))];
}

export function dotPage(ink, cols = DOT_COLS, rows = DOT_ROWS) {
  const s = (W - 2 * M) / cols, top = 84;
  let out = '';
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const on = ink(c, r) > 0.2;
    out += circle(M + (c + 0.5) * s, top + (r + 0.5) * s, s * (on ? 0.36 : 0.32), on ? n(s * 0.187) : 0.8);
  }
  return page(out + text(W / 2, 58, 'Color the thick circles to find the picture!', 24, { weight: 400 }));
}

/** Two built-in line drawings, used only by preview mode in place of the AI. */
export const SAMPLES = [
  page(`${path('M300 420L275 250L375 330Q425 312 475 330L575 250L550 420Q590 520 510 580Q425 625 340 580Q260 520 300 420Z', 8)}${circle(365, 450, 24, 7)}${circle(485, 450, 24, 7)}${circle(369, 454, 8, 0, '#000')}${circle(489, 454, 8, 0, '#000')}${path('M405 505H445L425 527ZM425 527V545Q400 570 380 550M425 545Q450 570 470 550', 6)}${path('M330 510L215 490M330 530L215 540M520 510L635 490M520 530L635 540', 5)}${path('M345 585Q270 700 300 830H550Q580 700 505 585', 8)}${path('M300 800Q170 780 190 660Q200 610 240 630Q225 720 305 730', 8)}${path('M385 830V740M465 830V740', 7)}<rect x="180" y="835" width="490" height="36" rx="18" stroke-width="8"/>${circle(275, 905, 34, 8)}${circle(575, 905, 34, 8)}${circle(275, 905, 11, 6)}${circle(575, 905, 11, 6)}${star(150, 230, 42)}${star(700, 210, 52)}${star(690, 640, 34)}`),
  page(`${path('M425 160Q560 300 560 520V760H290V520Q290 300 425 160Z', 8)}${circle(425, 430, 66, 8)}${circle(425, 430, 44, 6)}${path('M290 590L190 730V840L290 770M560 590L660 730V840L560 770', 8)}${path('M345 760V810H505V760', 8)}${path('M360 815Q330 900 380 960Q395 920 425 1000Q455 920 470 960Q520 900 490 815', 8)}${path('M335 310H515M300 640H550', 6)}${star(150, 250, 46)}${star(700, 330, 56)}${star(140, 560, 32)}${circle(690, 140, 52, 7)}${circle(675, 125, 12, 5)}${circle(708, 155, 9, 5)}`),
];
