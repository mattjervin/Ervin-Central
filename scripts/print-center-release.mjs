// Send a new version of Print Center to the Windows PC, which installs it by itself within a minute or so.
//   node scripts/print-center-release.mjs          # test, build, sign, upload
//   node scripts/print-center-release.mjs key      # once: make the signing key, print its public half
// Bump `version` in print-center/engine.go first. Needs Go (GO=/path/to/go if it isn't on the PATH).
// The PC refuses anything not signed with the key in this Mac's keychain. Losing that key means
// installing by hand once more. To undo a release, release the old code under a higher version.

import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { adminToken, root, rpc } from './admin.mjs';

const ITEM = 'ervin-central-print-center-signing';
const publicHalf = (key) => createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
const saved = () => execFileSync('security', ['find-generic-password', '-s', ITEM, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const load = (b64) => createPrivateKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'pkcs8' });

if (process.argv[2] === 'key') {
  let b64;
  try { b64 = saved(); } catch {
    b64 = generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
    execFileSync('security', ['-i'], { input: `add-generic-password -a ervin-central -s ${ITEM} -w ${b64}\n` }); // stdin, so it never shows in a process list
    if (saved() !== b64) throw new Error('The keychain didn’t keep the key');
  }
  console.log(publicHalf(load(b64)));
  process.exit();
}

const key = load(saved());
const dir = new URL('print-center/', root);
const version = (await readFile(new URL('engine.go', dir), 'utf8')).match(/^var version = "(\d+\.\d+\.\d+)"/m)[1];
if (!(await readFile(new URL('update.go', dir), 'utf8')).includes(`"${publicHalf(key)}"`)) throw new Error('The key in update.go isn’t this Mac’s key');
const admin = adminToken();
const { build } = await rpc('ec_printer_status', { p_admin: admin });
const num = (v) => v.split('.').reduce((n, x) => n * 1000 + Number(x), 0);
if (build && num(version) <= num(build.version)) throw new Error(`Version ${build.version} is already out. Bump the version in engine.go.`);

execFileSync('./build.sh', { cwd: dir, stdio: 'inherit' });
const exe = await readFile(new URL('dist/PrintCenter.exe', dir));
const sha256 = createHash('sha256').update(exe).digest('hex');
const text = Buffer.from(`print-center\n${version}\n${sha256}`);
const signature = sign(null, text, key);
if (!verify(null, text, createPublicKey(key), signature)) throw new Error('Bad signature');

const SIZE = 700_000;
const chunks = Math.ceil(exe.length / SIZE);
for (let n = 0; n < chunks; n++) await rpc('ec_app_chunk', { p_admin: admin, p_version: version, p_n: n, p_data: exe.subarray(n * SIZE, (n + 1) * SIZE).toString('base64') });
await rpc('ec_app_release', { p_admin: admin, p_version: version, p_sha256: sha256, p_signature: signature.toString('base64'), p_chunks: chunks });
console.log(`Print Center ${version} is out. The PC picks it up by itself; check with: node scripts/printer.mjs`);
