// Print Station. #/print is the menu: the drawing helper on top, then the ready-made sheets, then what's
// at the printer. #/print/draw is the AI drawing tool (type an idea → preview → Print or Try again) and
// #/print/<sheet> is one ready-made sheet (sheets.js) with its choices, live preview and Print. Some sheets
// have a spot for a picture she describes (`picture` in sheets.js): the same drawing helper, its own job.
//
// Nobody is asked who they are: printing.js notes whose device sent a page, for the parents. What was typed and picked lives in this
// module, not the page, so a repaint (another phone synced, a new minute) never loses it. printing.js does the talking to the drawing helper and the printer.

import { isPreview } from '../cloud.js';
import { card, hero, header, toast } from '../ui.js';
import { SHEETS, sheetById, drawSheet, previewSheet } from '../sheets.js';
import { svgUrl, sheetPng, drawingPng, drawingDots, askForDrawing, getDrawing, sendToPrinter, printQueue, printHere, explain } from '../printing.js';
import { esc } from '../util.js';

export const title = 'Printing';

const IDEAS = ['A unicorn on a skateboard', 'A dinosaur birthday party', 'A cat baking cupcakes', 'A mermaid castle', 'A dragon reading a book', 'A puppy astronaut', 'A treehouse in the clouds', 'A penguin playing soccer'];
const WAITING = ['Sharpening the pencils…', 'Thinking about your idea…', 'Drawing the outlines…', 'Adding the fun parts…', 'Almost there…'];
const GROUPS = ['Draw & color', 'Games', 'Make & write'];

const newSeed = () => Math.floor(Math.random() * 1e9);
// One drawing at a time per place: 'draw' is Color anything, the rest are sheets with a picture spot.
const newJob = (at, more) => ({ at, idea: '', style: 'page', detail: 'simple', shape: 'tall', status: 'idle', id: null, asked: '', made: '', src: null, shown: null, note: '', since: 0, timer: null, ...more });
const draw = newJob('draw');
const jobs = { draw };
const jobOf = (s) => (jobs[s.id] ||= newJob(s.id, { style: 'color', shape: s.picture.shape }));
const sheets = {}; // id → { opts, seed }
let queue = null;
let queueTimer = null;
let busy = false;

const previewNote = () => (isPreview() ? '<p class="pv-note">Preview: drawings are samples and nothing goes to the printer.</p>' : '');
const back = (href, label) => `<a class="back-link" href="${href}"><span aria-hidden="true">←</span> ${esc(label)}</a>`;
const pills = (key, choices, current, set = 'opt') => `<div class="pills ${choices.length > 8 ? 'many' : ''}">${choices.map(([v, l]) => `<button class="choice-pill ${current === v ? 'selected' : ''}" data-${set}="${key}" data-val="${v}" aria-pressed="${current === v}">${esc(l)}</button>`).join('')}</div>`;
const paper = (src, alt) => `<div class="paper"><img src="${esc(src)}" alt="${esc(alt)}"></div>`;
const printButtons = () => `<button class="btn print-btn wide" data-print>🖨️ Print it</button>
  <button class="btn ghost wide" data-here>Print from this device</button>`;

export function render([what] = []) {
  if (what === 'draw') return drawView();
  const sheet = sheetById(what);
  return sheet ? sheetView(sheet) : menuView();
}

// ---- Menu ------------------------------------------------------------------------------------------

function menuView() {
  return `
  ${hero('', 'Print', 'station')}
  ${previewNote()}
  <a class="draw-hero anim-card" href="#/print/draw/page">
    <span class="dh-art" aria-hidden="true">🖍️</span>
    <span class="dh-text"><b>Color anything</b><small>Tell it your idea. Get a page to color, or a picture in full color.</small></span>
  </a>
  ${GROUPS.map((g, i) => `<section class="sheet-group">
    <h2 class="sg-title">${esc(g)}</h2>
    <div class="sheet-grid">${g === 'Draw & color' ? tile('#/print/draw/dots', '🔴', 'Dot picture', 'Your idea, hidden in dots', i) : ''}${SHEETS.filter((s) => s.group === g).map((s) => tile(`#/print/${s.id}`, s.icon, s.title, s.blurb, i)).join('')}</div>
  </section>`).join('')}
  <div id="queue">${queueCard()}</div>`;
}

const tile = (href, icon, name, blurb, i) => `<a class="sheet-tile anim-card" href="${href}" style="--i:${i + 1}"><span class="st-i" aria-hidden="true">${icon}</span><b>${esc(name)}</b><small>${esc(blurb)}</small></a>`;

const STATUS = { waiting: ['⏳', 'Waiting for the printer'], printing: ['🖨️', 'Printing now'], printed: ['✅', 'Printed! Go get it'], failed: ['⚠️', 'Didn’t print. Try it again'] };

function queueCard() {
  if (!queue?.jobs?.length) return '';
  const off = !queue.online && queue.jobs.some((j) => j.status === 'waiting');
  return card(`${header('At the printer')}
    ${off ? '<p class="muted">The printer is resting. Your pages will print when it wakes up.</p>' : ''}
    ${queue.jobs.map((j) => { const [i, l] = STATUS[j.status] || STATUS.waiting; return `<div class="hist"><span class="hist-i" aria-hidden="true">${i}</span><span class="hist-main"><span class="hist-t">${esc(j.title)}</span><span class="hist-s">${l}</span></span></div>`; }).join('')}`);
}

// ---- Color anything -----------------------------------------------------------------------------------

function drawView() {
  const d = draw;
  const dots = d.style === 'dots';
  const head = `${back('#/print', 'Print station')}${hero('', dots ? 'Dot' : 'Color', dots ? 'picture' : 'anything')}${previewNote()}`;
  if (d.status === 'drawing') return `${head}${card(`<div class="drawing"><span class="dr-pencil" aria-hidden="true">✏️</span><b id="wait-line">${esc(waitLine(d))}</b><p class="muted">“${esc(d.asked)}”</p><p class="muted small">This can take a minute or two. You can look around while you wait.</p></div>`)}`;
  if (d.status === 'ready' && d.shown) return `${head}
    ${paper(d.shown, `Drawing of ${d.asked}`)}
    <div class="print-actions">${printButtons()}
      <div class="two-btns"><button class="btn" data-again>🔄 Try again</button><button class="btn" data-new>✏️ New idea</button></div></div>`;
  return `${head}
  ${d.note ? `<p class="print-oops" role="alert">${esc(d.note)}</p>` : ''}
  ${card(`
    <label class="idea-l" for="idea">What should it draw?</label>
    <textarea id="idea" rows="3" maxlength="300" placeholder="A unicorn on a skateboard eating pizza">${esc(d.idea)}</textarea>
    <div class="idea-chips">${IDEAS.map((x) => `<button class="chip-btn" data-idea="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    <span class="opt-l">Kind of page</span>${pills('style', [['page', 'Coloring page'], ['color', '🌈 Full color'], ['dots', 'Dot picture']], d.style)}
    ${d.style !== 'page' ? '' : `<span class="opt-l">How much to color?</span>${pills('detail', [['simple', 'Big & easy'], ['detailed', 'Lots of detail']], d.detail)}`}
    <button class="btn print-btn wide" data-draw>✨ Draw it</button>`)}`;
}

const waitLine = (job) => WAITING[Math.min(WAITING.length - 1, Math.floor((Date.now() - job.since) / 7000))];

async function startDrawing(job, rerender) {
  const idea = job.idea.trim();
  if (idea.length < 3) { toast('Type your idea first ✏️'); document.querySelector('#idea')?.focus(); return; }
  const s = sheetById(job.at);
  const style = s && stateOf(s).opts.ink === 'black' ? 'page' : job.style; // "Just black" means the picture too
  Object.assign(job, { status: 'drawing', asked: idea, made: style, note: '', src: null, shown: null, id: null, since: Date.now() });
  document.activeElement?.blur();
  rerender();
  try {
    job.id = await askForDrawing({ idea, style, detail: job.detail, shape: job.shape });
    poll(job);
  } catch (err) { drawFailed(job, explain(err)); }
}

function drawFailed(job, note) { Object.assign(job, { status: 'idle', note }); repaintIf(job.at); }

/** Keeps going if she wanders off; tells her with a toast when it's done. */
function poll(job) {
  clearTimeout(job.timer);
  const id = job.id;
  job.timer = setTimeout(async () => {
    if (job.id !== id || job.status !== 'drawing') return;
    const line = onPage(job.at) && document.querySelector('#wait-line');
    if (line) line.textContent = waitLine(job);
    let r;
    try { r = await getDrawing(id); } catch { r = { status: 'drawing' }; } // a blip: keep asking
    if (job.id !== id) return;
    if (r.status === 'drawing') { if (Date.now() - job.since > 5 * 60e3) drawFailed(job, 'That took too long. Try again.'); else poll(job); return; }
    if (r.status !== 'ready' || !r.image) { drawFailed(job, r.status === 'no' ? r.note || 'Let’s pick a different idea.' : 'The drawing didn’t come out. Try again.'); return; }
    try {
      const shown = job.made === 'dots' ? svgUrl(await drawingDots(r.image)) : r.image;
      if (job.id !== id) return;
      Object.assign(job, { status: 'ready', src: r.image, shown });
    } catch { drawFailed(job, 'The drawing didn’t come out. Try again.'); return; }
    if (!repaintIf(job.at)) toast('Your drawing is ready! 🖍️');
  }, 1500);
}

// ---- One sheet -----------------------------------------------------------------------------------------

const stateOf = (s) => (sheets[s.id] ||= { opts: Object.fromEntries(s.options.map((o) => [o.key, o.def])), seed: newSeed() });
/** The sheet's picture job, when the choices call for one. */
const pictureOf = (s) => (s.picture?.on(stateOf(s).opts) ? jobOf(s) : null);
const svgOf = (s) => { const st = stateOf(s); return drawSheet(s, { ...st.opts, picture: !!pictureOf(s)?.src }, st.seed); };
const shownOf = (s) => svgUrl(previewSheet(s, svgOf(s)));

/** The page on screen, with her picture laid over its spot. */
function sheetPaper(s) {
  const job = pictureOf(s), [pw, ph] = s.wide ? [1100, 850] : [850, 1100], at = s.picture?.slot;
  const pic = job?.src ? `<img class="slot" src="${esc(job.src)}" alt="${esc(`Drawing of ${job.asked}`)}" style="left:${(at.x / pw) * 100}%;top:${(at.y / ph) * 100}%;width:${(at.w / pw) * 100}%;height:${(at.h / ph) * 100}%">` : '';
  return `<div class="paper"><img src="${esc(shownOf(s))}" alt="${esc(`${s.title} page`)}">${pic}</div>`;
}

/** Describe a picture for this sheet: type it, wait for it, then keep it or change it. */
function pictureBox(s, job) {
  const p = s.picture;
  if (job.status === 'drawing') return `<div class="pic-box"><div class="drawing"><span class="dr-pencil" aria-hidden="true">✏️</span><b id="wait-line">${esc(waitLine(job))}</b><p class="muted">“${esc(job.asked)}”</p><p class="muted small">This can take a minute or two. You can fill in the rest while you wait.</p></div></div>`;
  if (job.status === 'ready') return `<div class="pic-box"><b class="opt-l">Your picture: “${esc(job.asked)}”</b><div class="two-btns"><button class="btn" data-again>🔄 Try again</button><button class="btn" data-new>✏️ New idea</button></div></div>`;
  return `<div class="pic-box">${job.note ? `<p class="print-oops" role="alert">${esc(job.note)}</p>` : ''}
    <label class="idea-l" for="idea">${esc(p.label)}</label>
    <textarea id="idea" rows="2" maxlength="300" placeholder="${esc(p.hint)}">${esc(job.idea)}</textarea>
    <div class="idea-chips">${p.ideas.map((x) => `<button class="chip-btn" data-idea="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    ${stateOf(s).opts.ink === 'black' ? '' : pills('style', [['color', '🌈 Full color'], ['page', '🖍️ I’ll color it']], job.style, 'pic')}
    <button class="btn ok wide" data-draw>✨ Make the picture</button></div>`;
}

function sheetView(s) {
  const st = stateOf(s);
  const fields = s.fields?.(st.opts) || [], job = pictureOf(s);
  return `
  ${back('#/print', 'Print station')}
  <div class="sheet-title-row"><span aria-hidden="true">${s.icon}</span><h1 class="headline">${esc(s.title)}</h1></div>
  ${previewNote()}
  <div class="sheet-page">
    <div class="sheet-opts">
      ${s.options.map((o) => `<div class="opt"><span class="opt-l">${esc(o.label)}</span>${pills(o.key, o.choices, st.opts[o.key])}</div>${s.picture && o.key === s.picture.key && job ? pictureBox(s, job) : ''}`).join('')}
${fields.length ? `<div class="opt fields">${fields.map((f, i) => { const at = `id="f${i}" data-field="${esc(f.key)}" maxlength="${f.max}" placeholder="${esc(f.hint)}" autocomplete="off"`; const v = esc(st.opts[f.key] || ''); return `<div class="field"><label class="opt-l" for="f${i}">${esc(f.label)}</label>${f.long ? `<textarea ${at} rows="2">${v}</textarea>` : `<input type="text" ${at} enterkeyhint="${i < fields.length - 1 ? 'next' : 'done'}" value="${v}">`}</div>`; }).join('')}</div>` : ''}
      ${s.fresh ? '<button class="btn wide" data-fresh>🎲 Make a different one</button>' : ''}
      <div class="print-actions">${printButtons()}</div>
    </div>
    <div class="sheet-show">${sheetPaper(s)}
      ${s.how ? `<div class="how"><b>How to fold it</b><ol>${s.how.map((h) => `<li>${esc(h)}</li>`).join('')}</ol></div>` : ''}</div>
  </div>`;
}

// ---- Events ----------------------------------------------------------------------------------------------

let again = null; // the shell's render(), for repaints that start here (a drawing finished)
const onPage = (what) => new RegExp(`^#/print/${what}(/|$)`).test(location.hash);
function repaintIf(what) {
  if (!onPage(what)) return false;
  const was = document.activeElement?.closest?.('.field') && document.activeElement, id = was?.id, at = was?.selectionStart;
  again?.();
  const box = id && document.getElementById(id); // she was typing: keep her place
  if (box) { box.focus({ preventScroll: true }); box.setSelectionRange?.(at, at); }
  return true;
}

export function mount(root, rerender, [what, arg] = []) {
  again = rerender;
  if (what === 'draw' && arg) { // from the menu: "Dot picture" starts a new one, "Color anything" returns to the last
    if (arg === 'dots' && draw.status !== 'drawing' && draw.style !== 'dots') Object.assign(draw, { style: 'dots', status: 'idle' });
    if (arg === 'page' && draw.status === 'idle' && draw.style === 'dots') draw.style = 'page';
    history.replaceState(history.state, '', '#/print/draw');
    rerender();
    return;
  }
  const sheet = sheetById(what), job = sheet ? sheet.picture && jobOf(sheet) : draw;
  if (!what) watchQueue(root);

  root.addEventListener('input', (e) => {
    if (e.target.id === 'idea') job.idea = e.target.value;
    if (e.target.dataset.field && sheet) {
      stateOf(sheet).opts[e.target.dataset.field] = e.target.value;
      root.querySelector('.paper img').src = shownOf(sheet); // don't repaint the box she's typing in
    }
  });

  root.addEventListener('keydown', (e) => { // Enter goes to the next box, then puts the keyboard away
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT' || !e.target.dataset.field) return;
    e.preventDefault();
    const boxes = [...root.querySelectorAll('input[data-field]')], next = boxes[boxes.indexOf(e.target) + 1];
    if (next) next.focus(); else e.target.blur();
  });

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    if (d.idea) { job.idea = d.idea; root.querySelector('#idea').value = d.idea; }
    else if (d.opt) { if (sheet) stateOf(sheet).opts[d.opt] = d.val; else draw[d.opt] = d.val; rerender(); }
    else if (d.pic) { job[d.pic] = d.val; rerender(); }
    else if ('fresh' in d) { stateOf(sheet).seed = newSeed(); rerender(); }
    else if ('draw' in d) startDrawing(job, rerender);
    else if ('again' in d) { job.idea = job.asked; startDrawing(job, rerender); }
    else if ('new' in d) { Object.assign(job, { status: 'idle', idea: '', note: '', src: null, shown: null }); rerender(); if (!sheet) scrollTo(0, 0); }
    else if ('print' in d || 'here' in d) printPage(b, sheet, 'here' in d);
  });
}

async function printPage(btn, sheet, here) {
  const wait = sheet?.ready?.(stateOf(sheet).opts);
  if (wait) { toast(wait); [...document.querySelectorAll('input[data-field]')].find((x) => !x.value.trim())?.focus(); return; }
  const pic = sheet && pictureOf(sheet);
  if (pic && !pic.src) { toast(pic.status === 'drawing' ? 'Your picture is still being drawn ✏️' : 'Make your picture first ✨'); document.querySelector('#idea')?.focus(); return; }
  if (busy) return; // a double tap prints once
  busy = true;
  const was = btn.textContent;
  btn.disabled = true;
  btn.textContent = here ? 'Getting it ready…' : 'Sending…';
  try {
    const name = sheet ? sheet.title : draw.asked.slice(0, 60);
    const png = sheet ? await sheetPng(svgOf(sheet), pic && { src: pic.src, slot: sheet.picture.slot, wide: sheet.wide, color: pic.made === 'color' }) : draw.made === 'dots' ? await sheetPng(decodeURIComponent(draw.shown.split(',').slice(1).join(','))) : await drawingPng(draw.src, draw.made === 'color');
    if (here) await printHere(png, name);
    else {
      await sendToPrinter({ title: name, png });
      toast(isPreview() ? '🖨️ Preview: pretending to print' : '🖨️ Sent to the printer!');
    }
  } catch (err) { console.error(err); toast(esc(explain(err)), 'var(--amber)'); }
  busy = false;
  btn.disabled = false;
  btn.textContent = was;
}

/** The printer card, while the menu is on screen. Checks often only while something is on its way. */
function watchQueue(root) {
  clearTimeout(queueTimer);
  const go = async () => {
    if (!root.isConnected) return;
    if (document.visibilityState === 'visible') {
      try { queue = await printQueue(); } catch { queue = null; } // not set up, or offline: no card
      const el = root.querySelector('#queue');
      if (el) { const html = queueCard(); if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; } }
    }
    const moving = queue?.jobs?.some((j) => j.status === 'waiting' || j.status === 'printing');
    queueTimer = setTimeout(go, moving ? 3000 : 20000);
  };
  go();
}
