// Print Station. #/print is the menu: "Color anything" and the ready-made sheets, then what's at the
// printer. #/print/draw is the AI drawing tool (type an idea → preview → print it, change it or redo it) and
// #/print/<sheet> is one ready-made sheet (sheets.js) with its choices, live preview and Print. Some sheets
// have a part she can ask for (`picture` in sheets.js: a drawing, or words for a word search, story or
// fortunes): the same helper, its own job.
//
// Nobody is asked who they are: printing.js notes whose device sent a page, for the parents. What was typed and picked lives in this
// module, not the page, so a repaint (another phone synced, a new minute) never loses it. printing.js does the talking to the drawing helper and the printer.

import { isPreview } from '../cloud.js';
import { card, hero, header, toast } from '../ui.js';
import { SHEETS, LEVELS, sheetById, drawSheet, previewSheet, cleanAnswer } from '../sheets.js';
import { svgUrl, sheetPng, drawingPng, drawingDots, askForDrawing, getDrawing, sendToPrinter, printQueue, printHere, explain } from '../printing.js';
import { esc } from '../util.js';

export const title = 'Printing';

const IDEAS = ['A unicorn on a skateboard', 'A dinosaur birthday party', 'A cat baking cupcakes', 'A mermaid castle', 'A dragon reading a book', 'A puppy astronaut', 'A treehouse in the clouds', 'A penguin playing soccer'];
const WAITING = ['Sharpening the pencils…', 'Thinking about your idea…', 'Drawing the outlines…', 'Adding the fun parts…', 'Almost there…'];
const WRITING = ['Thinking about your idea…', 'Picking the best words…', 'Almost there…'];
const CHANGES = { page: ['Add more to color', 'Make it simpler', 'Add a funny hat', 'Put it outside'], color: ['Make it sillier', 'Make it brighter', 'Add a funny hat', 'Make it nighttime'], dots: ['Make it bigger', 'Make it simpler'] };
const GROUPS = ['Draw & color', 'Games', 'Make & write'];

const newSeed = () => Math.floor(Math.random() * 1e9);
// One drawing at a time per place: 'draw' is Color anything, the rest are sheets with a picture spot.
// `past` keeps the pictures before this one, so a change (or a new idea) can be undone.
const newJob = (at, more) => ({ at, idea: '', words: '', change: '', style: 'page', detail: 'medium', shape: 'tall', status: 'idle', id: null, asked: '', wait: '', made: '', src: null, shown: null, answer: null, note: '', since: 0, timer: null, past: [], ...more });
const draw = newJob('draw', { detail: 'easy', poster: false });
const jobs = { draw };
const jobOf = (s) => (jobs[s.id] ||= newJob(s.id, { style: s.picture.style || 'color', shape: s.picture.shape }));
const shot = ({ id, asked, made, detail, src, shown, answer, poster }) => ({ id, asked, made, detail, src, shown, answer, poster });
const keep = (job) => { if (job.status === 'ready') job.past = [...job.past.slice(-4), shot(job)]; };
const goBack = (job) => Object.assign(job, job.past.pop(), { status: 'ready', note: '', change: '' });
const sheets = {}; // id → { opts, seed }
let queue = null;
let queueTimer = null;
let busy = false;

const previewNote = () => (isPreview() ? '<p class="pv-note">Preview: drawings are samples and nothing goes to the printer.</p>' : '');
const back = (href, label) => `<a class="back-link" href="${href}"><span aria-hidden="true">←</span> ${esc(label)}</a>`;
const pills = (key, choices, current, set = 'opt') => `<div class="pills ${choices.length > 8 ? 'many' : choices.length === 4 && choices.every(([, l]) => l.length < 8) ? 'four' : ''}">${choices.map(([v, l]) => `<button class="choice-pill ${current === v ? 'selected' : ''}" data-${set}="${key}" data-val="${v}" aria-pressed="${current === v}">${esc(l)}</button>`).join('')}</div>`;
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
  ${GROUPS.map((g, i) => `<section class="sheet-group">
    <h2 class="sg-title">${esc(g)}</h2>
    <div class="sheet-grid">${g === 'Draw & color' ? tile('#/print/draw/page', '🖍️', 'Color anything', 'Tell it any idea, and get a page to color or a picture in full color', i, 'wide') + tile('#/print/draw/poster', '🪧', 'Poster', 'Big words and a picture', i) + tile('#/print/draw/dots', '🔴', 'Dot picture', 'Your idea, hidden in dots', i) : ''}${SHEETS.filter((s) => s.group === g).map((s) => tile(`#/print/${s.id}`, s.icon, s.title, s.blurb, i)).join('')}</div>
  </section>`).join('')}
  <div id="queue">${queueCard()}</div>`;
}

const tile = (href, icon, name, blurb, i, cls = '') => `<a class="sheet-tile ${cls} anim-card" href="${href}" style="--i:${i + 1}"><span class="st-i" aria-hidden="true">${icon}</span><b>${esc(name)}</b><small>${esc(blurb)}</small></a>`;

const STATUS = { waiting: ['⏳', 'Waiting for the printer'], printing: ['🖨️', 'Printing now'], printed: ['✅', 'Printed! Go get it'], failed: ['⚠️', 'Didn’t print. Try it again'] };

function queueCard() {
  if (!queue?.jobs?.length) return '';
  const off = !queue.online && queue.jobs.some((j) => j.status === 'waiting');
  return card(`${header('At the printer')}
    ${off ? '<p class="muted">The printer is resting. Your pages will print when it wakes up.</p>' : ''}
    ${queue.jobs.map((j) => { const [i, l] = STATUS[j.status] || STATUS.waiting; return `<div class="hist"><span class="hist-i" aria-hidden="true">${i}</span><span class="hist-main"><span class="hist-t">${esc(j.title)}</span><span class="hist-s">${l}</span></span></div>`; }).join('')}`);
}

// ---- Color anything -----------------------------------------------------------------------------------

const levels = (job, set) => `<span class="opt-l">Level</span>${pills('detail', LEVELS, job.detail, set)}`;
const oops = (job) => (job.note ? `<p class="print-oops" role="alert">${esc(job.note)}</p>` : '');
const waiting = (job, more) => `<div class="drawing"><span class="dr-pencil" aria-hidden="true">✏️</span><b id="wait-line">${esc(waitLine(job))}</b><p class="muted">“${esc(job.wait)}”</p><p class="muted small">${more}</p></div>`;
const backButton = (job, label) => (job.past.length ? `<button class="btn ghost wide" data-undo>↩️ ${label}</button>` : '');

/** Under a finished picture: change a little, do it over, or start with a new idea. */
const changeBox = (job) => `<div class="pic-box">
    <label class="idea-l" for="change">Want to change something?</label>
    <textarea id="change" rows="2" maxlength="200" placeholder="Make the dragon purple and add a cake">${esc(job.change)}</textarea>
    <div class="idea-chips">${(CHANGES[job.made] || CHANGES.page).map((x) => `<button class="chip-btn" data-tweak="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    <button class="btn ok wide" data-change>✨ Change it</button>
    <div class="two-btns"><button class="btn" data-again>🔄 Try again</button><button class="btn" data-new>✏️ New idea</button></div>
    ${backButton(job, 'Go back to the one before')}</div>`;

function drawView() {
  const d = draw, dots = d.style === 'dots';
  const head = `${back('#/print', 'Print station')}${hero('', d.poster ? 'Make a' : dots ? 'Dot' : 'Color', d.poster ? 'poster' : dots ? 'picture' : 'anything')}${previewNote()}`;
  if (d.status === 'drawing') return `${head}${card(waiting(d, 'This can take a minute or two. You can look around while you wait.'))}`;
  if (d.status === 'ready' && d.shown) return `${head}${oops(d)}
    ${paper(d.shown, `Drawing of ${d.asked}`)}
    <div class="print-actions">${printButtons()}</div>
    ${changeBox(d)}`;
  const words = dots ? '' : `<label class="${d.poster ? 'idea-l' : 'opt-l'}" for="words">${d.poster ? 'What should it say?' : 'Words in the picture (if you want some)'}</label>
    <div class="field"><input type="text" id="words" maxlength="60" autocomplete="off" enterkeyhint="${d.poster ? 'next' : 'done'}" placeholder="${d.poster ? 'Lemonade 50¢' : 'Happy Birthday!'}" value="${esc(d.words)}"></div>`;
  return `${head}${oops(d)}
  ${card(`${d.poster ? words : ''}
    <label class="idea-l" for="idea">${d.poster ? 'What should be on it?' : 'What should it draw?'}</label>
    <textarea id="idea" rows="3" maxlength="300" placeholder="${d.poster ? 'A smiling lemon with sunglasses' : 'A unicorn on a skateboard eating pizza'}">${esc(d.idea)}</textarea>
    <div class="idea-chips">${IDEAS.map((x) => `<button class="chip-btn" data-idea="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    <span class="opt-l">Kind of page</span>${pills('style', [['page', 'Coloring page'], ['color', '🌈 Full color'], ...(d.poster ? [] : [['dots', 'Dot picture']])], d.style)}
    ${levels(d)}
    ${d.poster ? '' : words}
    <button class="btn print-btn wide" data-draw>✨ Draw it</button>
    ${backButton(d, 'Back to my picture')}`)}`;
}

const waitLine = (job) => { const l = job.made in CHANGES ? WAITING : WRITING; return l[Math.min(l.length - 1, Math.floor((Date.now() - job.since) / 7000))]; };

/** Ask for a picture (or words). With `change`, the finished picture gets redrawn with just that different. */
async function startDrawing(job, rerender, change = '') {
  const idea = change || job.idea.trim();
  if (idea.length < 3) { toast(job.style in CHANGES ? 'Type your idea first ✏️' : 'Tell it what to write about ✏️'); document.querySelector('#idea')?.focus(); return; }
  if (job.poster && !change && !job.words.trim()) { toast('Type the words for your poster ✏️'); document.querySelector('#words')?.focus(); return; }
  const s = sheetById(job.at), opts = s && stateOf(s).opts, w = s?.picture.words;
  const style = change ? job.made : job.style in CHANGES && opts?.ink === 'black' ? 'page' : job.style; // "Just black" means the picture too
  const words = change || style === 'dots' ? '' : w ? (opts[w.key] || '').trim() || w.def(opts) : s ? '' : job.words.trim();
  const from = change ? job.id : null;
  const had = job.status === 'ready';
  keep(job);
  Object.assign(job, { status: 'drawing', had, asked: change ? job.asked : idea, wait: idea, made: style, note: '', src: null, shown: null, answer: null, id: null, since: Date.now() });
  document.activeElement?.blur();
  rerender();
  if (!s) scrollTo(0, 0);
  try {
    job.id = await askForDrawing({ idea, style, detail: job.detail, shape: job.shape, words, from });
    poll(job);
  } catch (err) { drawFailed(job, explain(err)); }
}

/** It didn't work: say why, and put back the picture she had, if she started from one. */
function drawFailed(job, note) {
  const { change } = job;
  if (job.had && job.past.length) Object.assign(goBack(job), { note, change }); else Object.assign(job, { status: 'idle', note });
  repaintIf(job.at);
}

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
    const text = !(job.made in CHANGES), answer = text && r.status === 'ready' ? cleanAnswer(job.made, r.answer) : null;
    if (r.status !== 'ready' || !(text ? answer : r.image)) { drawFailed(job, r.status === 'no' ? r.note || 'Let’s pick a different idea.' : 'The drawing didn’t come out. Try again.'); return; }
    try {
      const shown = job.made === 'dots' ? svgUrl(await drawingDots(r.image, job.detail)) : r.image;
      if (job.id !== id) return;
      if (job.made === 'story') { const o = stateOf(sheetById(job.at)).opts; for (const k of Object.keys(o)) if (/^ask\d/.test(k)) delete o[k]; } // the old story's words
      Object.assign(job, { status: 'ready', src: text ? null : r.image, shown, answer, change: '' });
    } catch { drawFailed(job, 'The drawing didn’t come out. Try again.'); return; }
    if (!repaintIf(job.at)) toast(text ? 'Your page is ready! ✨' : 'Your drawing is ready! 🖍️');
  }, 1500);
}

// ---- One sheet -----------------------------------------------------------------------------------------

const stateOf = (s) => (sheets[s.id] ||= { opts: Object.fromEntries(s.options.map((o) => [o.key, o.def])), seed: newSeed() });
/** The sheet's picture job, when the choices call for one. */
const pictureOf = (s) => (s.picture?.on(stateOf(s).opts) ? jobOf(s) : null);
const optsOf = (s) => { const job = pictureOf(s); return { ...stateOf(s).opts, picture: !!job?.src, answer: job?.answer }; };
const svgOf = (s) => drawSheet(s, optsOf(s), stateOf(s).seed);
const shownOf = (s) => svgUrl(previewSheet(s, svgOf(s)));

/** The page on screen, with her picture laid over its spot (or spots). */
function sheetPaper(s) {
  const job = pictureOf(s), [pw, ph] = s.wide ? [1100, 850] : [850, 1100];
  const pics = job?.src ? [s.picture.slot].flat().map((at) => `<img class="slot" src="${esc(job.src)}" alt="${esc(`Drawing of ${job.asked}`)}" style="left:${(at.x / pw) * 100}%;top:${(at.y / ph) * 100}%;width:${(at.w / pw) * 100}%;height:${(at.h / ph) * 100}%">`).join('') : '';
  return `<div class="paper"><img src="${esc(shownOf(s))}" alt="${esc(`${s.title} page`)}">${pics}</div>`;
}

/** Ask for this sheet's picture or words: type it, wait for it, then keep it, change it or start over. */
function pictureBox(s, job) {
  const p = s.picture, text = !!p.style, o = stateOf(s).opts, w = p.words;
  if (job.status === 'drawing') return `<div class="pic-box">${waiting(job, text ? 'This takes a few seconds.' : 'This can take a minute or two. You can fill in the rest while you wait.')}</div>`;
  if (job.status === 'ready' && !text) return `${oops(job)}<b class="opt-l">Your picture: “${esc(job.asked)}”</b>${changeBox(job)}`;
  if (job.status === 'ready') return `<div class="pic-box">${oops(job)}<b class="opt-l">All about: “${esc(job.asked)}”</b><div class="two-btns"><button class="btn" data-again>${p.again}</button><button class="btn" data-new>✏️ New idea</button></div>${backButton(job, 'Go back to the one before')}</div>`;
  return `<div class="pic-box">${oops(job)}
    <label class="idea-l" for="idea">${esc(p.label)}</label>
    <textarea id="idea" rows="2" maxlength="300" placeholder="${esc(p.hint)}">${esc(job.idea)}</textarea>
    <div class="idea-chips">${p.ideas.map((x) => `<button class="chip-btn" data-idea="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    ${w ? `<div class="field"><label class="opt-l" for="pw">${esc(w.label)}</label><input type="text" id="pw" data-field="${esc(w.key)}" maxlength="${w.max}" placeholder="${esc(w.hint(o))}" autocomplete="off" enterkeyhint="done" value="${esc(o[w.key] || '')}"></div>` : ''}
    ${text ? '' : `${o.ink === 'black' ? '' : pills('style', [['color', '🌈 Full color'], ['page', '🖍️ I’ll color it']], job.style, 'pic')}${levels(job, 'pic')}`}
    <button class="btn ok wide" data-draw>${p.button || '✨ Make the picture'}</button>
    ${backButton(job, text ? 'Back to the one I had' : 'Back to my picture')}</div>`;
}

function sheetView(s) {
  const st = stateOf(s);
  const fields = s.fields?.(optsOf(s)) || [], job = pictureOf(s);
  return `
  ${back('#/print', 'Print station')}
  <div class="sheet-title-row"><span aria-hidden="true">${s.icon}</span><h1 class="headline">${esc(s.title)}</h1></div>
  ${previewNote()}
  <div class="sheet-page">
    <div class="sheet-opts">
      ${s.options.filter((o) => !o.on || o.on(st.opts)).map((o) => `<div class="opt"><span class="opt-l">${esc(o.label)}</span>${pills(o.key, o.choices, st.opts[o.key])}</div>${s.picture && o.key === s.picture.key && job ? pictureBox(s, job) : ''}`).join('')}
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
  if (what === 'draw' && arg) { // from the menu: the same tool, set up for a coloring page, a poster or a dot picture
    const kind = draw.poster ? 'poster' : draw.style === 'dots' ? 'dots' : 'page';
    if (draw.status !== 'drawing' && arg !== kind) {
      keep(draw);
      Object.assign(draw, { status: 'idle', idea: '', words: '', note: '', poster: arg === 'poster', style: { dots: 'dots', poster: 'color' }[arg] || 'page' });
    }
    history.replaceState(history.state, '', '#/print/draw');
    rerender();
    return;
  }
  const sheet = sheetById(what), job = sheet ? sheet.picture && jobOf(sheet) : draw;
  if (!what) watchQueue(root);

  root.addEventListener('input', (e) => {
    if (['idea', 'words', 'change'].includes(e.target.id)) job[e.target.id] = e.target.value;
    if (e.target.dataset.field && sheet) {
      stateOf(sheet).opts[e.target.dataset.field] = e.target.value;
      root.querySelector('.paper img').src = shownOf(sheet); // don't repaint the box she's typing in
    }
  });

  root.addEventListener('keydown', (e) => { // Enter goes to the next box, then puts the keyboard away
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    if (e.target.id === 'words' && draw.poster) { root.querySelector('#idea').focus(); return; }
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
    else if (d.tweak) { const box = root.querySelector('#change'); job.change = box.value = [box.value.trim(), d.tweak].filter(Boolean).join('. ').slice(0, 200); }
    else if ('change' in d) { const say = job.change.trim(); if (say.length < 3) { toast('Tell it what to change ✏️'); root.querySelector('#change').focus(); } else startDrawing(job, rerender, say); }
    else if ('undo' in d) { goBack(job); rerender(); }
    else if ('new' in d) { // the old idea stays in the box, picked, so she can fix it or just type over it
      keep(job);
      Object.assign(job, { status: 'idle', idea: job.asked, note: '', src: null, shown: null, answer: null, change: '' });
      rerender();
      if (!sheet) scrollTo(0, 0);
      const box = document.querySelector('#idea');
      box?.focus({ preventScroll: true });
      box?.select();
    }
    else if ('print' in d || 'here' in d) printPage(b, sheet, 'here' in d);
  });
}

async function printPage(btn, sheet, here) {
  const wait = sheet?.ready?.(optsOf(sheet));
  if (wait) { toast(wait); [...document.querySelectorAll('input[data-field]')].find((x) => !x.value.trim())?.focus(); return; }
  const job = sheet && pictureOf(sheet), pic = job && !sheet.picture.style ? job : null;
  if (job && !job.src && !job.answer) { toast(job.status === 'drawing' ? 'Hang on, it’s still being made ✏️' : pic ? 'Make your picture first ✨' : 'Tell it your idea first ✨'); document.querySelector('#idea')?.focus(); return; }
  if (busy) return; // a double tap prints once
  busy = true;
  const was = btn.textContent;
  btn.disabled = true;
  btn.textContent = here ? 'Getting it ready…' : 'Sending…';
  try {
    const name = sheet ? sheet.title : draw.asked.slice(0, 60);
    const png = pic && sheet.picture.full ? await drawingPng(pic.src, pic.made === 'color') : sheet ? await sheetPng(svgOf(sheet), pic && { src: pic.src, slot: sheet.picture.slot, wide: sheet.wide, color: pic.made === 'color' }) : draw.made === 'dots' ? await sheetPng(decodeURIComponent(draw.shown.split(',').slice(1).join(','))) : await drawingPng(draw.src, draw.made === 'color');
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
