// Publish the working copy as the test site, …/Ervin-Central/beta/, without touching the live app.
//   node scripts/publish-beta.mjs           # build, check, push
//   node scripts/publish-beta.mjs --build <folder>   # only build it, to look at locally
//
// It works in a throwaway checkout of origin/main, replaces only beta/, and stops if anything else would
// change. Only the files listed here are copied, so nothing private or half-finished can slip in.

import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const COPY = ['js', 'css', 'assets', 'index.html', 'favicon.ico', 'data/site.json', 'data/wear.json'];

async function build(out) {
  await rm(out, { recursive: true, force: true });
  await mkdir(join(out, 'data'), { recursive: true });
  for (const f of COPY) await cp(join(root, f), join(out, f), { recursive: true, filter: (p) => !p.endsWith('.DS_Store') });

  // Its own version, new every time, so an open beta refreshes itself and devices.mjs can tell it apart.
  const { v } = JSON.parse(await readFile(join(root, 'version.json'), 'utf8'));
  const stamp = `b${new Date().toISOString().replace(/\D/g, '').slice(2, 12)}`;
  let html = await readFile(join(out, 'index.html'), 'utf8');
  html = html.replaceAll(`?v=${v}"`, `?v=${stamp}"`)
    .replace('apple-mobile-web-app-title" content="Ervin Central"', 'apple-mobile-web-app-title" content="Ervin Test"')
    .replace('<title>Ervin Central</title>', '<title>Ervin Central (test)</title>');
  await writeFile(join(out, 'index.html'), html);
  await writeFile(join(out, 'version.json'), `{ "v": "${stamp}" }\n`);

  for (const f of (await readdir(root)).filter((x) => x.endsWith('.webmanifest'))) {
    const m = JSON.parse(await readFile(join(root, f), 'utf8'));
    await writeFile(join(out, f), `${JSON.stringify({ ...m, name: 'Ervin Central (test)', short_name: 'Ervin Test' }, null, 2)}\n`);
  }
  return stamp;
}

if (process.argv[2] === '--build') {
  if (!process.argv[3]) { console.error('Usage: node scripts/publish-beta.mjs --build <folder>'); process.exit(1); }
  console.log(`Built ${await build(join(process.argv[3], 'beta'))}`);
} else {
  execFileSync(process.execPath, ['--test', 'tests/*.test.mjs', 'private/tests/*.test.mjs'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  const tree = await mkdtemp(join(tmpdir(), 'ervin-beta-'));
  const git = (...a) => execFileSync('git', a, { cwd: tree, encoding: 'utf8' }).trim();
  execFileSync('git', ['fetch', '-q', 'origin', 'main'], { cwd: root });
  execFileSync('git', ['worktree', 'add', '-q', '--detach', tree, 'origin/main'], { cwd: root });
  try {
    const stamp = await build(join(tree, 'beta'));
    git('add', '-A');
    const other = git('diff', '--cached', '--name-only').split('\n').filter((f) => f && !f.startsWith('beta/'));
    if (other.length) throw new Error(`Stopped: this would change the live site (${other.join(', ')})`);
    git('commit', '-q', '-m', `Beta ${stamp}: test copy at beta/, live app unchanged\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`);
    git('push', '-q', 'origin', 'HEAD:main');
    console.log(`Published ${stamp} (${git('rev-parse', '--short', 'HEAD')}) → https://mattjervin.github.io/Ervin-Central/beta/`);
  } finally {
    execFileSync('git', ['worktree', 'remove', '--force', tree], { cwd: root });
  }
}
