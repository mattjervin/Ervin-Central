// The printer PC (print-center/), run from Matt's Mac. The PC picks a change up within seconds.
//   node scripts/printer.mjs                      # how it's doing, its settings, what was drawn and printed
//   node scripts/printer.mjs set quality=high draws=10 names='["Robin","Bo"]'
//   node scripts/printer.mjs set promptPage=@file.txt   # long wording from a file
//   node scripts/printer.mjs set promptPage=null        # back to the built-in wording
//   node scripts/printer.mjs off                  # lost or stolen PC: turn its key off
// Settings: draws, prints (a day, whole family), printer, pausePrint, pauseDraw, keepAwake, autostart, model,
// quality (low|medium|high), checkModel, monthlyCap (dollars), names, promptPage, promptSimple,
// promptMedium, promptDetailed, promptExpert (the four levels), promptColor, promptDots, ideaNotes. The ChatGPT key is only ever typed in on the PC.

import { readFile } from 'node:fs/promises';
import { adminToken, rpc } from './admin.mjs';

const KINDS = { printer: 'string', pausePrint: 'boolean', pauseDraw: 'boolean', keepAwake: 'boolean', autostart: 'boolean', model: 'string', quality: 'string',
  checkModel: 'string', monthlyCap: 'number', names: 'object', promptPage: 'string', promptSimple: 'string', promptMedium: 'string', promptDetailed: 'string', promptExpert: 'string', promptColor: 'string', promptDots: 'string', ideaNotes: 'string' };

/** key=value words → { patch, draws, prints }, refusing anything the PC wouldn't understand. */
export async function parseSettings(words) {
  const patch = {}, out = { p_patch: null, p_draws: null, p_prints: null };
  if (!words.length) throw new Error('Nothing to set');
  for (const word of words) {
    const [, k, raw] = word.match(/^(\w+)=([\s\S]*)$/) ?? [];
    if (!k) throw new Error(`Not key=value: ${word}`);
    if (k === 'draws' || k === 'prints') {
      const n = Number(raw);
      if (raw === '' || !Number.isInteger(n) || n < 0 || n > (k === 'draws' ? 200 : 500)) throw new Error(`Bad number for ${k}`);
      out[`p_${k}`] = n;
      continue;
    }
    const kind = KINDS[k];
    if (!kind) throw new Error(`No setting called ${k}`);
    let v = raw === 'null' ? null : kind !== 'string' ? JSON.parse(raw) : raw.startsWith('@') ? (await readFile(raw.slice(1), 'utf8')).trim() : raw;
    if (v !== null && (typeof v !== kind || (k === 'names' && !(Array.isArray(v) && v.every((n) => typeof n === 'string'))))) throw new Error(`${k} should be a ${k === 'names' ? 'list of names' : kind}`);
    if (k === 'monthlyCap' && v !== null && !(v >= 0 && v <= 500)) throw new Error('monthlyCap goes from 0 to 500');
    if (k === 'quality' && v !== null && !['low', 'medium', 'high'].includes(v)) throw new Error('quality is low, medium or high');
    if (kind === 'string' && v?.length > 2000) throw new Error(`${k} is too long (2,000 letters)`);
    patch[k] = v;
  }
  if (Object.keys(patch).length) out.p_patch = patch;
  return out;
}

async function run([what, ...words]) {
  const token = adminToken();
  if (what === 'off') {
    await rpc('ec_printer_off', { p_admin: token });
    console.log('The printer PC is turned off. If it was lost, delete its key on OpenAI’s site too.');
    return;
  }
  if (what === 'set') {
    const { rev } = await rpc('ec_printer_set', { p_admin: token, ...await parseSettings(words) });
    for (let i = 0; i < 12; i++) {
      const { pc } = await rpc('ec_printer_status', { p_admin: token });
      if (pc?.status?.rev === rev) { console.log('Saved, and the PC has it.'); return; }
      await new Promise((r) => setTimeout(r, 2500));
    }
    console.log('Saved. The PC hasn’t picked it up yet; it will when it’s on.');
    return;
  }
  if (what) throw new Error('Use: printer.mjs [set key=value … | off]');
  const [{ pc, settings, limits, build }, { drawings, jobs }] = await Promise.all([rpc('ec_printer_status', { p_admin: token }), rpc('ec_print_log', { p_admin: token })]);
  const when = (t) => (t ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never');
  if (!pc) console.log('No printer PC set up yet (print-center/README.md)');
  else {
    const s = pc.status;
    console.log(`${pc.name}: version ${pc.version}, last checked in ${when(pc.lastSeen)}${build ? ` (newest version: ${build.version})` : ''}`);
    if (s) console.log(`  Printing: ${s.printer || 'ready'}\n  Drawing:  ${s.drawing || 'ready'}${s.lastDrawError ? ` (last problem: ${s.lastDrawError})` : ''}\n  This month: ${s.month.drawings} drawings, about $${s.month.dollars.toFixed(2)}\n  Printers there: ${(s.printers ?? []).map((p) => p.name).join(', ')}${s.badBuild ? `\n  Version ${s.badBuild} wouldn’t start there` : ''}`);
  }
  console.log(`\nLimits: ${limits.draws_per_day} drawings, ${limits.prints_per_day} pages a day\nSettings that aren’t the defaults: ${JSON.stringify(settings.data, null, 2)}`);
  console.log('\nDrawings'); for (const d of drawings) console.log(`  ${when(d.created_at)}  ${d.status.padEnd(8)} ${d.from_id ? 'Change: ' : ''}${d.idea}${d.words ? ` (words: ${d.words})` : ''}`);
  console.log('\nPrinted'); for (const j of jobs) console.log(`  ${when(j.created_at)}  ${j.status.padEnd(8)} ${(j.who || '-').padEnd(8)} ${j.title}${j.error ? ` (${j.error})` : ''}`);
  if (pc?.status) { console.log('\nIts log'); for (const l of pc.status.log) console.log(`  ${when(l.at)}  ${l.text}`); }
}

if (import.meta.url === `file://${process.argv[1]}`) await run(process.argv.slice(2));
