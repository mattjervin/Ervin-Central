// The admin window. The program (server.go) holds everything; this draws it and sends changes back.
const $ = (s, el = document) => el.querySelector(s);
const main = $('#main');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let S = null;        // GET /api/state
let C = null;        // GET /api/cloud: limits, today, drawings, jobs
let cloudWhy = '';
let busy = '';       // the button being worked on
let idea = 'a friendly dragon eating spaghetti';
let testNote = '';
let testAt = 0;
let drawnAs = '';
let saved = '';       // the form that just went through; other unsaved typing stays put

async function api(path, body) {
  const res = await fetch(`/api/${path}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Print-Center': '1' }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || 'That didn’t work.'), { closed: res.status === 401 });
  return out;
}

let toastT;
function toast(text, bad = false) {
  const t = $('#toast');
  t.textContent = text; t.className = `toast show${bad ? ' err' : ''}`;
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), bad ? 6000 : 3000);
}

const when = (t) => {
  const d = new Date(t), today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString('en-US', today ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
const money = (n) => `$${n.toFixed(2)}`;
const btn = (act, label, cls = '', extra = '') => `<button class="btn ${cls}" data-act="${act}" ${busy ? 'disabled' : ''} ${extra}>${busy === act ? 'Working…' : label}</button>`;
const sw = (key, on, label, small = '') => `<label class="switch"><span>${label}${small ? `<small>${small}</small>` : ''}</span><input type="checkbox" role="switch" data-set="${key}" ${on ? 'checked' : ''}></label>`;
const words = (k, label, hint = '') => `<label class="f">${label}<textarea name="${k}" maxlength="2000" rows="${k === 'promptPage' || k === 'promptDots' ? 4 : 3}" placeholder="${hint}">${esc(S.chatgpt.prompts[k])}</textarea></label>`;
const hero = (html, lede) => `<div class="hero"><h1>${html}</h1><p class="lede">${lede}</p></div>`;

// ---- Pages ----------------------------------------------------------------------------------------------

const steps = () => [
  { done: S.cloud.connected, title: 'Connect to Ervin Central', text: 'Use your parent code.', to: 'settings' },
  { done: !!S.printer.name && S.printer.proven, title: 'Pick the printer', text: 'Then print a test page.', to: 'printer' },
  { done: S.chatgpt.hasKey, title: 'Add your ChatGPT key', text: 'It makes the drawings.', to: 'chatgpt' },
];

function status(what, good, big, text, to, action) {
  return `<section class="card status" style="--c:var(--${good === true ? 'acc' : good === null ? 'amber' : 'red'})"><p class="what">${what}</p><p class="big">${big}</p><p class="muted">${text}</p><a class="btn" href="#${to}">${action}</a></section>`;
}

const PAGES = {
  home() {
    const todo = steps(), left = todo.filter((s) => !s.done).length;
    const { cloud, printer, chatgpt } = S;
    const good = !left && cloud.ok && !printer.problem && !chatgpt.problem && !printer.paused;
    const head = left ? hero('Let’s get <em>set up</em>', `${left === 3 ? 'Three quick steps' : left === 2 ? 'Two steps to go' : 'One step to go'}, then Print Station runs by itself.`)
      : good ? hero('All <em>ready</em>', 'Pages and drawings are handled as they come in. You can close this window; it keeps working.')
        : hero('Needs a <em>look</em>', 'Something below is stopping pages or drawings.');
    const cards = left ? `<section class="card span"><h2>Setup</h2><ol class="steps">${todo.map((s, i) => `<li class="${s.done ? 'done' : ''}"><span class="n">${s.done ? '✓' : i + 1}</span><span><b>${s.title}</b><br><span class="muted">${s.done ? 'Done' : s.text}</span></span>${s.done ? '' : `<a class="btn ok" href="#${s.to}">Set up</a>`}</li>`).join('')}</ol></section>` : '';
    const st = `<div class="grid three span">
      ${cloud.connected ? status('Ervin Central', cloud.ok, cloud.ok ? 'Connected' : 'Not reachable', cloud.ok ? 'Checking for new pages every few seconds.' : esc(cap(cloud.error || 'Checking…')), 'settings', 'Connection') : status('Ervin Central', null, 'Not connected', 'Nothing comes in until you connect.', 'settings', 'Connect')}
      ${status('Printer', printer.problem ? (printer.name ? false : null) : printer.paused ? null : true, printer.busy ? 'Printing' : printer.problem ? (printer.name ? 'Not ready' : 'Not picked') : printer.paused ? 'Paused' : 'Ready', esc(printer.problem || (printer.paused ? 'Pages wait until you turn it back on.' : printer.busy || printer.name)), 'printer', 'Printer')}
      ${status('ChatGPT', chatgpt.problem ? (chatgpt.hasKey && !chatgpt.paused ? false : null) : true, chatgpt.busy ? 'Drawing' : !chatgpt.hasKey ? 'No key' : chatgpt.paused ? 'Paused' : chatgpt.problem ? 'Stopped' : 'Ready', esc(chatgpt.problem || chatgpt.lastError || `${chatgpt.month.drawings} drawing${chatgpt.month.drawings === 1 ? '' : 's'} this month, about ${money(chatgpt.month.dollars)}.`), 'chatgpt', 'ChatGPT')}
    </div>`;
    const waiting = C ? C.jobs.filter((j) => j.status === 'waiting') : [];
    const today = C ? `<section class="card span"><h2>Today</h2><div class="grid">
      ${meter('Drawings', C.today.draws, C.limits.draws)}${meter('Printed pages', C.today.prints, C.limits.prints)}</div>
      ${waiting.length ? `<p class="warn">${waiting.length} page${waiting.length === 1 ? ' is' : 's are'} waiting to print.</p>` : ''}</section>` : '';
    return `${head}<div class="grid">${cards}${st}${today}</div>`;
  },

  chatgpt() {
    const g = S.chatgpt, used = g.cap ? Math.min(100, g.month.dollars / g.cap * 100) : 100;
    return `${hero('ChatGPT <em>drawings</em>', 'ChatGPT checks that each idea is right for kids, then draws it. Your key stays on this PC, locked to your Windows sign-in.')}
    <div class="grid">
      <section class="card span"><h2>Your OpenAI key</h2>
        ${g.hasKey ? `<div class="row"><p class="grow">Key ending in <b>${esc(g.tail)}</b> is saved.</p>${btn('forget-key', 'Remove', 'danger')}</div>` : `<p class="muted">Make one at <b>platform.openai.com</b> under API keys. This account is separate from a ChatGPT subscription and needs its own credit. Set a monthly limit there too.</p>`}
        ${g.lastError ? `<p class="bad">${esc(g.lastError)}</p>` : ''}
        <form class="row" data-form="key"><label class="f grow">${g.hasKey ? 'Replace it' : 'Paste the key'}<input type="password" name="key" placeholder="sk-…" autocomplete="off" spellcheck="false"></label>${btn('key', 'Check and save', 'ok', 'style="align-self:flex-end"')}</form>
      </section>
      <section class="card"><h2>Spending</h2>
        <p><b>${money(g.month.dollars)}</b> of ${money(g.cap)} this month, ${g.month.drawings} drawing${g.month.drawings === 1 ? '' : 's'}</p>
        <div class="bar"><i class="${used >= 100 ? 'full' : ''}" style="width:${used}%"></i></div>
        <form class="row" data-form="cap"><label class="f">Stop at (dollars a month)<input class="short" type="number" name="cap" min="0" max="500" step="1" value="${g.cap}"></label>${btn('cap', 'Save', '', 'style="align-self:flex-end"')}</form>
        <p class="muted">Counted on this PC from what OpenAI reports. Its billing page has the exact amount.</p>
        ${sw('pauseDraw', !g.paused, 'Make drawings', 'Off: the girls see that drawings are turned off.')}
      </section>
      <section class="card"><h2>Picture settings</h2>
        <div>Quality</div><div class="pills">${[['low', 'Draft'], ['medium', 'Good'], ['high', 'Best']].map(([v, l]) => `<button class="pill" data-pick="quality" data-v="${v}" aria-pressed="${g.quality === v}">${l}</button>`).join('')}</div>
        <p class="muted">Good is plenty for coloring pages. Best costs more and takes longer.</p>
        <label class="f">Picture model<select data-set="model">${g.models.map((m) => `<option ${m === g.model ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>
        <p class="muted">Flare is the quick one. Sunburst is OpenAI’s more detailed one.</p>
      </section>
      <section class="card span"><h2>Drawing instructions</h2>
        <p class="muted">What ChatGPT is told along with each idea. A change counts from the next drawing. What isn’t right for kids is built in and can’t be changed here.</p>
        <form class="words" data-form="prompts">
          ${words('promptPage', 'Every coloring page')}
          <div class="grid">${words('promptSimple', 'Added for Easy')}${words('promptMedium', 'Added for Medium')}${words('promptDetailed', 'Added for Hard')}${words('promptExpert', 'Added for Expert')}</div>
          ${words('promptColor', 'Full-color pictures')}
          ${words('promptDots', 'Dot pictures')}
          ${words('ideaNotes', 'Extra notes for rewording ideas', 'Optional. Example: animals should always look friendly.')}
          <div class="row">${btn('prompts', 'Save', 'ok')}<button class="btn" type="button" data-act="prompts-reset" ${busy ? 'disabled' : ''}>Back to the originals</button></div>
        </form>
      </section>
      <section class="card span"><h2>Names to keep private</h2>
        <p class="muted">Print Center swaps these for “a kid” before an idea is sent to ChatGPT. Add the girls’ names and nicknames, separated by commas.</p>
        <form class="row" data-form="names"><label class="f grow"><input type="text" name="names" aria-label="Names to keep private" value="${esc(g.names.join(', '))}" placeholder="First names, nicknames, last name" autocomplete="off"></label>${btn('names', 'Save')}</form>
      </section>
      <section class="card span"><h2>Try it</h2><div class="split"><div>
        <form data-form="try" class="row"><label class="f grow">Idea<input type="text" name="idea" maxlength="300" value="${esc(idea)}"></label>${btn('try', 'Draw it', 'ok', `style="align-self:flex-end" ${g.hasKey ? '' : 'disabled'}`)}</form>
        <p class="muted">${busy === 'try' ? 'ChatGPT is drawing. This can take a minute or two.' : 'A real drawing, so it costs a few cents. The girls don’t see it.'}</p>
        ${testNote ? `<p class="warn">Turned down. A girl would see: “${esc(testNote)}”</p>` : ''}
        ${g.hasTest && S.printer.name ? `<div>${btn('print-try', 'Print this one')}</div>` : ''}</div>
        ${g.hasTest ? `<img class="sheet" src="/api/test-drawing?${testAt}" alt="The test drawing">` : ''}</div>
      </section>
    </div>`;
  },

  printer() {
    const p = S.printer;
    return `${hero('The <em>printer</em>', 'Pages print in black, one per sheet, on letter paper.')}
    <div class="grid">
      <section class="card"><h2>Which printer</h2>
        ${p.list?.length ? `<label class="f">Printer<select data-set="printer"><option value="">Pick one</option>${p.list.map((x) => `<option value="${esc(x.name)}" ${x.name === p.name ? 'selected' : ''}>${esc(x.name)}${x.default ? ' (default)' : ''}</option>`).join('')}</select></label>` : '<p class="warn">Windows has no printers yet. Add it in Windows Settings under Printers &amp; scanners, and it’ll show up here.</p>'}
        ${p.name ? (p.problem ? `<p class="bad">${esc(p.problem)}</p>` : '<p>Windows says it’s ready.</p>') : ''}
        <div>${btn('test-page', 'Print a test page', 'ok', p.name ? '' : 'disabled')}</div>
        <p class="muted">The frame on the test page should be the same distance from every edge of the paper.</p>
      </section>
      <section class="card"><h2>Printing</h2>
        ${sw('pausePrint', !p.paused, 'Print pages', 'Off: pages wait in line until you turn it back on.')}
        ${C ? limits() : `<p class="muted">Daily limits show up here once this PC is connected.</p>`}
      </section>
    </div>`;
  },

  activity() {
    const byline = (who) => (who ? `<small>${esc(cap(who))}’s device</small>` : '');
    const names = { waiting: ['Waiting', 'amber'], printing: ['Printing', 'blue'], printed: ['Printed', 'acc'], failed: ['Didn’t print', 'red'], drawing: ['Drawing', 'blue'], ready: ['Drawn', 'acc'], no: ['Turned down', 'amber'] };
    const tag = (s, failed) => `<span class="tag" style="--c:var(--${names[s]?.[1]})">${s === 'failed' && failed ? failed : names[s]?.[0]}</span>`;
    const none = `<p class="muted">${esc(S.cloud.connected ? cloudWhy || 'Nothing yet.' : 'Connect to Ervin Central to see this.')}</p>`;
    return `${hero('What’s been <em>happening</em>', 'Names here are whose device asked. ChatGPT never sees them.')}
    <div class="grid">
      <section class="card"><h2>Pages</h2>${C?.jobs.length ? `<div class="list">${C.jobs.map((j) => `<div class="item"><span class="t">${esc(j.title)}${byline(j.who)}${j.error ? `<small>${esc(j.error)}</small>` : ''}</span>${tag(j.status, j.error === 'Canceled' ? 'Canceled' : '')}${j.status === 'waiting' ? `<button class="btn" data-act="cancel" data-id="${esc(j.id)}">Cancel</button>` : `<time>${when(j.at)}</time>`}</div>`).join('')}</div>` : none}</section>
      <section class="card"><h2>Drawings</h2>${C?.drawings.length ? `<div class="list">${C.drawings.map((d) => `<div class="item"><span class="t">${esc(d.idea)}${byline(d.who)}${d.note ? `<small>${esc(d.note)}</small>` : ''}</span>${tag(d.status, 'Didn’t work')}${d.hasImage ? `<button class="btn" data-act="look" data-id="${esc(d.id)}" data-idea="${esc(d.idea)}">See it</button>` : `<time>${when(d.at)}</time>`}</div>`).join('')}</div>` : none}</section>
      <section class="card span"><h2>This PC’s log</h2><div class="log">${[...S.log].reverse().map((l) => `<div><time>${when(l.at)}</time>${esc(l.text)}</div>`).join('')}</div></section>
    </div>`;
  },

  settings() {
    const c = S.cloud;
    return `${hero('Set<em>tings</em>', `Print Center ${esc(S.version)} on ${esc(S.pc)}. It updates itself, and these settings can be changed from your Mac too.`)}
    <div class="grid">
      <section class="card"><h2>Ervin Central</h2>
        ${c.connected ? `<p>${c.ok ? 'This PC is connected.' : `<span class="bad">${esc(cap(c.error || 'Checking the connection…'))}</span>`}</p>` : ''}
        ${c.connected && !/disconnected/.test(c.error) ? `<div>${btn('disconnect', 'Disconnect', 'danger')}</div>` : `<form class="row" data-form="connect"><label class="f">Dad’s or Mom’s code<input class="pin" type="password" inputmode="numeric" name="pin" maxlength="4" autocomplete="off"></label>${btn('connect', 'Connect', 'ok', 'style="align-self:flex-end"')}</form>
        <p class="muted">The same code that opens Parent management. It isn’t saved. Connecting a new PC turns the old one off.</p>`}
      </section>
      <section class="card"><h2>This PC</h2>
        ${sw('autostart', S.settings.autostart, 'Start with Windows', 'Starts by itself after a restart, once you sign in.')}
        ${sw('keepAwake', S.settings.keepAwake, 'Keep this PC awake', 'The screen can still turn off.')}
      </section>
      <section class="card span"><h2>Stop or remove</h2>
        <p class="muted">Closing this window doesn’t stop anything. Print Center keeps running from its icon by the clock.</p>
        <div class="row">${btn('quit', 'Quit Print Center')}${btn('uninstall', 'Remove from this PC', 'danger')}</div>
      </section>
    </div>`;
  },
};

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const meter = (label, n, max) => `<div><p style="margin-bottom:8px"><b>${n}</b> of ${max} ${label.toLowerCase()}</p><div class="bar"><i class="${n >= max ? 'full' : ''}" style="width:${max ? Math.min(100, n / max * 100) : 100}%"></i></div></div>`;
const limits = () => `<form class="row" data-form="limits"><label class="f">Drawings a day<input class="short" type="number" name="draws" min="0" max="200" value="${C.limits.draws}"></label><label class="f">Pages a day<input class="short" type="number" name="prints" min="0" max="500" value="${C.limits.prints}"></label>${btn('limits', 'Save', '', 'style="align-self:flex-end"')}</form><p class="muted">For the whole family together. They start over at midnight.</p>`;

const route = () => (PAGES[location.hash.slice(1)] ? location.hash.slice(1) : 'home');

/** Redraw, unless nothing changed or someone is typing (then wait for the next look). */
function render(force = false) {
  if (!S) return;
  const r = route(), html = PAGES[r]();
  const typing = main.contains(document.activeElement) && document.activeElement.matches('input:not([type=checkbox]), select, textarea');
  if (!force && (html === drawnAs || typing)) return;
  const arrived = main.dataset.route !== r;
  const kept = {};
  if (!arrived) main.querySelectorAll('form input, form textarea').forEach((i) => { if (i.value !== i.defaultValue && i.form.dataset.form !== saved) kept[i.form.dataset.form + i.name] = i.value; });
  main.classList.toggle('settled', !arrived);
  main.dataset.route = r;
  main.innerHTML = drawnAs = html;
  saved = '';
  main.querySelectorAll('form input, form textarea').forEach((i) => { const v = kept[i.form.dataset.form + i.name]; if (v !== undefined) i.value = v; });
  document.querySelectorAll('#tabs a').forEach((a) => { const on = a.hash === `#${r}`; a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
  $('#pc').textContent = S.test ? 'Test copy' : S.pc;
  if (arrived) scrollTo(0, 0);
}

// ---- Pages made here: the canvas becomes a letter-size PNG, and the program prints it --------------------

async function sheet(paint) {
  const c = document.createElement('canvas');
  c.width = 2550; c.height = 3300;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 2550, 3300); g.fillStyle = g.strokeStyle = '#000';
  await paint(g);
  return c.toDataURL('image/png').split(',')[1];
}
const loadImg = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

const testPage = () => sheet(async (g) => {
  await Promise.allSettled([document.fonts.load('800 180px Cinzel'), document.fonts.load('600 64px Inter')]);
  g.lineWidth = 9; g.strokeRect(75, 75, 2400, 3150);
  g.textAlign = 'center';
  g.font = '800 190px Cinzel, Georgia, serif'; g.fillText('Ervin Central', 1275, 760);
  g.font = '600 74px Inter, "Segoe UI", sans-serif'; g.fillText('The printer works!', 1275, 920);
  g.lineWidth = 14; g.lineJoin = 'round';
  const hex = (x, y, r) => { g.beginPath(); for (let i = 0; i < 6; i++) g.lineTo(x + r * Math.sin(i * Math.PI / 3), y - r * Math.cos(i * Math.PI / 3)); g.closePath(); g.stroke(); };
  const HUES = ['#e0262e', '#f07c00', '#f2b200', '#12994a', '#1467d3', '#7a3fc4'];
  const s = 230; hex(1275, 1700, s);
  for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + Math.PI / 6; g.strokeStyle = HUES[i]; hex(1275 + Math.sin(a) * s * 1.732, 1700 - Math.cos(a) * s * 1.732, s); }
  g.strokeStyle = '#000';
  [2, 4, 8, 14, 22].forEach((w, i) => { g.lineWidth = w; g.beginPath(); g.moveTo(500, 2560 + i * 60); g.lineTo(2050, 2560 + i * 60); g.stroke(); });
  g.font = '600 52px Inter, "Segoe UI", sans-serif'; g.fillText('The frame should be a quarter inch from every edge.', 1275, 3080);
});

const testDrawing = () => sheet(async (g) => {
  const img = await loadImg(`/api/test-drawing?${testAt}`);
  const k = Math.min(2400 / img.width, 3150 / img.height), w = img.width * k, h = img.height * k;
  g.imageSmoothingQuality = 'high'; g.drawImage(img, (2550 - w) / 2, (3300 - h) / 2, w, h);
});

// ---- Doing things ---------------------------------------------------------------------------------------

const ACTS = {
  connect: async (f) => { await api('connect', { pin: f.pin }); toast('Connected to Ervin Central.'); await getCloud(); },
  disconnect: async () => { if (!confirm('Disconnect this PC? Print Station stops printing and drawing until you connect again.')) return; await api('disconnect', {}); C = null; },
  key: async (f) => { await api('openai-key', { key: f.key }); toast('Key works and is saved.'); },
  'forget-key': async () => { if (!confirm('Remove the ChatGPT key from this PC? Drawings stop until you add one.')) return; await api('openai-key', { key: '' }); },
  cap: async (f) => { await set({ monthlyCap: Number(f.cap) }); toast('Saved.'); },
  names: async (f) => { await set({ names: f.names.split(',') }); toast('Saved.'); },
  prompts: async (f) => { await set(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() === S.chatgpt.defaults[k] || !v.trim() ? null : v]))); toast('Saved.'); },
  'prompts-reset': async () => { if (!confirm('Go back to the original wording?')) return; await set(Object.fromEntries(Object.keys(S.chatgpt.defaults).map((k) => [k, null]))); toast('Back to the originals.'); },
  limits: async (f) => { await api('limits', { draws: Number(f.draws), prints: Number(f.prints) }); await getCloud(); toast('Saved.'); },
  try: async (f) => { idea = f.idea; testNote = ''; const r = await api('test-drawing', { idea }); testNote = r.no ? r.note : ''; testAt = Date.now(); },
  'test-page': async () => { await api('print', { title: 'Test page', png: await testPage() }); toast('Test page sent to the printer.'); },
  'print-try': async () => { await api('print', { title: 'Test drawing', png: await testDrawing() }); toast('Sent to the printer.'); },
  cancel: async (_, b) => { await api('cancel', { id: b.dataset.id }); await getCloud(); },
  look: async (_, b) => { const d = $('#look'); $('img', d).src = `/api/drawing?id=${encodeURIComponent(b.dataset.id)}`; $('p', d).textContent = b.dataset.idea; d.showModal(); },
  quit: async () => { if (!confirm('Quit Print Center? Printing and drawings stop until it’s opened again.')) return; await api('quit', {}); gone('Print Center is closed.', 'Open it from the Start menu to start it again.'); },
  uninstall: async () => { if (!confirm('Remove Print Center from this PC, with its settings and saved keys?')) return; await api('uninstall', {}); gone('Print Center is removed.', 'You can close this window.'); },
};
const set = (settings) => api('settings', { settings });

async function run(act, fields, el) {
  if (busy) return;
  busy = act; render(true);
  try { await ACTS[act](fields, el); saved = act.replace('-reset', ''); } catch (err) { if (act === 'connect') saved = act; err.closed ? closed() : toast(err.message, true); }
  busy = '';
  await getState(); render(true);
}

main.addEventListener('submit', (e) => {
  e.preventDefault();
  run(e.target.dataset.form, Object.fromEntries(new FormData(e.target)));
});
main.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act], [data-pick]');
  if (!b || (b.form && b.type !== 'button')) return; // buttons in a form go through submit
  if (b.dataset.pick) change({ [b.dataset.pick]: b.dataset.v });
  else run(b.dataset.act, {}, b);
});
main.addEventListener('change', (e) => {
  const k = e.target.dataset.set;
  if (!k) return;
  let v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  if (k.startsWith('pause')) v = !v; // shown as "on"
  e.target.blur();
  change({ [k]: v });
});
async function change(settings) {
  try { await set(settings); } catch (err) { toast(err.message, true); }
  await getState(); render(true);
}
$('#look button').onclick = () => $('#look').close();
addEventListener('hashchange', () => { render(true); getCloud().then(() => render()); });

// ---- Staying current --------------------------------------------------------------------------------------

let over = false;
function gone(title, text) { over = true; main.innerHTML = hero(esc(title), esc(text)); $('#tabs').remove(); }
const closed = () => gone('Print Center restarted.', 'Close this window and open it again from its icon by the clock.');

async function getState() {
  if (over) return;
  try { const v = S?.version; S = await api('state'); if (v && v !== S.version) location.reload(); } catch (err) { if (err.closed) closed(); else if (S) S.cloud = { ...S.cloud, ok: false, error: 'Print Center isn’t running. Open it from the Start menu.' }; }
}
async function getCloud() {
  if (over || !S?.cloud.connected) { C = null; return; }
  try { C = await api('cloud'); cloudWhy = ''; } catch (err) { cloudWhy = err.message; }
}
async function tick(n = 0) {
  if (over) return;
  if (!document.hidden || !S) { await getState(); if (n % 4 === 0) await getCloud(); if (!over && !busy) render(); }
  setTimeout(tick, 2500, n + 1);
}
addEventListener('visibilitychange', async () => { if (!document.hidden && !busy) { await getState(); render(); } });
tick();
