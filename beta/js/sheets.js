// Print Station's printable sheets, drawn in code: each one is a letter page (8.5 × 11 in) as an SVG
// string, 100 units to the inch, black on white. No AI, no network — they work the moment the page
// opens. Pure functions (no DOM), so tests/sheets.test.mjs can check them.
//
// To add a sheet: write make(opts, rnd) and add it to SHEETS. `options` become choice pills,
// `text` a typing box. `fresh: true` means every "New one" is different (it draws from `rnd`, seeded,
// so what's on screen is exactly what prints).

import { esc } from './util.js';

export const W = 850;
export const H = 1100;
const M = 55; // margin: more than any home printer needs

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
const text = (x, y, s, size = 28, { anchor = 'middle', weight = 700, extra = '' } = {}) =>
  `<text x="${n(x)}" y="${n(y)}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="#000" stroke="none" ${extra}>${esc(s)}</text>`;

/** Wrap a page's body as a full SVG document. */
const page = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}"><rect width="${W}" height="${H}" fill="#fff"/><g fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;

/** "Title ........ Name ______" across the top. Returns [svg, y where the page starts]. */
function heading(title, { name = true } = {}) {
  return [`${text(M, 98, title, 40, { anchor: 'start' })}${name ? text(560, 98, 'Name', 22, { anchor: 'end', weight: 400 }) + line(572, 100, W - M, 100, 2) : ''}`, 130];
}

// ---- Comic -------------------------------------------------------------------------------------

const COMIC = {
  // rows of relative panel widths
  four: [[1, 1], [1, 1]],
  six: [[1, 1], [1, 1], [1, 1]],
  mixed: [[1.7, 1], [1], [1, 1.7]],
  strip: [[1], [1], [1]],
};

function comic({ layout = 'six', bubbles = 'yes' }, rnd) {
  const gap = 18;
  const rows = COMIC[layout] || COMIC.six;
  let out = text(M, 88, 'Title', 22, { anchor: 'start', weight: 400 }) + line(M + 62, 92, 560, 92, 3)
    + text(575, 88, 'By', 22, { anchor: 'start', weight: 400 }) + line(610, 92, W - M, 92, 3);
  const top = 118, h = (H - M - top - gap * (rows.length - 1)) / rows.length;
  rows.forEach((row, r) => {
    const sum = row.reduce((a, b) => a + b, 0);
    let x = M;
    const y = top + r * (h + gap);
    row.forEach((part, c) => {
      const w = ((W - 2 * M - gap * (row.length - 1)) * part) / sum;
      out += rect(x, y, w, h, 6, 6);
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

function ticTacToe({ size = 'six' }) {
  const [cols, rows] = { one: [1, 1], six: [2, 3], twelve: [3, 4] }[size] || [2, 3];
  const [head, top] = heading('Tic-Tac-Toe', { name: false });
  let out = head + text(W - M, 98, 'X wins ____   O wins ____', 22, { anchor: 'end', weight: 400 });
  const cw = (W - 2 * M) / cols, ch = (H - M - top) / rows;
  const s = Math.min(cw, ch) * (size === 'one' ? 0.96 : 0.8);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = M + c * cw + (cw - s) / 2, y = top + r * ch + (ch - s) / 2, k = s / 3;
    const sw = size === 'twelve' ? 5 : 7;
    for (const i of [1, 2]) out += line(x + i * k, y, x + i * k, y + s, sw) + line(x, y + i * k, x + s, y + i * k, sw);
  }
  return page(out);
}

function dotsAndBoxes({ size = 'medium' }) {
  const step = { big: 92, medium: 66, small: 46 }[size] || 66;
  const [head, top] = heading('Dots & Boxes', { name: false });
  const cols = Math.floor((W - 2 * M) / step), rows = Math.floor((H - top - 130) / step);
  const x0 = (W - cols * step) / 2, y0 = top + 18;
  let out = head;
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) out += circle(x0 + c * step, y0 + r * step, 5.5, 0, '#000');
  out += text(W / 2, H - 78, 'Take turns drawing one line. Finish a box, put your letter in it and go again!', 19, { weight: 400 })
    + text(W / 2, H - 42, 'Player 1 ______________   boxes ____        Player 2 ______________   boxes ____', 19, { weight: 400 });
  return page(out);
}

/** Every cell reachable, exactly one way through (depth-first carving). Walls: [right, down] per cell. */
export function carveMaze(cols, rows, rnd) {
  const right = Array.from({ length: rows }, () => Array(cols).fill(true));
  const down = Array.from({ length: rows }, () => Array(cols).fill(true));
  const seen = Array.from({ length: rows }, () => Array(cols).fill(false));
  const stack = [[0, 0]];
  seen[0][0] = true;
  while (stack.length) {
    const [c, r] = stack[stack.length - 1];
    const next = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dc, dr]) => [c + dc, r + dr])
      .filter(([x, y]) => x >= 0 && y >= 0 && x < cols && y < rows && !seen[y][x]);
    if (!next.length) { stack.pop(); continue; }
    const [x, y] = next[Math.floor(rnd() * next.length)];
    if (x !== c) right[r][Math.min(x, c)] = false; else down[Math.min(y, r)][c] = false;
    seen[y][x] = true;
    stack.push([x, y]);
  }
  return { right, down };
}

function maze({ level = 'medium' }, rnd) {
  const cols = { easy: 9, medium: 15, hard: 25 }[level] || 15;
  const [head, top] = heading('Maze');
  const s = (W - 2 * M) / cols, rows = Math.floor((H - top - 95) / s);
  const y0 = top + 40, sw = level === 'hard' ? 4 : 6;
  const { right, down } = carveMaze(cols, rows, rnd);
  let out = head + text(M + s / 2, y0 - 12, 'START', 20, { anchor: level === 'easy' ? 'middle' : 'start' })
    + text(W - M - (level === 'easy' ? s / 2 : 0), y0 + rows * s + 28, 'FINISH', 20, { anchor: level === 'easy' ? 'middle' : 'end' });
  // Outside walls, with gaps for the way in (top left) and out (bottom right).
  out += line(M + s, y0, W - M, y0, sw) + line(M, y0, M, y0 + rows * s, sw)
    + line(M, y0 + rows * s, W - M - s, y0 + rows * s, sw) + line(W - M, y0, W - M, y0 + rows * s, sw);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = M + c * s, y = y0 + r * s;
    if (c < cols - 1 && right[r][c]) out += line(x + s, y, x + s, y + s, sw);
    if (r < rows - 1 && down[r][c]) out += line(x, y + s, x + s, y + s, sw);
  }
  return page(out);
}

// ---- Word search -------------------------------------------------------------------------------

const WORDS = {
  animals: ['HORSE', 'PANDA', 'KITTEN', 'DOLPHIN', 'TURTLE', 'RABBIT', 'PENGUIN', 'BUTTERFLY', 'GIRAFFE', 'OTTER'],
  winter: ['SNOWMAN', 'MITTENS', 'SLED', 'COCOA', 'ICICLE', 'SCARF', 'PENGUIN', 'SKATES', 'BLIZZARD', 'IGLOO'],
  sweets: ['COOKIE', 'CUPCAKE', 'SPRINKLES', 'BROWNIE', 'DONUT', 'CANDY', 'SUNDAE', 'FUDGE', 'LOLLIPOP', 'PIE'],
  space: ['ROCKET', 'PLANET', 'COMET', 'SATURN', 'ASTRONAUT', 'GALAXY', 'MOON', 'STARS', 'ORBIT', 'ALIEN'],
};
const DIRS = { easy: [[1, 0], [0, 1]], hard: [[1, 0], [0, 1], [1, 1], [1, -1], [-1, 0], [0, -1], [-1, -1], [-1, 1]] };

/** What she typed → up to 12 words, letters only, 3–12 long. */
export function cleanWords(s) {
  const list = String(s || '').toUpperCase().split(/[\s,;]+/).map((w) => w.replace(/[^A-Z]/g, '')).filter((w) => w.length >= 3 && w.length <= 12);
  return [...new Set(list)].slice(0, 12);
}

/** Hide the words in a grid that grows until they all fit. Fillers have no vowels, so no surprise words. */
export function buildWordSearch(words, rnd, dirs = DIRS.easy, min = 11) {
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

function wordSearch({ theme = 'animals', level = 'easy', words = '' }, rnd) {
  const mine = theme === 'mine' ? cleanWords(words) : [];
  const list = mine.length ? mine : WORDS[theme] || WORDS.animals;
  const { size, grid } = buildWordSearch(list, rnd, DIRS[level] || DIRS.easy);
  const [head, top] = heading('Word Search');
  const box = 720, s = box / size, x0 = (W - box) / 2;
  let out = head + rect(x0 - 8, top, box + 16, box + 8, 14, 4);
  grid.forEach((row, r) => row.forEach((l, c) => { out += text(x0 + (c + 0.5) * s, top + 4 + (r + 0.72) * s, l, n(s * 0.62), { extra: 'font-family="Menlo,Consolas,Courier New,monospace"' }); }));
  const cols = 3;
  list.forEach((w, i) => { out += text(x0 + 6 + (i % cols) * (box / cols), top + box + 54 + Math.floor(i / cols) * 40, `☐ ${w}`, 24, { anchor: 'start', weight: 400 }); });
  return page(out);
}

// ---- Coloring without AI -----------------------------------------------------------------------

function mandala({ petals = '8' }, rnd) {
  const k = Number(petals) || 8, cx = W / 2, cy = 560;
  const [head] = heading('Mandala');
  const at = (r, a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
  const R = [44, 105, 175, 245, 310, 365];
  let out = head + circle(cx, cy, R[0], 4) + circle(cx, cy, R[0] * 0.5, 3);
  for (let i = 1; i < R.length; i++) {
    const r0 = R[i - 1], r1 = R[i], count = i < 2 ? k : k * 2, kind = Math.floor(rnd() * 4), turn = rnd() < 0.5 ? 0.5 : 0;
    out += circle(cx, cy, r1, 4);
    for (let j = 0; j < count; j++) {
      const a = ((j + turn) * 2 * Math.PI) / count, half = Math.PI / count;
      const [x0, y0] = at(r0, a), [x1, y1] = at(r1, a), mid = (r0 + r1) / 2;
      const petal = (s, rr) => { const [lx, ly] = at(mid, a - half * s), [rx, ry] = at(mid, a + half * s); const [tx, ty] = at(rr, a); return path(`M${n(x0)} ${n(y0)}Q${n(lx)} ${n(ly)} ${n(tx)} ${n(ty)}Q${n(rx)} ${n(ry)} ${n(x0)} ${n(y0)}`); };
      if (kind === 0) out += petal(1.7, r1) + petal(0.7, mid + (r1 - r0) * 0.2);
      else if (kind === 1) { const [ax, ay] = at(r0, a - half), [bx, by] = at(r0, a + half); out += path(`M${n(ax)} ${n(ay)}L${n(x1)} ${n(y1)}L${n(bx)} ${n(by)}`); const [px, py] = at(r0 + (r1 - r0) * 0.38, a); out += circle(px, py, Math.min(11, r0 * half * 0.35)); }
      else if (kind === 2) { const [px, py] = at(mid, a); const rr = Math.min((r1 - r0) * 0.38, mid * half * 0.8); out += circle(px, py, rr) + circle(px, py, rr * 0.45); }
      else { const [ax, ay] = at(r1, a - half), [bx, by] = at(r1, a + half); out += path(`M${n(ax)} ${n(ay)}Q${n(x0)} ${n(y0)} ${n(bx)} ${n(by)}`) + line(x0, y0, x1, y1); }
    }
  }
  return page(out);
}

// ---- Crafts ------------------------------------------------------------------------------------

const FORTUNES = ['A fun surprise is coming!', 'Give someone a big hug today', 'You will laugh until it hurts', 'Your next snack will be yummy', 'A friend is thinking about you', 'Try something brand new', 'You will have a silly dream', 'Yes! Definitely yes!'];

/** Cootie catcher. In units of a quarter page side, centre (0,0): corner squares are the outside flaps
 *  (colors), the triangles beside them hold the numbers, and the middle square holds the fortunes. */
function fortuneTeller({ fill = 'ready' }) {
  const S = 740, u = S / 4, cx = W / 2, cy = 165 + S / 2;
  const P = (x, y) => [cx + x * u, cy + y * u];
  const seg = (a, b, w = 2, dash = '') => line(...P(...a), ...P(...b), w, dash);
  const fold = 'stroke-dasharray="8 7"';
  const [head] = heading('Fortune Teller', { name: false });
  let out = head + rect(cx - S / 2, cy - S / 2, S, S, 0, 5);
  out += seg([-2, 0], [0, -2], 2, fold) + seg([0, -2], [2, 0], 2, fold) + seg([2, 0], [0, 2], 2, fold) + seg([0, 2], [-2, 0], 2, fold);
  for (const s of [-1, 1]) out += seg([s, -2], [s, 2], 2, fold) + seg([-2, s], [2, s], 2, fold);
  out += seg([-1, -1], [1, 1]) + seg([-1, 1], [1, -1]) + seg([0, -1], [0, 1]) + seg([-1, 0], [1, 0]);
  let num = 1;
  for (let q = 0; q < 4; q++) {
    out += `<g transform="rotate(${q * 90} ${cx} ${cy})">`;
    // The bottom side, turned four times.
    const [sx, sy] = P(1.5, 1.5);
    out += circle(sx, sy, u * 0.3) + text(sx, sy + 6, 'color', 17, { weight: 400 });
    for (const side of [-1, 1]) {
      const [nx, ny] = P(side * 0.68, 1.72);
      out += text(nx, ny + 12, num, 38);
      const [fx, fy] = P(side * 0.37, 0.77);
      const words = fill === 'ready' ? wrap(FORTUNES[num - 1], 12) : [];
      words.forEach((l, i) => { out += text(fx, fy + i * 15 - (words.length - 2) * 8, l, 12.5, { weight: 400 }); });
      num++;
    }
    out += '</g>';
  }
  const how = ['1. Cut out the square. Put the drawing face down and fold all 4 corners to the middle.', '2. Flip it over. Fold the 4 new corners to the middle.', '3. Fold it in half both ways, then slide your fingers under the 4 color flaps.'];
  how.forEach((l, i) => { out += text(M, 965 + i * 32, l, 18.5, { anchor: 'start', weight: 400 }); });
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

const heart = (x, y, s) => path(`M${n(x)} ${n(y + s * 0.8)}C${n(x - s * 1.5)} ${n(y - s * 0.2)} ${n(x - s * 0.7)} ${n(y - s)} ${n(x)} ${n(y - s * 0.3)}C${n(x + s * 0.7)} ${n(y - s)} ${n(x + s * 1.5)} ${n(y - s * 0.2)} ${n(x)} ${n(y + s * 0.8)}Z`);
const star = (x, y, s) => path(`M${Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? s * 0.42 : s, a = (i * Math.PI) / 5; return `${n(x + r * Math.sin(a))} ${n(y - r * Math.cos(a))}`; }).join('L')}Z`);
const flower = (x, y, s) => Array.from({ length: 6 }, (_, i) => circle(x + s * 0.62 * Math.sin((i * Math.PI) / 3), y - s * 0.62 * Math.cos((i * Math.PI) / 3), s * 0.36)).join('') + circle(x, y, s * 0.3, 3, '#fff');

function bookmarks(_, rnd) {
  const [head] = heading('Bookmarks', { name: false });
  const w = 165, gap = 26, top = 135, h = 880, x0 = (W - (w * 4 + gap * 3)) / 2;
  const shapes = [heart, star, flower];
  let out = head + text(W - M, 98, 'Color, cut out, read!', 22, { anchor: 'end', weight: 400 });
  for (let b = 0; b < 4; b++) {
    const x = x0 + b * (w + gap), first = Math.floor(rnd() * 3);
    out += rect(x, top, w, h, 16, 4) + circle(x + w / 2, top + 34, 11);
    if (b === 3) { // one to design herself
      out += rect(x + 14, top + 62, w - 28, h - 150, 10, 2) + text(x + w / 2, top + h - 52, 'design', 20, { weight: 400 }) + text(x + w / 2, top + h - 28, 'your own', 20, { weight: 400 });
      continue;
    }
    for (let i = 0; i < 8; i++) {
      const y = top + 108 + i * 98, s = 30 + rnd() * 12, dx = (rnd() - 0.5) * 34;
      out += shapes[(first + i + (rnd() < 0.3 ? 1 : 0)) % 3](x + w / 2 + dx, y, s) + circle(x + 26 + rnd() * 10, y + 46, 5) + circle(x + w - 30 + rnd() * 8, y + 40, 6);
    }
  }
  return page(out);
}

// ---- Paper -------------------------------------------------------------------------------------

function storyPaper({ kind = 'picture', lines = 'big' }) {
  const [head, top] = heading('My Story');
  const step = lines === 'big' ? 74 : 44;
  let out = head, y = top + 6;
  if (kind === 'picture') { out += rect(M, y, W - 2 * M, 400, 14, 4); y += 400; }
  for (y += step; y <= H - M; y += step) {
    out += line(M, y, W - M, y, 2.5);
    if (lines === 'big') out += line(M, y - 25, W - M, y - 25, 1.5, 'stroke-dasharray="9 9"') + line(M, y - 50, W - M, y - 50, 1.5);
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
    return rect(x, y, w, h, 14, 4) + text(x + 18, y + 38, d, 26, { anchor: 'start' }) + rules;
  }).join('');
  return page(head + out);
}

// ---- The list ----------------------------------------------------------------------------------

export const SHEETS = [
  { id: 'comic', icon: '💥', title: 'Comic page', blurb: 'Panels ready for your story', group: 'Draw & color', make: comic, fresh: true, options: [
    { key: 'layout', label: 'Panels', def: 'six', choices: [['four', '4'], ['six', '6'], ['mixed', 'Mixed'], ['strip', '3 wide']] },
    { key: 'bubbles', label: 'Speech bubbles', def: 'yes', choices: [['yes', 'Yes'], ['no', 'No']] }] },
  { id: 'mandala', icon: '🌸', title: 'Mandala', blurb: 'A new pattern every time', group: 'Draw & color', make: mandala, fresh: true, options: [
    { key: 'petals', label: 'Petals', def: '8', choices: [['6', '6'], ['8', '8'], ['12', '12']] }] },
  { id: 'tictactoe', icon: '⭕', title: 'Tic-tac-toe', blurb: 'Boards for two players', group: 'Games', make: ticTacToe, options: [
    { key: 'size', label: 'Boards', def: 'six', choices: [['one', '1 giant'], ['six', '6'], ['twelve', '12']] }] },
  { id: 'dots', icon: '🔵', title: 'Dots & boxes', blurb: 'Connect dots, steal boxes', group: 'Games', make: dotsAndBoxes, options: [
    { key: 'size', label: 'Boxes', def: 'medium', choices: [['big', 'Big'], ['medium', 'Medium'], ['small', 'Tiny']] }] },
  { id: 'maze', icon: '🌀', title: 'Maze', blurb: 'A new maze every time', group: 'Games', make: maze, fresh: true, options: [
    { key: 'level', label: 'How hard?', def: 'medium', choices: [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']] }] },
  { id: 'words', icon: '🔎', title: 'Word search', blurb: 'Pick a theme or your own words', group: 'Games', make: wordSearch, fresh: true,
    text: { key: 'words', when: ['theme', 'mine'], label: 'Your words (3 to 12 letters each)', hint: 'pizza, puppy, soccer' }, options: [
      { key: 'theme', label: 'Words', def: 'animals', choices: [['animals', 'Animals'], ['winter', 'Winter'], ['sweets', 'Sweets'], ['space', 'Space'], ['mine', 'My words']] },
      { key: 'level', label: 'How hard?', def: 'easy', choices: [['easy', 'Easy'], ['hard', 'Diagonal & backwards']] }] },
  { id: 'fortune', icon: '🔮', title: 'Fortune teller', blurb: 'Cut, fold and ask it', group: 'Make & write', make: fortuneTeller, options: [
    { key: 'fill', label: 'Fortunes', def: 'ready', choices: [['ready', 'Filled in'], ['blank', 'Write my own']] }] },
  { id: 'bookmarks', icon: '🔖', title: 'Bookmarks', blurb: 'Four to color and cut out', group: 'Make & write', make: bookmarks, fresh: true, options: [] },
  { id: 'story', icon: '📝', title: 'Story paper', blurb: 'Lines, with room for a picture', group: 'Make & write', make: storyPaper, options: [
    { key: 'kind', label: 'Page', def: 'picture', choices: [['picture', 'Picture + lines'], ['lines', 'Just lines']] },
    { key: 'lines', label: 'Lines', def: 'big', choices: [['big', 'Big'], ['small', 'Small']] }] },
  { id: 'week', icon: '🗓️', title: 'My week', blurb: 'Plan all seven days', group: 'Make & write', make: weekPlan, options: [] },
];

export const sheetById = (id) => SHEETS.find((s) => s.id === id);

/** Draw a sheet as SVG text. The same options and seed always give the same page. */
export function drawSheet(sheet, opts = {}, seed = 1) {
  const full = Object.fromEntries(sheet.options.map((o) => [o.key, o.def]));
  return sheet.make({ ...full, ...opts }, seeded(seed));
}

/**
 * A dot picture: the drawing as a grid of circles. Dots on the picture get a thick ring and the rest a
 * thin one, so coloring the thick ones makes the picture appear. `ink(col, row)` is 0–1, how dark the
 * drawing is there.
 */
export const DOT_COLS = 44;
export const DOT_ROWS = 54;
export function dotPage(ink) {
  const s = (W - 2 * M) / DOT_COLS, top = 90;
  let out = '';
  for (let r = 0; r < DOT_ROWS; r++) for (let c = 0; c < DOT_COLS; c++) {
    const on = ink(c, r) > 0.2;
    out += circle(M + (c + 0.5) * s, top + (r + 0.5) * s, s * (on ? 0.36 : 0.32), on ? 3.4 : 0.8);
  }
  return page(out + text(W / 2, 66, 'Color the thick circles to find the picture!', 24, { weight: 400 }));
}

/** Two built-in line drawings, used only by preview mode in place of the AI. */
export const SAMPLES = [
  page(`${path('M300 420L275 250L375 330Q425 312 475 330L575 250L550 420Q590 520 510 580Q425 625 340 580Q260 520 300 420Z', 8)}${circle(365, 450, 24, 7)}${circle(485, 450, 24, 7)}${circle(369, 454, 8, 0, '#000')}${circle(489, 454, 8, 0, '#000')}${path('M405 505H445L425 527ZM425 527V545Q400 570 380 550M425 545Q450 570 470 550', 6)}${path('M330 510L215 490M330 530L215 540M520 510L635 490M520 530L635 540', 5)}${path('M345 585Q270 700 300 830H550Q580 700 505 585', 8)}${path('M300 800Q170 780 190 660Q200 610 240 630Q225 720 305 730', 8)}${path('M385 830V740M465 830V740', 7)}<rect x="180" y="835" width="490" height="36" rx="18" stroke-width="8"/>${circle(275, 905, 34, 8)}${circle(575, 905, 34, 8)}${circle(275, 905, 11, 6)}${circle(575, 905, 11, 6)}${star(150, 230, 42)}${star(700, 210, 52)}${star(690, 640, 34)}`),
  page(`${path('M425 160Q560 300 560 520V760H290V520Q290 300 425 160Z', 8)}${circle(425, 430, 66, 8)}${circle(425, 430, 44, 6)}${path('M290 590L190 730V840L290 770M560 590L660 730V840L560 770', 8)}${path('M345 760V810H505V760', 8)}${path('M360 815Q330 900 380 960Q395 920 425 1000Q455 920 470 960Q520 900 490 815', 8)}${path('M335 310H515M300 640H550', 6)}${star(150, 250, 46)}${star(700, 330, 56)}${star(140, 560, 32)}${circle(690, 140, 52, 7)}${circle(675, 125, 12, 5)}${circle(708, 155, 9, 5)}`),
];
