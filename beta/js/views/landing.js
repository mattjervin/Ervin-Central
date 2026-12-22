// The front door (`#/home`, also the logo): three big buttons that match the phone's three tabs — Home (the
// family board, home.js), Chores and Printing. Home sums up the board (weather, tonight, the next few things),
// Chores shows each girl's coin total. It keeps the `#/home` address so
// every app already saved to a phone opens here.

import { cfg, choreKids, itemsOn, myKid, sleepOn, weather, lastWeather } from '../data.js';
import { avatar, coin } from '../ui.js';
import { store } from '../store.js';
import { esc, greeting, clock, addDays, relDay, DOW, MONTH } from '../util.js';

export const title = 'Home';

const ART = {
  home: '<svg viewBox="0 0 80 80"><path d="M10 37l30-25 30 25v29a4 4 0 0 1-4 4H50V50H30v20H14a4 4 0 0 1-4-4z"/></svg>',
  chores: '<svg viewBox="0 0 80 80"><rect x="12" y="10" width="56" height="60" rx="10"/><path d="M23 27l5 5 9-10M23 47l5 5 9-10M46 28h12M46 49h12"/></svg>',
  print: '<svg viewBox="0 0 80 80"><path d="M22 28V10h36v18"/><rect x="8" y="28" width="64" height="28" rx="9"/><path class="paper" d="M20 46h40v26H20z"/><path d="M27 64c4-9 8-9 11-3s7 3 9-6"/><path class="fill" d="M58 36h4v4h-4z"/></svg>',
};

const row = (icon, text, when = '') => `<span class="bb-row"><i>${esc(icon)}</i><span>${esc(text)}</span>${when ? `<em>${esc(when)}</em>` : ''}</span>`;

/** The next few things on the calendar, each once (a week-long one doesn't fill the list). */
function comingUp(now, max = 3) {
  const out = [];
  for (let d = 0; d < 30 && out.length < max; d++) {
    const day = addDays(now, d);
    for (const x of itemsOn(day)) {
      if (x.kind === 'school' || x.schoolDays || !(x.allDay || x.end > now) || out.some((o) => o.title === x.title)) continue;
      out.push({ title: x.title, icon: x.icon, when: `${relDay(day, now)}${x.allDay ? '' : ` ${clock(x.start)}`}` });
      if (out.length === max) break;
    }
  }
  return out;
}

function homeRows(now) {
  const tonight = sleepOn(now);
  const next = comingUp(now);
  return (tonight ? row(tonight.icon, `Tonight at ${tonight.label}`) : '')
    + (next.map((x) => row(x.icon, x.title, x.when)).join('') || row('📅', 'See what’s coming up'));
}

const wxHtml = (w) => (w ? `<b>${esc(w.now.icon)} ${esc(w.now.temp)}°</b>${w.days?.[0] ? `<small>${esc(w.days[0].hi)}° / ${esc(w.days[0].lo)}°</small>` : ''}` : '');

/** Coin totals: a girl's own device shows hers, everyone else sees both. */
function coinRows() {
  const mine = myKid();
  return (mine ? [mine] : choreKids()).map((k) => `<span class="bb-kid">${avatar(k, 'xs')}<span>${esc(k.name)}</span><b>${coin()} ${store.balance(k.id)}</b></span>`).join('');
}

export function render() {
  const now = new Date();
  const mine = myKid();
  const big = (id, href, label, body, i, side = '') => `<a class="big-btn bb-${id} anim-card" href="${href}" style="--i:${i}">
    <span class="bb-art" aria-hidden="true">${ART[id]}</span>
    <span class="bb-label">${label}</span>${side}
    <span class="bb-body">${body}</span></a>`;
  return `<div class="landing">
    <header class="ld-hero anim-fade-up">
      <div class="eyebrow">${esc(`${DOW[now.getDay()]} · ${MONTH[now.getMonth()].slice(0, 3)} ${now.getDate()}`)}</div>
      <h1 class="headline">${esc(greeting(now))}, <em>${esc(mine ? mine.name : `${cfg.family.family}s`)}</em></h1>
    </header>
    <div class="big-btns">
      ${big('home', '#/today', 'Home', homeRows(now), 0, `<span class="bb-wx" id="ld-wx">${wxHtml(lastWeather())}</span>`)}
      ${big('chores', mine ? `#/chores/${mine.id}` : '#/chores', 'Chores', coinRows(), 1)}
      ${big('print', '#/print', 'Printing', '<span class="bb-line">Draw it, print it, color it</span><small>Coloring pages, mazes, stories and more</small>', 2)}
    </div>
  </div>`;
}

export function mount(root) {
  weather().then((w) => { root.querySelector('#ld-wx').innerHTML = wxHtml(w); }).catch(() => {});
}
