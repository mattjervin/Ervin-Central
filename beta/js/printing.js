// Print Station's plumbing: turning a page into a black-and-white PNG, the AI drawing requests, and the
// print queue. Views (views/print.js) never talk to Supabase about printing except through here.
//
//   idea → ec_draw → Print Center on the Windows PC (ChatGPT checks the idea and draws it) → ec_drawing → preview
//   any page → PNG made on this phone → ec_print_add → the printer PC picks it up and prints it
//
// The PC only ever gets finished letter-size PNGs, so adding a new sheet never touches it.
// In preview mode (cloud.js) both are pretended here: sample drawings, a pretend printer, no network.

import { rpc, isPreview } from './cloud.js';
import { uid } from './util.js';
import { W, H, DOT_COLS, DOT_ROWS, SAMPLES, dotPage } from './sheets.js';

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

/** Every pixel pure black or pure white: a color laser prints it with black toner only. */
function toBlackAndWhite(ctx, w, h) {
  const d = ctx.getImageData(0, 0, w, h);
  const p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    const v = p[i] * 0.299 + p[i + 1] * 0.587 + p[i + 2] * 0.114 < 150 ? 0 : 255;
    p[i] = p[i + 1] = p[i + 2] = v;
    p[i + 3] = 255;
  }
  ctx.putImageData(d, 0, 0);
}

export const svgUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** A sheet's SVG → a print-ready PNG (Blob). */
export async function sheetPng(svg) {
  const img = await loadImage(svgUrl(svg));
  const [c, ctx] = whiteCanvas();
  ctx.drawImage(img, 0, 0, PX_W, PX_H);
  return finish(c, ctx);
}

/** An AI drawing (data URL) → a print-ready PNG, as big as fits inside half-inch margins. */
export async function drawingPng(src) {
  const img = await loadImage(src);
  const [c, ctx] = whiteCanvas();
  const m = DPI / 2;
  const k = Math.min((PX_W - 2 * m) / img.naturalWidth, (PX_H - 2 * m) / img.naturalHeight);
  const w = img.naturalWidth * k, h = img.naturalHeight * k;
  ctx.drawImage(img, (PX_W - w) / 2, (PX_H - h) / 2, w, h);
  return finish(c, ctx);
}

/** An AI drawing → the dot page SVG: measure how much ink falls on each dot. */
export async function drawingDots(src) {
  const img = await loadImage(src);
  const k = 8, w = DOT_COLS * k, h = DOT_ROWS * k;
  const [, ctx] = whiteCanvas(w, h);
  const f = Math.min(w / img.naturalWidth, h / img.naturalHeight);
  const iw = img.naturalWidth * f, ih = img.naturalHeight * f;
  ctx.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih);
  const p = ctx.getImageData(0, 0, w, h).data;
  return dotPage((col, row) => {
    let dark = 0;
    for (let y = 0; y < k; y++) for (let x = 0; x < k; x++) if (p[((row * k + y) * w + col * k + x) * 4] < 140) dark++;
    return dark / (k * k);
  });
}

function finish(c, ctx) {
  toBlackAndWhite(ctx, c.width, c.height);
  return new Promise((resolve, reject) => c.toBlob((b) => {
    c.width = c.height = 0; // iPhones are stingy with canvas memory
    b ? resolve(b) : reject(new Error('Couldn’t make the page'));
  }, 'image/png'));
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

/** Ask for a drawing; resolves its id. The id is made here, so a retry can't pay for two pictures. */
export async function askForDrawing({ idea, style, detail }) {
  const id = uid();
  if (isPreview()) { fakeDrawings[id] = { at: Date.now(), n: Object.keys(fakeDrawings).length }; return id; }
  checked(await notYet('not-ready', rpc('ec_draw', { p_id: id, p_idea: idea, p_style: style, p_detail: detail })));
  return id;
}

/** { status: 'drawing' | 'ready' | 'no' | 'failed', image?: data URL, note? }. */
export async function getDrawing(id) {
  if (isPreview()) {
    const f = fakeDrawings[id];
    return !f ? { status: 'failed' } : Date.now() - f.at < 3500 ? { status: 'drawing' } : { status: 'ready', image: svgUrl(SAMPLES[f.n % SAMPLES.length]) };
  }
  const d = await rpc('ec_drawing', { p_id: id });
  if (!d) return { status: 'failed' };
  return { status: d.status, note: d.note, image: d.image ? `data:image/png;base64,${d.image}` : null };
}

// ---- Print queue -------------------------------------------------------------------------------------

let fakeJobs = [];

/** Queue a finished page for the printer. */
export async function sendToPrinter({ title, png }) {
  const id = uid();
  if (isPreview()) { fakeJobs.unshift({ id, title, at: Date.now() }); return id; }
  checked(await notYet('no-printer', rpc('ec_print_add', { p_id: id, p_title: title, p_png: await toBase64(png) })));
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
