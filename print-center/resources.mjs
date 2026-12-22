// Writes rsrc_windows_amd64.syso: the .exe's icon, version details and manifest, as a small object file the
// Go linker picks up by itself. No tools needed besides Node.   node resources.mjs <version> <png>...
import { readFileSync, writeFileSync } from 'node:fs';

const [version, ...pngs] = process.argv.slice(2);
const u16 = (...n) => { const b = Buffer.alloc(n.length * 2); n.forEach((v, i) => b.writeUInt16LE(v, i * 2)); return b; };
const u32 = (...n) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32LE(v >>> 0, i * 4)); return b; };
const pad4 = (b) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
const wide = (s) => Buffer.from(`${s}\0`, 'utf16le');

const icons = pngs.map((f) => { const data = readFileSync(f); return { data, w: data.readUInt32BE(16) }; });
const group = Buffer.concat([u16(0, 1, icons.length), ...icons.map(({ data, w }, i) => Buffer.concat([Buffer.from([w & 255, w & 255, 0, 0]), u16(1, 32), u32(data.length), u16(i + 1)]))]);

// VERSIONINFO blocks: length, value length, type, key, padding, value, padding, children
function block(key, type, value, children = []) {
  const head = pad4(Buffer.concat([u16(0, value ? (type ? value.length / 2 : value.length) : 0, type), wide(key)]));
  let b = Buffer.concat([head, value ?? Buffer.alloc(0)]);
  for (const c of children) b = Buffer.concat([pad4(b), c]);
  b.writeUInt16LE(b.length, 0);
  return b;
}
const [a, b, c] = version.split('.').map(Number);
const fixed = u32(0xfeef04bd, 0x10000, (a << 16) | b, c << 16, (a << 16) | b, c << 16, 0x3f, 0, 0x40004, 1, 0, 0, 0);
const strings = { CompanyName: 'Ervin Central', FileDescription: 'Ervin Central Print Center', FileVersion: version, InternalName: 'PrintCenter', OriginalFilename: 'PrintCenter.exe', ProductName: 'Print Center', ProductVersion: version };
const info = block('VS_VERSION_INFO', 0, fixed, [
  block('StringFileInfo', 1, null, [block('040904b0', 1, null, Object.entries(strings).map(([k, v]) => block(k, 1, wide(v))))]),
  block('VarFileInfo', 1, null, [block('Translation', 0, u16(0x409, 1200))]),
]);

const manifest = Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
<dependency><dependentAssembly><assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*"/></dependentAssembly></dependency>
<trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges><requestedExecutionLevel level="asInvoker" uiAccess="false"/></requestedPrivileges></security></trustInfo>
<compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application><supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/></application></compatibility>
<application xmlns="urn:schemas-microsoft-com:asm.v3"><windowsSettings><dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2, system</dpiAwareness></windowsSettings></application>
</assembly>`);

// Resource tree: type → id → language → data. Ids must be in order.
const tree = [[3, icons.map((i, n) => [n + 1, i.data])], [14, [[1, group]]], [16, [[1, info]]], [24, [[1, manifest]]]];
const leaves = tree.flatMap(([, ids]) => ids);
const dirSize = (n) => 16 + 8 * n;
let at = dirSize(tree.length);
const typeAt = tree.map(([, ids]) => { const p = at; at += dirSize(ids.length); return p; });
const idAt = leaves.map(() => { const p = at; at += dirSize(1); return p; });
const entryAt = leaves.map(() => { const p = at; at += 16; return p; });
const dataAt = leaves.map(([, d]) => { at = (at + 7) & ~7; const p = at; at += d.length; return p; });
const sec = Buffer.alloc((at + 7) & ~7);
const dir = (p, entries) => { u16(0, entries.length).copy(sec, p + 12); entries.forEach(([id, off, sub]) => { u32(id, sub ? (off | 0x80000000) : off).copy(sec, p + 16); p += 8; }); };
dir(0, tree.map(([type], i) => [type, typeAt[i], true]));
let n = 0;
tree.forEach(([, ids], i) => dir(typeAt[i], ids.map(([id]) => [id, idAt[n++], true])));
leaves.forEach(([, d], i) => { dir(idAt[i], [[0x409, entryAt[i], false]]); u32(dataAt[i], d.length, 0, 0).copy(sec, entryAt[i]); d.copy(sec, dataAt[i]); });

// COFF: header, one section, a relocation per leaf (its address becomes image-relative), one symbol
const relocs = Buffer.concat(entryAt.map((p) => Buffer.concat([u32(p, 0), u16(3)])));
const relocAt = 60 + sec.length, symAt = relocAt + relocs.length;
writeFileSync(new URL('rsrc_windows_amd64.syso', import.meta.url), Buffer.concat([
  u16(0x8664, 1), u32(0, symAt, 1), u16(0, 0),
  Buffer.from('.rsrc\0\0\0'), u32(0, 0, sec.length, 60, relocAt, 0), u16(leaves.length, 0), u32(0x40000040),
  sec, relocs,
  Buffer.from('.rsrc\0\0\0'), u32(0), u16(1, 0), Buffer.from([3, 0]), u32(4),
]));
