// Print Station: the ready-made sheets are pure functions, so check the pages themselves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { SHEETS, drawSheet, seeded, buildMaze, buildWordSearch, cleanWords, pickWords, dotPage, connectDots, BOOK, previewSheet, LEVELS, DOT_LEVEL, dotGrid, cleanAnswer } from '../js/sheets.js';
import { isLocalHost, isPreview } from '../js/cloud.js';
import { isBeta, liveBase } from '../js/util.js';
import { shareUrl } from '../js/views/grandparents.js';

test('every sheet draws with every choice, and never writes a broken number', () => {
  for (const s of SHEETS) for (const o of s.options.length ? s.options : [{ key: '_', choices: [['x']] }]) for (const [v] of o.choices) {
    const svg = drawSheet(s, { [o.key]: v }, 7);
    assert.match(svg, /^<svg .*<\/svg>$/s, `${s.id} ${o.key}=${v}`);
    assert.doesNotMatch(svg, /NaN|undefined|Infinity/, `${s.id} ${o.key}=${v}`);
  }
});

test('what is on screen is what prints: same seed same page, new seed new page', () => {
  for (const s of SHEETS) assert.equal(drawSheet(s, {}, 5), drawSheet(s, {}, 5));
  for (const s of SHEETS.filter((x) => x.fresh)) assert.notEqual(drawSheet(s, {}, 5), drawSheet(s, {}, 6), s.id);
});

test('every maze shape and level can be solved, with exactly one way through', () => {
  const { options } = SHEETS.find((s) => s.id === 'maze');
  const [shapes, levels] = ['shape', 'level'].map((k) => options.find((o) => o.key === k).choices.map(([v]) => v));
  for (const shape of shapes) for (const level of levels) for (let seed = 1; seed <= 4; seed++) {
    const { cells, open, start, finish } = buildMaze(shape, level, seeded(seed));
    const seen = new Set([start[0]]), todo = [start[0]];
    while (todo.length) {
      const at = todo.pop();
      for (const [to] of cells[at].next) if (open.has(`${Math.min(at, to)}-${Math.max(at, to)}`) && !seen.has(to)) { seen.add(to); todo.push(to); }
    }
    const name = `${shape} ${level}`;
    assert.equal(seen.size, cells.length, `${name}: every cell can be reached`);
    assert.equal(open.size, cells.length - 1, `${name}: no loops`);
    assert.ok(cells[start[0]].edge[start[1]], `${name}: the way in is on the outside`);
    assert.ok(shape === 'circle' ? finish[0] === 0 : cells[finish[0]].edge[finish[1]], `${name}: the way out`);
  }
});

test('word search themes pick different words each time, and harder means more letters', () => {
  const sheet = SHEETS.find((s) => s.id === 'words');
  const letters = (level) => drawSheet(sheet, { theme: 'space', level }, 4).match(/monospace/g).length;
  assert.deepEqual(['easy', 'medium', 'hard', 'expert'].map(letters), [100, 196, 324, 484]);
  for (const [theme] of sheet.options[0].choices.filter(([v]) => !['surprise', 'ask', 'mine'].includes(v))) {
    const a = pickWords(theme, 15, 22, seeded(1)), b = pickWords(theme, 15, 22, seeded(2));
    assert.equal(new Set(a).size, 15, theme);
    assert.notDeepEqual(a, b, theme);
    assert.ok(pickWords(theme, 8, 10, seeded(3)).length === 8, `${theme} has enough short words`);
    for (const w of pickWords(theme, 99, 99, seeded(1))) assert.match(w, /^[A-Z]{3,12}$/, w);
  }
});

test('word searches hide every word, and typed words are tidied', () => {
  assert.deepEqual(cleanWords('pizza, Puppy  <b>hi</b> soccer! pizza ab'), ['PIZZA', 'PUPPY', 'BHIB', 'SOCCER']);
  const words = cleanWords('watermelons strawberry pineapple blueberry raspberry banana cherry grape lemon mango peach kiwi');
  const { grid, spots } = buildWordSearch(words, seeded(3));
  for (const w of words) {
    const { x, y, dx, dy } = spots[w];
    assert.equal([...w].map((_, i) => grid[y + dy * i][x + dx * i]).join(''), w);
  }
});

test('typed text can never become markup on the page', () => {
  assert.doesNotMatch(drawSheet(SHEETS.find((s) => s.id === 'words'), { theme: 'mine', words: '<script>alert</script>' }, 1), /<script/);
});

test('ready-made sheets use color, and "Just black" has none', () => {
  for (const s of SHEETS) for (const o of s.options) for (const [v] of o.choices) {
    const svg = drawSheet(s, { [o.key]: v, ink: 'black' }, 7);
    assert.doesNotMatch(svg, /#(?!000|fff)[0-9a-f]{6}/i, `${s.id} ${o.key}=${v}`);
  }
  for (const s of SHEETS.filter((x) => x.id !== 'silly')) assert.match(drawSheet(s, {}, 7), /#(?!000|fff)[0-9a-f]{6}/i, `${s.id} uses color`);
});

test('a described picture has a spot on the paper, empty until it is drawn', () => {
  for (const s of SHEETS.filter((x) => x.picture?.slot)) {
    const pick = s.options.find((o) => o.key === s.picture.key).choices.find(([v]) => s.picture.on({ [s.picture.key]: v }))[0];
    const [pw, ph] = s.wide ? [1100, 850] : [850, 1100];
    for (const { x, y, w, h } of [s.picture.slot].flat()) assert.ok(x >= 25 && y >= 25 && x + w <= pw - 25 && y + h <= ph - 25, s.id);
    assert.match(drawSheet(s, { [s.picture.key]: pick }, 1), /goes here/, s.id);
    assert.doesNotMatch(drawSheet(s, { [s.picture.key]: pick, picture: true }, 1), /goes here/, s.id);
  }
});

test('the picture on a card fills its quarter of the page, and its words go into the picture', () => {
  const { slot, words } = SHEETS.find((s) => s.id === 'card').picture;
  assert.ok((slot.w * slot.h) / (425 * 550) > 0.8);
  assert.equal(words.def({ kind: 'christmas' }), 'Merry Christmas!');
});

test('levels have the same names everywhere, and each one is harder than the last', () => {
  for (const s of SHEETS) for (const o of s.options.filter((x) => x.key === 'level')) assert.deepEqual(o.choices.map(([v]) => v), LEVELS.map(([v]) => v), s.id);
  const size = (id, level) => drawSheet(SHEETS.find((s) => s.id === id), { level }, 3).match(/<(path|line|circle|text)/g).length;
  for (const id of ['mandala', 'maze', 'words', 'connect', 'dots', 'bookmarks']) { const n = LEVELS.map(([v]) => size(id, v)); assert.ok(n.every((x, i) => !i || x > n[i - 1]), `${id}: ${n}`); }
  assert.deepEqual(dotGrid('medium'), [44, 54]);
});

test('answers from ChatGPT are tidied, or refused when they would not fit', () => {
  const items = 'horse, PONY-tail saddle hay! mane ab supercalifragilistic barn trot foal hoof reins'.split(' ');
  assert.deepEqual(cleanAnswer('words', { title: 'Horse Word Search', items }).items, ['HORSE', 'PONYTAIL', 'SADDLE', 'HAY', 'MANE', 'BARN', 'TROT', 'FOAL', 'HOOF', 'REINS']);
  assert.equal(cleanAnswer('words', { title: 'x', items: ['CAT'] }), null);
  assert.equal(cleanAnswer('fortunes', { items: ['a'] }), null);
  for (const bad of [null, {}, { body: 'No blanks here.' }, { body: '{adj} '.repeat(30) }, { title: 'x', body: '{adj} {ing} {food} {num} {thing} {oops' }]) assert.equal(cleanAnswer('story', bad), null);
  assert.match(cleanAnswer('story', { title: 't', body: '{ADJ} {ing} {food} {num} {spaceship}' }).body, /^\{adj\}.*\{thing\}$/);
  const words = SHEETS.find((s) => s.id === 'words'), fortune = SHEETS.find((s) => s.id === 'fortune');
  assert.match(drawSheet(words, { theme: 'ask' }, 1), /What should your words/);
  assert.match(drawSheet(words, { theme: 'ask', answer: cleanAnswer('words', { title: '<Horse>', items }) }, 1), /&lt;Horse&gt; Word Search/);
  assert.match(drawSheet(fortune, { fill: 'ask', answer: { items: Array(8).fill('Dragons <3 you') } }, 1), /&lt;3/);
});

test('dot pages ring the picture and leave the rest thin', () => {
  const svg = dotPage((c, r) => (c === 3 && r === 4 ? 1 : 0));
  assert.equal(svg.match(/stroke-width="3.4"/g).length, 1);
});

test('preview mode can only be turned on from a local address', () => {
  for (const h of ['localhost', '127.0.0.1', '192.168.1.20', '10.0.0.4', 'matts-mac.local']) assert.ok(isLocalHost(h), h);
  for (const h of ['mattjervin.github.io', 'localhost.evil.com', '192.168.1.20.evil.com', '172.99.0.1', '']) assert.ok(!isLocalHost(h), h);
  assert.equal(isPreview(), false);
});

test('no AI or printer secrets in the repo', async () => {
  for (const f of ['supabase/print_station.sql', 'supabase/print_center_remote.sql', 'print-center/sync.go', 'print-center/update.go', 'scripts/print-center-release.mjs', 'print-center/openai.go', 'print-center/config.go', 'print-center/README.md']) {
    assert.doesNotMatch(await readFile(new URL(`../${f}`, import.meta.url), 'utf8'), /sk-[A-Za-z0-9_-]{16,}/, f);
  }
});

test('printer settings from the Mac: understood, or refused before they are sent', async () => {
  const { parseSettings } = await import('../scripts/printer.mjs');
  assert.deepEqual(await parseSettings(['quality=high', 'draws=10', 'pausePrint=true', 'monthlyCap=5', 'names=["Robin"]', 'promptPage=a = b', 'promptDots=null']),
    { p_patch: { quality: 'high', pausePrint: true, monthlyCap: 5, names: ['Robin'], promptPage: 'a = b', promptDots: null }, p_draws: 10, p_prints: null });
  for (const bad of ['quality=ultra', 'draws=', 'draws=1.5', 'prints=999', 'openaiKey=x', 'names="Robin"', 'monthlyCap=900', 'pausePrint=1', 'nope']) await assert.rejects(parseSettings([bad]), undefined, bad);
  await assert.rejects(parseSettings([]));
});

test('every update and delete in the Print Station SQL has a where (Supabase refuses one without)', async () => {
  for (const f of ['print_station', 'print_center_remote']) {
    const sql = (await readFile(new URL(`../supabase/${f}.sql`, import.meta.url), 'utf8')).replace(/--.*$/gm, '');
    for (const [stmt] of sql.matchAll(/\b(?:update|delete from) ervin_central\.[^;]*;/g)) assert.match(stmt, /\bwhere\b/, `${f}: ${stmt.slice(0, 90)}`);
  }
});

test('the beta knows it is the beta, and the links it hands out go to the live site', () => {
  const live = 'https://mattjervin.github.io/Ervin-Central/';
  assert.ok(isBeta('/Ervin-Central/beta/') && isBeta('/Ervin-Central/beta/index.html'));
  assert.ok(!isBeta('/Ervin-Central/') && !isBeta('/Ervin-Central/index.html') && !isBeta(undefined));
  for (const from of [`${live}#/admin`, `${live}beta/?me=dad#/admin`, `${live}beta/index.html?r=1`, `${live}?r=5#/x`]) assert.equal(liveBase(from), live, from);
  assert.equal(shareUrl(`${live}beta/?r=1#/grandparents`), `${live}grandparents/`);
});

test('Print Station never asks for or stores who printed something', async () => {
  for (const sheet of SHEETS) assert.doesNotMatch(drawSheet(sheet, {}, 1), />Name</, sheet.id);
  const read = (f) => readFile(new URL(`../${f}`, import.meta.url), 'utf8');
  for (const f of ['supabase/print_station.sql', 'js/printing.js', 'js/views/print.js']) assert.doesNotMatch(await read(f), /p_kid|\bkid\s+text|\bkid:/, f);
});

test('connect the dots: every picture has exactly the dots it says, and no number sits on anything', () => {
  const { options } = SHEETS.find((s) => s.id === 'connect');
  const pictures = options.find((o) => o.key === 'picture').choices.map(([v]) => v).filter((v) => v !== 'surprise'), counts = Object.values(DOT_LEVEL);
  for (const id of pictures) for (const count of counts) for (const seed of [1, 2, 3, 4]) {
    const name = `${id} ${count} #${seed}`, { dots, labels } = connectDots(id, Number(count), seeded(seed));
    assert.equal(dots.length, Number(count), name);
    labels.forEach((a, i) => {
      assert.ok(a.x - a.w / 2 > 15 && a.x + a.w / 2 < 835 && a.y > 140 && a.y < 1080, `${name}: ${i + 1} is on the page`);
      for (const b of labels.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2, `${name}: numbers overlap at ${i + 1}`);
      for (const [x, y] of dots) assert.ok(Math.abs(a.x - x) >= a.w / 2 || Math.abs(a.y - y) >= a.h / 2, `${name}: ${i + 1} covers a dot`);
    });
  }
});

const lowest = (svg) => Math.max(...[...svg.matchAll(/<text [^>]*? y="([\d.]+)"/g)].map((m) => Number(m[1])));

test('silly stories stay hidden until every word is in, then use them all, and always fit the page', () => {
  const sheet = SHEETS.find((s) => s.id === 'silly');
  const answer = cleanAnswer('story', { title: 'The Day It Rained Tacos', body: `One {adj} day {things} fell from the sky. ${'We all ran to {place} with {num} {animal} friends, {ing} and yelling {sound}! '.repeat(2)}My {body} was {color}.` });
  assert.ok(sheet.ready({ story: 'ask', how: 'screen' }), 'nothing to print before the story is written');
  for (const [story] of sheet.options[0].choices) {
    const opts = { story, how: 'screen', answer }, fields = sheet.fields(opts);
    assert.ok(fields.length >= 8, story);
    assert.ok(sheet.ready(opts));
    assert.match(drawSheet(sheet, opts), /words to go!/);
    fields.forEach((f, i) => { opts[f.key] = `<WMWMWMWMWMWMWMWMWMWM${i}>`.slice(0, f.max); });
    assert.equal(sheet.ready(opts), '');
    const svg = drawSheet(sheet, opts);
    fields.forEach((f, i) => assert.ok(svg.includes(`&lt;WMWMWMWMWMWMWMWMWMWM${i}`), `${story}: word ${i + 1}`));
    assert.ok(lowest(svg) < 1050, `${story} fits with long words`);
    const paper = drawSheet(sheet, { story, how: 'paper', answer });
    assert.equal(sheet.fields({ story, how: 'paper', answer }).length, 0);
    fields.forEach((_, i) => assert.ok(paper.includes(`____${i + 1}____`), `${story}: blank ${i + 1}`));
    assert.ok(lowest(paper) < 1050, `${story} fits on paper`);
  }
});

test('the mini book folds in the right order: each leaf has a page and the next one on its back', () => {
  // Cut in the middle and pushed together, these boxes end up back to back.
  const [[t1, t2, t3, t4], [b1, b2, b3, b4]] = BOOK;
  for (const pair of [[t1, b1], [b2, b3], [b4, t4], [t3, t2]]) { const [a, b] = pair.sort((x, y) => x - y); assert.ok(a % 2 === 1 && b === a + 1, `${a} and ${b}`); }
  const book = SHEETS.find((s) => s.id === 'book'), svg = drawSheet(book, { title: 'The <Lost> Sock' });
  assert.match(svg, /viewBox="0 0 850 1100"/);
  assert.match(previewSheet(book, svg), /viewBox="0 0 1100 850"/);
  assert.doesNotMatch(previewSheet(book, svg), /rotate\(90\)/);
});

test('a card uses the typed message, safely, or a ready-made one', () => {
  const card = SHEETS.find((s) => s.id === 'card');
  assert.match(drawSheet(card, { message: 'Hi <3' }), /Hi &lt;3/);
  assert.match(drawSheet(card, { kind: 'thanks' }), /Thank you so/);
  assert.equal(card.fields({ kind: 'thanks', inside: 'lines' }).length, 0);
});
