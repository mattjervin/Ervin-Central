// Print Station's plumbing: turning a page into a print-ready PNG, the AI drawing requests, and the
// print queue. Views (views/print.js) never talk to Supabase about printing except through here.
//
//   idea → ec_draw → Print Center on the Windows PC (ChatGPT checks the idea and draws it) → ec_drawing → preview
//   any page → PNG made on this phone → ec_print_add → the printer PC picks it up and prints it
//
// The PC only ever gets finished letter-size PNGs, so adding a new sheet never touches it.
// In preview mode (cloud.js) both are pretended here: sample drawings, a pretend printer, no network.

import { rpc, isPreview } from './cloud.js';
import { me } from './data.js';
import { uid } from './util.js';

/** Whose device this is (from their link), so parents can see who printed what. Nobody is asked. */
const who = () => me()?.id || null;
import { W, H, SAMPLES, dotPage, dotGrid } from './sheets.js';

const DPI = 300;
const PX_W = 8.5 * DPI, PX_H = 11 * DPI; // 8.4 MP, inside iPhone's canvas limit

// ---- Pages → pixels ------------------------------------------------------------------------------

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('That picture didn’t load'));
    img.src = src;
  });
}

function whiteCanvas(w = PX_W, h = PX_H) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  return [c, ctx];
}

/**
 * Clean up pixels for a laser printer, in one part of the page.
 *   black    every pixel pure black or white (coloring pages): black toner only, the sharpest lines
 *   lines    the same, but colored lines and letters keep their color (ready-made sheets)
 *   picture  a color picture: only nearly-white paper becomes white, so the background uses no toner
 */
function clean(ctx, mode, x = 0, y = 0, w = PX_W, h = PX_H) {
  const d = ctx.getImageData(x, y, w, h);
  const p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i], g = p[i + 1], b = p[i + 2], lo = Math.min(r, g, b), colored = Math.max(r, g, b) - lo > 24;
    if (mode === 'picture') { if (lo > 240) p[i] = p[i + 1] = p[i + 2] = 255; }
    else if (mode === 'black' || !colored) p[i] = p[i + 1] = p[i + 2] = r * 0.299 + g * 0.587 + b * 0.114 < 150 ? 0 : 255;
    p[i + 3] = 255;
  }
  ctx.putImageData(d, x, y);
}

export const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Paint a picture as big as fits in a box, in the middle of it. */
function fit(ctx, img, x, y, w, h) {
  const k = Math.min(w / img.naturalWidth, h / img.naturalHeight), iw = img.naturalWidth * k, ih = img.naturalHeight * k;
  ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
}

/** A sheet's SVG → a print-ready PNG (Blob). `picture` fills the sheet's spot (or spots): { src, slot, wide, color }. */
export async function sheetPng(svg, picture) {
  const img = await loadImage(svgUrl(svg));
  const [c, ctx] = whiteCanvas();
  ctx.drawImage(img, 0, 0, PX_W, PX_H);
  clean(ctx, 'lines');
  if (picture) {
    const pic = await loadImage(picture.src), u = PX_W / W;
    for (const { x, y, w, h } of [picture.slot].flat()) {
      ctx.save();
      ctx.scale(u, u);
      if (picture.wide) { ctx.translate(W, 0); ctx.rotate(Math.PI / 2); } // the same turn as widePage() in sheets.js
      fit(ctx, pic, x, y, w, h);
      ctx.restore();
      const box = picture.wide ? [W - y - h, x, h, w] : [x, y, w, h];
      clean(ctx, picture.color ? 'picture' : 'black', ...box.map((v) => Math.round(v * u)));
    }
  }
  return finish(c);
}

/** An AI drawing (data URL) → a print-ready PNG, as big as fits inside quarter-inch margins. */
export async function drawingPng(src, color = false) {
  const img = await loadImage(src);
  const dpi = color ? 200 : DPI; // black lines get sharpened at full size; a color picture has no more detail to show
  const w = 8.5 * dpi, h = 11 * dpi, m = dpi / 4;
  const [c, ctx] = whiteCanvas(w, h);
  fit(ctx, img, m, m, w - 2 * m, h - 2 * m);
  clean(ctx, color ? 'picture' : 'black', 0, 0, w, h);
  return finish(c);
}

/** An AI drawing → the dot page SVG: measure how much ink falls on each dot. */
export async function drawingDots(src, level) {
  const img = await loadImage(src);
  const [cols, rows] = dotGrid(level), k = 8, w = cols * k, h = rows * k;
  const [, ctx] = whiteCanvas(w, h);
  fit(ctx, img, 0, 0, w, h);
  const p = ctx.getImageData(0, 0, w, h).data;
  return dotPage((col, row) => {
    let dark = 0;
    for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) if (p[((row * k + y) * w + col * k + x) * 4] < 140) dark++;
    return dark / (k * k);
  }, cols, rows);
}

const MAX_PNG = 5.8e6; // ec_print_add takes 8,000,000 characters of base64

/** Canvas → PNG. A full-color picture can be too big at 300 dots an inch; the drawing itself is only about 135. */
async function finish(c) {
  const png = (from) => new Promise((resolve, reject) => from.toBlob((b) => (b ? resolve(b) : reject(new Error('Couldn’t make the page'))), 'image/png'));
  let blob = await png(c);
  for (const dpi of [200, 150]) {
    if (blob.size <= MAX_PNG) break;
    if (c.width <= 8.5 * dpi) continue;
    const [s, sctx] = whiteCanvas(8.5 * dpi, 11 * dpi);
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(c, 0, 0, s.width, s.height);
    blob = await png(s);
    s.width = s.height = 0;
  }
  c.width = c.height = 0; // iPhones are stingy with canvas memory
  return blob;
}

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1]);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

// ---- Friendly errors -------------------------------------------------------------------------------

const WHY = {
  'draw-limit': 'That’s all the drawings for today. More tomorrow!',
  gone: 'That picture is too old to change. Make a new one!',
  'print-limit': 'That’s all the printing for today. More tomorrow!',
  'not-ready': 'The drawing helper isn’t hooked up yet. The other pages work!',
  asleep: 'The drawing computer is asleep. Try again in a bit.',
  'draw-paused': 'Drawings are turned off right now. The other pages work!',
  'no-printer': 'The printer isn’t hooked up yet. Use “Print from this device” below.',
};
export const explain = (err) => WHY[err?.message] || (err?.status === 404 ? 'This part isn’t hooked up yet.' : navigator.onLine === false ? 'You’re offline. Try again in a bit.' : 'That didn’t work. Try again in a minute.');

/** The database doesn't have this function yet (print_station.sql not applied): say which part is missing. */
const notYet = (why, call) => call.catch((err) => { throw err.status === 404 ? new Error(why) : err; });

function checked(r) {
  if (r && r.ok === false) throw new Error(r.error || 'failed');
  return r;
}

// ---- AI drawings -----------------------------------------------------------------------------------

let fakeDrawings = {};

const FAKE_ANSWERS = {
  words: { title: 'Horse', items: 'SADDLE PONY GALLOP HAY BARN MANE HOOF TROT STABLE CARROT BRIDLE FOAL RIDER FENCE MEADOW APPLE BRUSH TAIL REINS JUMP'.split(' ') },
  fortunes: { title: 'Dragons', items: ['A dragon will share a snack', 'You will ride above the clouds', 'Your roar is getting louder', 'A shiny treasure is near', 'Toast will be extra toasty', 'A baby dragon likes you', 'You are brave and kind', 'Yes! Says the dragon'] },
  story: { title: 'The Hamster Bus', body: 'One {adj} morning our bus driver was a {animal} named Captain {food}. The horn went {sound}! We drove past {place} with {num} {things} on the roof. Everyone was {ing} in their seats. My {body} got stuck to the {color} window. “Next stop, the {thing}!” said the driver. Best ride ever!' },
};

/** Ask for a drawing, a change to one (`from`), or an answer in words; resolves its id. The id is made here, so a retry can't pay twice. */
export async function askForDrawing({ idea, style, detail, shape = 'tall', words = '', from = null }) {
  const id = uid();
  if (isPreview()) { fakeDrawings[id] = { at: Date.now(), n: Object.keys(fakeDrawings).length, color: style === 'color', answer: FAKE_ANSWERS[style] }; return id; }
  checked(await notYet('not-ready', rpc('ec_draw', { p_id: id, p_idea: idea, p_style: style, p_detail: detail, p_shape: shape, p_who: who(), ...(words && { p_words: words }), ...(from && { p_from: from }) })));
  return id;
}

/** { status: 'drawing' | 'ready' | 'no' | 'failed', image?: data URL, answer?, note? }. */
export async function getDrawing(id) {
  if (isPreview()) {
    const f = fakeDrawings[id];
    return !f ? { status: 'failed' } : Date.now() - f.at < 3500 ? { status: 'drawing' } : f.answer ? { status: 'ready', answer: f.answer } : { status: 'ready', image: svgUrl(f.color ? SAMPLES[f.n % SAMPLES.length].replace('stroke="#000"', 'stroke="#7a3fc4"') : SAMPLES[f.n % SAMPLES.length]) };
  }
  const d = await rpc('ec_drawing', { p_id: id });
  if (!d) return { status: 'failed' };
  return { status: d.status, note: d.note, answer: d.answer, image: d.image ? `data:image/png;base64,${d.image}` : null };
}

/** For Parent management: the newest pages and drawings, with whose device asked. */
export const printHistory = () => (isPreview() ? Promise.resolve({ jobs: fakeJobs.map((j) => ({ ...j, status: 'printed', who: who() })), drawings: [] }) : rpc('ec_print_history'));

// ---- Print queue -------------------------------------------------------------------------------------

let fakeJobs = [];

/** Queue a finished page for the printer. */
export async function sendToPrinter({ title, png }) {
  const id = uid();
  if (isPreview()) { fakeJobs.unshift({ id, title, at: Date.now() }); return id; }
  checked(await notYet('no-printer', rpc('ec_print_add', { p_id: id, p_title: title, p_png: await toBase64(png), p_who: who() })));
  return id;
}

/** { online, jobs: [{ id, title, status, at }] } — newest first, the last day. */
export async function printQueue() {
  if (isPreview()) {
    const st = (j) => { const s = Date.now() - j.at; return s < 3000 ? 'waiting' : s < 7000 ? 'printing' : 'printed'; };
    return { online: true, jobs: fakeJobs.slice(0, 6).map((j) => ({ ...j, status: st(j) })) };
  }
  return rpc('ec_print_queue');
}

/** Skip the queue: this phone's own print screen (the printer does AirPrint), or the browser's. */
export async function printHere(png, title) {
  const file = new File([png], `${title.replace(/[^\w -]/g, '') || 'page'}.png`, { type: 'image/png' });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (err) { if (err.name !== 'AbortError') throw err; }
    return;
  }
  const url = URL.createObjectURL(png);
  document.querySelector('.print-only')?.remove();
  const img = await loadImage(url);
  img.className = 'print-only';
  img.alt = '';
  document.body.append(img);
  const done = () => { img.remove(); URL.revokeObjectURL(url); };
  addEventListener('afterprint', done, { once: true });
  window.print();
}

export const PAGE_RATIO = `${W} / ${H}`;
