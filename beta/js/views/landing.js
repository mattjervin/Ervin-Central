// The front door (`#/home`, also the logo): three big buttons that match the phone's three tabs — Home (the
// family board, home.js), Chores and Printing — each with one live line. It keeps the `#/home` address so
// every app already saved to a phone opens here.

import { cfg, kids, choreKids, choresFor, itemsOn, myKid } from '../data.js';
import { store } from '../store.js';
import { esc, greeting, clock, ymd, addDays, relDay, DOW, MONTH } from '../util.js';

export const title = 'Home';

const ART = {
  home: '<svg viewBox="0 0 80 80"><path d="M10 37l30-25 30 25v29a4 4 0 0 1-4 4H50V50H30v20H14a4 4 0 0 1-4-4z"/></svg>',
  chores: '<svg viewBox="0 0 80 80"><rect x="12" y="10" width="56" height="60" rx="10"/><path d="M23 27l5 5 9-10M23 47l5 5 9-10M46 28h12M46 49h12"/></svg>',
  print: '<svg viewBox="0 0 80 80"><path d="M22 28V10h36v18"/><rect x="8" y="28" width="64" height="28" rx="9"/><path class="paper" d="M20 46h40v26H20z"/><path d="M27 64c4-9 8-9 11-3s7 3 9-6"/><path class="fill" d="M58 36h4v4h-4z"/></svg>',
};

function calendarLine(now) {
  for (let d = 0; d < 30; d++) {
    const day = addDays(now, d);
    const x = itemsOn(day).find((i) => i.kind !== 'school' && !i.schoolDays && (i.allDay || i.end > now));
    if (x) return `${relDay(day, now)}${x.allDay ? '' : ` ${clock(x.start)}`} · ${x.title}`;
  }
  return 'See what’s coming up';
}

function choresLine() {
  const mine = myKid();
  const left = (k) => choresFor(k.id).filter((c) => !store.isDone(ymd(), c.id, k.id)).length;
  if (mine) { const n = left(mine); return n ? `${n} left today` : 'All done today! 🎉'; }
  return choreKids().map((k) => `${k.name} ${left(k) || '✓'}`).join(' · ') + (choreKids().some(left) ? ' left' : '');
}

export function render() {
  const now = new Date();
  const mine = myKid();
  const big = (id, href, label, line, i) => `<a class="big-btn bb-${id} anim-card" href="${href}" style="--i:${i}">
    <span class="bb-art" aria-hidden="true">${ART[id]}</span>
    <span class="bb-text"><b>${label}</b><small>${esc(line)}</small></span></a>`;
  return `<div class="landing">
    <header class="ld-hero anim-fade-up">
      <div class="eyebrow">${esc(`${DOW[now.getDay()]} · ${MONTH[now.getMonth()].slice(0, 3)} ${now.getDate()}`)}</div>
      <h1 class="headline">${esc(greeting(now))}, <em>${esc(mine ? mine.name : `${cfg.family.family}s`)}</em></h1>
    </header>
    <div class="big-btns">
      ${big('home', '#/today', 'Home', calendarLine(now), 0)}
      ${big('chores', mine ? `#/chores/${mine.id}` : '#/chores', 'Chores', choresLine(), 1)}
      ${big('print', '#/print', 'Printing', 'Draw it, print it, color it', 2)}
    </div>
  </div>`;
}
