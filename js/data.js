// Loads the config and derives what the views ask for: a day's schedule, a kid's chores for a date,
// the lunch menu, the weather.
//
// The family's data (family, calendar, chores, school, menus) comes from Supabase (rpc ec_config),
// published there from the private repo — it isn't in this public site. A device with its key
// (js/cloud.js) gets all of it (scope 'family'); anyone else gets Grandparents Central's slice
// (scope 'public': the girls, their birthdays, games/shows and public venues — no school, chores or
// sleep schedule). Only data/site.json (where Supabase is) and data/wear.json are public files.

import { addDays, at, clock, mondayOf, parseYmd, ymd } from './util.js';
import { rpc, setSite, setDeviceKey, deviceKey, isPreview } from './cloud.js';

const clockShort = (hhmm) => clock(hhmm, false);
import { fetchMenu } from './linq.js';

export const cfg = { scope: null, site: null, family: null, school: null, calendar: null, chores: null, menus: null, wear: null };

const CONFIG_CACHE = 'ervin-central:config'; // the last family config, for opening offline

async function getJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

const readCache = () => { try { return JSON.parse(localStorage.getItem(CONFIG_CACHE)); } catch { return null; } };
const writeCache = (v) => { try { v ? localStorage.setItem(CONFIG_CACHE, JSON.stringify(v)) : localStorage.removeItem(CONFIG_CACHE); } catch { /* private mode, full */ } };

function useConfig(got, site, wear) {
  setSite(site.sync);
  holidayCache.clear(); // holidays are worked out from cfg.calendar
  Object.assign(cfg, {
    scope: got.scope, site, wear,
    family: got.family, calendar: got.calendar,
    school: got.school || null, chores: got.chores || null,
    menus: got.menus || { updated: null, schools: {} },
  });
}

/**
 * A family device opens on the copy it saved last time, so the page shows at once instead of
 * waiting on two network calls; loadConfig() then refreshes it. False when there's no usable copy.
 */
export function loadCachedConfig() {
  const c = !isPreview() && deviceKey() && readCache();
  if (c?.scope !== 'family' || !c.site) return false; // copies from before 2026-11-14 lack site/wear
  useConfig(c, c.site, c.wear || { rules: [] });
  return true;
}

/** `version` is the site version, so Matt can see which devices have updated (scripts/devices.mjs).
 *  Resolves true when what it loaded differs from what the page already had. */
export async function loadConfig(version) {
  const [site, wear] = await Promise.all([
    getJson('data/site.json'),
    getJson('data/wear.json').catch(() => ({ rules: [] })),
  ]);
  if (isPreview()) { // local dev only: the family's files straight from private/data, no Supabase
    const names = ['family', 'calendar', 'chores', 'school', 'menus'];
    const files = await Promise.all(names.map((n) => getJson(`private/data/${n}.json`)));
    useConfig({ scope: 'family', ...Object.fromEntries(names.map((n, i) => [n, files[i]])) }, { ...site, sync: null }, wear);
    return true;
  }
  setSite(site.sync);
  let got;
  try {
    got = await rpc('ec_config', { p_version: version || null });
  } catch (err) {
    got = deviceKey() && readCache(); // offline: the family's last copy
    if (!got) throw err;
  }
  const before = JSON.stringify(readCache());
  if (got.scope === 'family') writeCache({ ...got, site, wear });
  else if (got.keyRejected) { setDeviceKey(null); writeCache(null); } // this device was turned off
  const changed = got.scope !== cfg.scope || JSON.stringify(readCache()) !== before;
  useConfig(got, site, wear);
  return changed;
}

/** This device can see the family pages (it has its key). Without it, only Grandparents Central. */
export const isFamily = () => cfg.scope === 'family';

export const kids = () => cfg.family.kids;
export const kid = (id) => cfg.family.kids.find((k) => k.id === id);
export const schoolOf = (k) => cfg.school.schools[k.school];

// ---- School days -------------------------------------------------------------------------

/** Find `key` in a list of "YYYY-MM-DD" strings or { date, label } objects. */
const dayEntry = (list, key) => {
  const hit = (list || []).find((n) => (typeof n === 'string' ? n : n.date) === key);
  return hit && (typeof hit === 'string' ? { date: hit } : hit);
};

/** { type: 'full' | 'early' | 'none', reason, note } for one school on one day.
 *  `note` is set only for days the district calendar calls out (breaks, workdays, conferences). */
export function schoolDay(schoolKey, date) {
  const y = cfg.school.year;
  const s = cfg.school.schools[schoolKey];
  const key = ymd(date);
  const dow = date.getDay();
  if (dow === 0 || dow === 6) return { type: 'none', reason: 'Weekend' };
  if (key < y.firstDay || key > y.lastDay) return { type: 'none', reason: 'Summer break' };
  const off = dayEntry(y.noSchool, key);
  if (off) return { type: 'none', reason: off.label || 'No school', note: off.label || 'No school' };
  const early = dayEntry(y.firstDaysEarlyOut, key) || dayEntry(y.extraEarlyOut, key);
  if (early) return { type: 'early', reason: 'Early out', note: early.label || '' };
  if (s.earlyWeekdays.includes(dow)) return { type: 'early', reason: 'Early out' };
  return { type: 'full' };
}

/** Weekday before `date` (Fri for a Mon), to tell the first day of a break from the rest. */
const prevWeekday = (date) => addDays(date, date.getDay() === 1 ? -3 : -1);

// ---- Schedule ----------------------------------------------------------------------------

/** Every item on one day: school blocks, recurring items, one-off events. Sorted, all-day first.
 *  item = { title, icon, who: [kidIds], allDay, start: Date, end: Date, kind } */
export function itemsOn(date) {
  const key = ymd(date);
  const dow = date.getDay();
  const out = [];

  // School, merged when both girls share the same hours so the agenda doesn't say it twice.
  const blocks = new Map();
  const offs = new Map(); // district no-school days (breaks, workdays), one row per reason
  let note = '';
  for (const k of cfg.school ? kids() : []) { // the public slice has no school calendar
    const day = schoolDay(k.school, date);
    if (day.type === 'none') {
      if (!day.note) continue;
      const o = offs.get(day.note) || { who: [], first: schoolDay(k.school, prevWeekday(date)).note !== day.note };
      o.who.push(k.id);
      offs.set(day.note, o);
      continue;
    }
    if (day.note) note = day.note;
    const s = schoolOf(k);
    const [a, b] = day.type === 'early' ? s.early : s.full;
    const sig = `${a}-${b}`;
    const block = blocks.get(sig) || { a, b, who: [], early: day.type === 'early', names: [] };
    block.who.push(k.id);
    block.names.push(s.short);
    blocks.set(sig, block);
  }
  // One "School" row per day, spanning both girls' hours, so agendas don't list it twice.
  const bl = [...blocks.values()];
  if (bl.length) {
    const early = bl.some((x) => x.early);
    out.push({
      title: `School${early ? ' · early out' : ''}${note ? ` · ${note}` : ''}`,
      detail: bl.map((x) => `${x.names.join(' & ')} ${clockShort(x.a)}–${clockShort(x.b)}`).join(' · '),
      icon: '🏫', who: bl.flatMap((x) => x.who), kind: 'school',
      start: at(date, bl.map((x) => x.a).sort()[0]), end: at(date, bl.map((x) => x.b).sort().pop()), allDay: false,
    });
  }
  for (const [reason, o] of offs) {
    // `firstOfRun` lets Coming Up show a week-long break once instead of five times.
    out.push({ ...toItem({ title: `No school · ${reason}`, icon: '🎒', who: o.who }, date), kind: 'noschool', firstOfRun: o.first });
  }

  for (const r of cfg.calendar.recurring || []) {
    if (!r.days.includes(dow)) continue;
    if (r.from && key < r.from) continue;
    if (r.until && key > r.until) continue;
    if (r.except?.includes(key)) continue;
    // schoolDays: only when (one of) its kids actually has school that day — PE day, not on a break.
    if (r.schoolDays && !cfg.school) continue;
    if (r.schoolDays && !kids().some((k) => (!r.who?.length || r.who.includes(k.id)) && schoolDay(k.school, date).type !== 'none')) continue;
    out.push(toItem(r, date));
  }
  for (const e of cfg.calendar.events || []) {
    if (e.date === key || (e.endDate && key >= e.date && key <= e.endDate)) out.push(toItem(e, date));
  }
  for (const h of holidaysIn(date.getFullYear())) {
    if (h.date === key) out.push({ ...toItem({ title: h.title, icon: h.icon, who: [] }, date), kind: 'holiday' });
  }
  for (const b of cfg.family.birthdays || []) {
    if (key.slice(5) === b.date) {
      const age = b.year ? date.getFullYear() - b.year : null;
      const title = `${b.name}'s ${age ? ordinal(age) + ' ' : ''}birthday`;
      out.push({ ...toItem({ title, icon: b.icon || '🎂', who: b.kid ? [b.kid] : [] }, date), kind: 'birthday', grandparents: Boolean(b.kid) });
    }
  }

  // The same thing at the same time for both girls reads once, with both dots.
  const merged = [];
  for (const it of out) {
    const twin = merged.find((m) => m.kind !== 'school' && m.kind === it.kind && m.title === it.title && +m.start === +it.start && m.who.length && it.who.length);
    if (twin) twin.who = [...new Set([...twin.who, ...it.who])];
    else merged.push({ ...it, who: [...it.who] });
  }
  return merged.sort((x, y) => (x.allDay === y.allDay ? x.start - y.start : x.allDay ? -1 : 1));
}

function toItem(src, date) {
  const allDay = !src.start;
  return {
    title: src.tentative ? `${src.title} ?` : src.title, detail: src.detail || '', place: src.place || null, icon: src.icon || '📌', who: src.who || [],
    kind: src.kind || (src.days ? 'recurring' : 'event'), tentative: Boolean(src.tentative), schoolDays: Boolean(src.schoolDays),
    grandparents: src.grandparents ?? src.kind === 'game', // Grandparents Central: games unless opted out, anything else opts in
    allDay,
    start: allDay ? at(date, '00:00') : at(date, src.start),
    end: allDay ? at(date, '23:59') : at(date, src.end || src.start),
  };
}

export const forKid = (items, kidId) => (kidId ? items.filter((i) => !i.who.length || i.who.includes(kidId)) : items);

/** Items still ahead of now, across the next `days` days. */
export function upcoming(days = 7, now = new Date()) {
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(now, i);
    for (const it of itemsOn(d)) if (it.end > now) out.push({ ...it, date: d });
  }
  return out;
}

/** Grandparents Central: what Grandma and Grandpa would come to over the next `days` days — the girls'
 *  games, shows, birthdays and birthday parties. Games are in unless marked `grandparents: false`;
 *  any other event (or recurring item) opts in with `grandparents: true`. Practices stay out. */
export function grandparentItems(now = new Date(), days = 365) {
  const out = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(now, i);
    for (const it of itemsOn(d)) if (it.grandparents && it.end > now) out.push({ ...it, date: d });
  }
  return out;
}

// ---- Places (public venues, for Grandparents Central) -----------------------------------------------

/**
 * The public venue an item happens at: { id, name, address?, city? } from calendar.json → places,
 * by the item's `place` id or the first place whose `match` text is in its detail or title.
 */
export function placeFor(it) {
  const places = cfg.calendar.places || {};
  if (it.place && places[it.place]) return { id: it.place, ...places[it.place] };
  const hay = `${it.detail || ''} ${it.title || ''}`.toLowerCase();
  for (const [id, p] of Object.entries(places)) {
    if (id.startsWith('_')) continue;
    if ((p.match || [p.name]).some((m) => hay.includes(m.toLowerCase()))) return { id, ...p };
  }
  return null;
}

/** "Adel, IA" — a place's town and state, from its address (or its city when there's no street address). */
export function placeTown(p) {
  const parts = (p.address || p.city || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return '';
  return `${parts[parts.length - 2]}, ${parts[parts.length - 1].split(' ')[0]}`;
}

/** A venue outside our own town (family.json → location.name, "Adel, IA") — an away game. The parents
 *  know the Adel spots; away ones get a Map button on the family pages. */
export function isAway(p) {
  const home = (cfg.family.location?.name || '').split(',')[0].trim().toLowerCase();
  const town = placeTown(p).split(',')[0].toLowerCase();
  return Boolean(home && town && town !== home);
}

/** Where to send a maps search: the street address when we have one, else the name and city. */
export const placeQuery = (p) => [p.name, p.address || p.city].filter(Boolean).join(', ');

/** A directions link: Apple Maps on Apple devices (iPhone, iPad, Mac), Google Maps everywhere else. */
export function mapsUrl(p, ua = globalThis.navigator?.userAgent || '') {
  const apple = /iPhone|iPad|iPod|Macintosh/.test(ua);
  if (!apple) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(placeQuery(p))}`;
  return p.address
    ? `https://maps.apple.com/?q=${encodeURIComponent(p.name)}&address=${encodeURIComponent(p.address)}`
    : `https://maps.apple.com/?q=${encodeURIComponent(placeQuery(p))}`;
}

const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th');

// ---- Holidays -----------------------------------------------------------------------------------
// calendar.json lists each holiday once with a yearly rule, so the site never runs out of them.

const DOWS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Easter Sunday (Anonymous Gregorian algorithm). */
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return new Date(y, month - 1, ((h + l - 7 * m + 114) % 31) + 1);
}

/** "3rd-mon-01", "last-mon-05", "01-01", "easter", "election" → Date in year `y` (null if unknown). */
export function ruleDate(rule, y) {
  if (rule === 'easter') return easter(y);
  if (rule === 'election') { // the Tuesday after the first Monday in November
    const d = new Date(y, 10, 1);
    while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
    return addDays(d, 1);
  }
  let m = /^(\d\d)-(\d\d)$/.exec(rule);
  if (m) return new Date(y, Number(m[1]) - 1, Number(m[2]));
  m = /^(1st|2nd|3rd|4th|5th|last)-(sun|mon|tue|wed|thu|fri|sat)-(\d\d)$/.exec(rule);
  if (!m) return null;
  const month = Number(m[3]) - 1;
  const dow = DOWS.indexOf(m[2]);
  if (m[1] === 'last') {
    const d = new Date(y, month + 1, 0);
    while (d.getDay() !== dow) d.setDate(d.getDate() - 1);
    return d;
  }
  const d = new Date(y, month, 1);
  while (d.getDay() !== dow) d.setDate(d.getDate() + 1);
  return addDays(d, 7 * (parseInt(m[1], 10) - 1));
}

const holidayCache = new Map();

/** Every holiday that falls in year `y`: [{ title, icon, date: 'YYYY-MM-DD', countdown, dayOff }]. */
export function holidaysIn(y) {
  if (holidayCache.has(y)) return holidayCache.get(y);
  const out = [];
  for (const h of cfg.calendar.holidays || []) {
    const dates = h.rule ? [ruleDate(h.rule, y)].filter(Boolean).map((d) => ymd(d))
      : [...(h.dates || []), ...(h.date ? [h.date] : [])].filter((d) => d.startsWith(`${y}-`));
    for (const date of dates) out.push({ title: h.title, icon: h.icon || '📅', date, countdown: Boolean(h.countdown), dayOff: Boolean(h.dayOff) });
  }
  holidayCache.set(y, out);
  return out;
}

// ---- Countdowns -----------------------------------------------------------------------------------

/** Six "days until" tiles, soonest first. The girls' birthdays are always included; the other four
 *  are the soonest of everyone else's birthdays, the major holidays (holidays with countdown: true) and
 *  dated events with countdown: true (a big outing like a show). */
export function countdowns(now = new Date(), total = 6) {
  const today = parseYmd(ymd(now));
  const days = (d) => Math.round((d - today) / 864e5);
  const bday = (b) => {
    const [m, dd] = b.date.split('-').map(Number);
    let d = new Date(today.getFullYear(), m - 1, dd);
    if (d < today) d = new Date(today.getFullYear() + 1, m - 1, dd);
    return {
      title: b.kid ? b.name : `${b.name}'s birthday`, icon: b.icon || '🎂', date: d, days: days(d),
      turns: b.year ? d.getFullYear() - b.year : null, kid: b.kid || null, kind: 'birthday',
    };
  };
  const bs = (cfg.family.birthdays || []).map(bday);
  const pinned = bs.filter((b) => b.kid).sort((a, b) => a.days - b.days);
  const hol = [...holidaysIn(today.getFullYear()), ...holidaysIn(today.getFullYear() + 1)].filter((h) => h.countdown).map((h) => {
    const d = parseYmd(h.date);
    return { title: h.title, icon: h.icon, date: d, days: days(d), kind: 'holiday' };
  }).filter((h, i, all) => h.days >= 0 && all.findIndex((x) => x.title === h.title && x.days >= 0) === i); // next one only
  const evs = (cfg.calendar.events || []).filter((e) => e.countdown && e.date).map((e) => {
    const d = parseYmd(e.date);
    return { title: e.title, icon: e.icon || '📅', date: d, days: days(d), kind: 'event' };
  }).filter((e) => e.days >= 0);
  const rest = [...bs.filter((b) => !b.kid), ...hol, ...evs].sort((a, b) => a.days - b.days).slice(0, total - pinned.length);
  return [...pinned, ...rest].sort((a, b) => a.days - b.days); // soonest first, wherever the girls land
}

// ---- Where the girls sleep ------------------------------------------------------------------------

/** The weeknight map in force on `date`: the latest `rotations` entry whose `from` (a Monday) has
 *  passed, else `weekdays`. A rotation's `weeks` is a list of weeknight maps taken in turn, one per
 *  week counted from `from`. */
function weekdaysOn(sl, date) {
  const key = ymd(date);
  const r = (sl.rotations || []).filter((x) => x.from <= key).sort((a, b) => (a.from < b.from ? 1 : -1))[0];
  if (!r) return sl.weekdays;
  const monday = addDays(date, -((date.getDay() + 6) % 7));
  const weeks = Math.round((monday - parseYmd(r.from)) / (7 * 864e5));
  return r.weeks[weeks % r.weeks.length];
}

/** { key, label, icon, color, why } for the night of `date`. Overrides beat the weekly pattern. */
export function sleepOn(date) {
  const sl = cfg.calendar.sleep;
  if (!sl) return null;
  const key = ymd(date);
  const place = (k, why) => (k && sl.places[k] ? { key: k, ...sl.places[k], why } : null);
  const o = (sl.overrides || []).find((x) => key >= x.from && key <= (x.to || x.from));
  if (o) return place(o.who, o.note || 'Schedule change');
  const dow = date.getDay();
  const wk = weekdaysOn(sl, date);
  if (wk[dow]) return place(wk[dow], 'Weeknight');
  if (sl.weekendDays.includes(dow)) {
    // Which Friday does this weekend hang off? Sat → yesterday, Sun → two days back.
    const fri = addDays(date, -((dow + 2) % 7));
    const weeks = Math.round((fri - parseYmd(sl.weekendAnchor.friday)) / (7 * 864e5));
    const who = weeks % 2 === 0 ? sl.weekendAnchor.who : sl.weekendAnchor.alternate;
    return place(who, 'Weekend');
  }
  return null;
}

/** Next night the girls sleep somewhere different from `date`. */
export function nextSwitch(date) {
  const now = sleepOn(date);
  for (let i = 1; i < 21; i++) {
    const d = addDays(date, i);
    const s = sleepOn(d);
    if (s && now && s.key !== now.key) return { date: d, ...s };
  }
  return null;
}

// ---- Chores ------------------------------------------------------------------------------

/** The girls in the Chores page's order (chores.json → kidOrder; anyone not listed goes last). */
export function choreKids() {
  const order = cfg.chores.kidOrder || [];
  const rank = (k) => (order.includes(k.id) ? order.indexOf(k.id) : order.length);
  return [...kids()].sort((a, b) => rank(a) - rank(b));
}

const choreForKid = (list, kidId) => (list || []).filter((c) => !c.who || c.who.includes(kidId));

/** A kid's daily chores for a date. */
export function choresFor(kidId, date = new Date()) {
  const dow = date.getDay();
  return choreForKid(cfg.chores.daily, kidId).filter((c) => !c.days || c.days.includes(dow));
}

export const weeklyFor = (kidId) => choreForKid(cfg.chores.weekly, kidId);

/** Any chore (daily, weekly or extra) by id, tagged with its kind. */
export function choreById(id) {
  for (const kind of ['daily', 'weekly', 'extra']) {
    const c = (cfg.chores[kind] || []).find((x) => x.id === id);
    if (c) return { ...c, kind };
  }
  return null;
}

/** The key a chore's once-per-period limit hangs on: the day for daily chores, that week's Monday for weekly. */
export const periodKey = (kind, date = new Date()) => ymd(kind === 'weekly' ? mondayOf(date) : date);

// ---- Houses (each girl has a coin jar at Dad's and at Mom's) ---------------------------------------

/** [{ id, label, icon, color }] — the sleep schedule's places double as the coin houses. */
export const houses = () => Object.entries(cfg.calendar.sleep?.places || {}).map(([id, p]) => ({ id, ...p }));
export const house = (id) => houses().find((h) => h.id === id);

// ---- Whose device is this (no logins — the home-screen link says it) ----------------------------
// Each person has their own link (…/Ervin-Central/avery/, /evelynn/, /dad/, /mom/ → ?me=<id>). The
// app it saves to the home screen opens as that person: a girl's phone starts with her chore list
// and her column first, and changes are logged under her device's name. It's only a starting
// point — anyone can still tap the other girl's tab, and a parent can change it in Parent management.

const ME_KEY = 'ervin-central:me';

/** Everyone a device can belong to: the girls, then the parents (the houses). */
export const people = () => [
  ...kids().map((k) => ({ id: k.id, name: k.name, kind: 'kid', color: k.color, icon: k.emoji })),
  ...houses().map((h) => ({ id: h.id, name: h.label.replace(/’s$|'s$/, ''), kind: 'parent', color: h.color, icon: h.icon })),
];

/** The person this device opens as, or null for a shared device. */
export function me() {
  let id = null;
  try { id = localStorage.getItem(ME_KEY); } catch { /* private mode, or node */ }
  return people().find((p) => p.id === id) || null;
}

/** Set (or with null / 'anyone', clear) whose device this is. Returns the person or null. */
export function setMe(id) {
  const p = people().find((x) => x.id === id) || null;
  try { p ? localStorage.setItem(ME_KEY, p.id) : localStorage.removeItem(ME_KEY); } catch { /* private mode */ }
  return p;
}

/**
 * The app was opened with ?me=<id> (a person's home-screen link). The link wins only when it's a
 * different link from last time, so a change made in Parent management sticks on that same app.
 */
export function meFromLink(id) {
  const LINK_KEY = 'ervin-central:me-link';
  let last = null;
  try { last = localStorage.getItem(LINK_KEY); localStorage.setItem(LINK_KEY, id); } catch { /* private mode */ }
  if (id !== last) setMe(id);
}

/** The girl this device belongs to, if it's one of the girls'. */
export const myKid = () => { const m = me(); return m?.kind === 'kid' ? kid(m.id) : null; };

/** Where the girls are right now: before noon it's where they slept last night, after that tonight's house. */
export function houseNow(now = new Date()) {
  const night = now.getHours() < 12 ? addDays(now, -1) : now;
  return sleepOn(night)?.key || houses()[0]?.id;
}

// ---- Menus -------------------------------------------------------------------------------

const live = {}; // schoolKey → { iso → day } merged from live calls this session
const missed = new Map(); // `${schoolKey}:${iso}` → when LINQ last came back without that day (or failed)
const MISS_MS = 30 * 60e3; // don't ask again for half an hour: Home repaints on every tap and sync

/** Menu for one school over [start, start+n). Cached file first; live LINQ fills any gap. */
export async function menuRange(schoolKey, start, n = 5) {
  const want = Array.from({ length: n }, (_, i) => ymd(addDays(start, i)));
  const have = { ...(cfg.menus.schools?.[schoolKey] || {}), ...(live[schoolKey] || {}) };
  const tried = (d) => Date.now() - (missed.get(`${schoolKey}:${d}`) || 0) < MISS_MS;
  const gaps = want.filter((d) => !have[d] && parseYmd(d).getDay() % 6 !== 0 && !tried(d));
  if (gaps.length) {
    let got = {};
    try {
      got = await fetchMenu({
        districtId: cfg.school.district.linq.districtId,
        buildingId: cfg.school.schools[schoolKey].buildingId,
        start: want[0], end: want[want.length - 1],
      });
      live[schoolKey] = { ...(live[schoolKey] || {}), ...got };
      Object.assign(have, got);
    } catch (err) {
      console.warn('Live menu unavailable, using cache', err);
    }
    for (const d of gaps) if (!got[d]) missed.set(`${schoolKey}:${d}`, Date.now());
  }
  return want.map((d) => ({ date: d, menu: have[d] || null }));
}

// ---- Weather (Open-Meteo, no key) ----------------------------------------------------------

const WX = [
  [[0], '☀️', 'Clear'], [[1], '🌤️', 'Mostly sunny'], [[2], '⛅', 'Partly cloudy'], [[3], '☁️', 'Overcast'],
  [[45, 48], '🌫️', 'Fog'], [[51, 53, 55, 56, 57], '🌦️', 'Drizzle'], [[61, 63, 65, 66, 67, 80, 81, 82], '🌧️', 'Rain'],
  [[71, 73, 75, 77, 85, 86], '🌨️', 'Snow'], [[95, 96, 99], '⛈️', 'Storms'],
];
const wx = (code) => { const hit = WX.find(([codes]) => codes.includes(code)); return { icon: hit?.[1] || '🌡️', label: hit?.[2] || '' }; };

let wxCache = null;
export async function weather() {
  if (wxCache && Date.now() - wxCache.at < 20 * 60e3) return wxCache.data;
  const { lat, lon, timezone } = cfg.family.location;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max,apparent_temperature_max,apparent_temperature_min,wind_speed_10m_max,uv_index_max` +
    `&wind_speed_unit=mph` +
    `&temperature_unit=fahrenheit&timezone=${encodeURIComponent(timezone)}&forecast_days=7`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10e3) });
  if (!res.ok) throw new Error(`Weather ${res.status}`);
  const j = await res.json();
  const data = {
    now: { temp: Math.round(j.current.temperature_2m), feels: Math.round(j.current.apparent_temperature), wind: Math.round(j.current.wind_speed_10m), code: j.current.weather_code, ...wx(j.current.weather_code) },
    days: j.daily.time.map((t, i) => ({
      date: t, hi: Math.round(j.daily.temperature_2m_max[i]), lo: Math.round(j.daily.temperature_2m_min[i]),
      rain: j.daily.precipitation_probability_max[i], code: j.daily.weather_code[i], ...wx(j.daily.weather_code[i]),
      feelsHi: Math.round(j.daily.apparent_temperature_max[i]), feelsLo: Math.round(j.daily.apparent_temperature_min[i]),
      wind: Math.round(j.daily.wind_speed_10m_max[i]), uv: Math.round(j.daily.uv_index_max?.[i] ?? 0),
    })),
  };
  wxCache = { at: Date.now(), data };
  return data;
}

// ---- What to wear -------------------------------------------------------------------------

const SNOW = [71, 73, 75, 77, 85, 86];

/** What to say for one forecast day, from the rules in data/wear.json: [{ group, text }]. */
export function whatToWear(day) {
  const hi = day.feelsHi ?? day.hi, lo = day.feelsLo ?? day.lo;
  const f = { hi, lo, swing: hi - lo, rain: day.rain ?? 0, snow: SNOW.includes(day.code), wind: day.wind ?? 0, uv: day.uv ?? 0,
    cloudy: day.code >= 3 }; // overcast, fog, rain or snow — no sun to warm them up
  const ok = (w) => (w.hiMin == null || f.hi >= w.hiMin) && (w.hiMax == null || f.hi <= w.hiMax)
    && (w.loMin == null || f.lo >= w.loMin) && (w.loMax == null || f.lo <= w.loMax)
    && (w.swingMin == null || f.swing >= w.swingMin) && (w.rainMin == null || f.rain >= w.rainMin)
    && (w.windMin == null || f.wind >= w.windMin) && (w.snow == null || f.snow === w.snow)
    && (w.cloudy == null || f.cloudy === w.cloudy) && (w.uvMin == null || f.uv >= w.uvMin);
  const out = new Map();
  for (const r of cfg.wear?.rules || []) if (!out.has(r.group) && ok(r.when || {})) out.set(r.group, r);
  return [...out.values()];
}

/**
 * One plain statement for little kids, words only, no degrees (Matt, 2026-12-22): "It’s going to be cloudy
 * and cold out, so dress warm: pants, a sweater and a winter coat. It might snow." The sky goes in front of
 * the feel from wear.json, and rain or snow that's only possible gets its own few words.
 */
export function wearLine(day, tomorrow = false) {
  const c = day.code, hi = day.hi ?? day.feelsHi, snowCode = SNOW.includes(c), snow = snowCode && hi <= 40, wet = c >= 51 && !snowCode;
  const sky = snow ? 'snowy' : c >= 95 ? 'stormy' : wet ? 'rainy' : snowCode || c === 3 ? 'cloudy' : c >= 45 ? 'foggy' : 'sunny';
  const might = snow || wet || !(day.rain >= 20) ? '' : snowCode || hi <= 34 ? 'It might snow' : 'It might rain';
  const says = whatToWear(day);
  const main = (says.find((r) => r.group === 'main')?.text || '')
    .replace(/^It’s going to be (cold in the morning)?/, (_, two) => `${tomorrow ? 'Tomorrow’s' : 'It’s'} going to be ${sky}${two ? `, ${two}` : ' and '}`);
  const rest = says.filter((r) => r.group !== 'main' && !(might === 'It might snow' && /rain/.test(r.text))).map((r) => r.text);
  if (might && rest[0]?.startsWith('Bring')) rest[0] = `${might}, so b${rest[0].slice(1)}`;
  else if (might) rest.unshift(`${might}.`);
  return [main, ...rest].join(' ');
}

/** Feels-like temperature → a color: dark blue at 32° and under, up to bright red at 80° and over. */
const FEELS = [[32, [16, 42, 150]], [45, [28, 110, 215]], [56, [10, 140, 150]], [65, [40, 150, 70]], [72, [205, 130, 0]], [80, [235, 32, 24]]];
export function feelsColor(f) {
  const at = Math.min(80, Math.max(32, f)), i = Math.max(1, FEELS.findIndex(([t]) => t >= at));
  const [t0, a] = FEELS[i - 1], [t1, b] = FEELS[i], k = (at - t0) / (t1 - t0);
  return `rgb(${a.map((v, j) => Math.round(v + (b[j] - v) * k)).join(', ')})`;
}

/** Last weather we fetched, without waiting (the Home scene repaints every minute from this). */
export const lastWeather = () => wxCache?.data || null;
