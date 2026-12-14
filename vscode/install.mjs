// Packs vscode/ into a VSIX and installs it into VS Code:
//   node vscode/install.mjs              build and install (or update)
//   node vscode/install.mjs --out FILE   only write the VSIX, to install
//                                        from VS Code's Extensions view
// No vsce and no downloads: a VSIX is a plain zip, so the few bytes of zip
// framing are written here with node:zlib. Bump "version" in package.json
// when extension.js changes, so VS Code treats the install as an update.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const here = new URL('.', import.meta.url);
const read = (name) => readFileSync(new URL(name, here));

/** Text safe inside an XML element or attribute. */
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The extension's manifest, as package.json says. */
export const manifestOf = () => JSON.parse(read('package.json'));

/** The VSIX's entries, as [name, bytes] pairs. */
export function vsixEntries(pkg = manifestOf()) {
  const contentTypes = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
</Types>
`;
  const manifest = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${xml(pkg.name)}" Version="${xml(pkg.version)}" Publisher="${xml(pkg.publisher)}" />
    <DisplayName>${xml(pkg.displayName)}</DisplayName>
    <Description xml:space="preserve">${xml(pkg.description)}</Description>
    <Categories>Other</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="${xml(pkg.engines.vscode)}" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace" />
      <Property Id="Microsoft.VisualStudio.Code.ExecutesCode" Value="true" />
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
  </Assets>
</PackageManifest>
`;
  return [
    ['[Content_Types].xml', Buffer.from(contentTypes)],
    ['extension.vsixmanifest', Buffer.from(manifest)],
    ['extension/package.json', read('package.json')],
    ['extension/extension.js', read('extension.js')],
  ];
}

/** A minimal zip: deflated entries, UTF-8 names, fixed 1980-01-01 timestamps. */
export function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name);
    const packed = deflateRawSync(data);
    // Fields shared by the local header and the central record.
    const shared = Buffer.alloc(26);
    shared.writeUInt16LE(20, 0); // version needed
    shared.writeUInt16LE(0x0800, 2); // UTF-8 names
    shared.writeUInt16LE(8, 4); // deflate
    shared.writeUInt16LE(0, 6); // time
    shared.writeUInt16LE(0x21, 8); // date: 1980-01-01
    shared.writeUInt32LE(crc32(data), 10);
    shared.writeUInt32LE(packed.length, 14);
    shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(nameBuf.length, 22);
    shared.writeUInt16LE(0, 24); // extra length
    const local = Buffer.concat([u32(0x04034b50), shared, nameBuf, packed]);
    // Central-only tail: comment length, disk, internal and external attributes (all 0), local offset.
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    centrals.push(Buffer.concat([u32(0x02014b50), u16(20) /* made by */, shared, tail, nameBuf]));
    locals.push(local);
    offset += local.length;
  }
  const central = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

function u16(n) { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; }
function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }

/** Whether VS Code's `code` command is on PATH. */
function hasCode() {
  const res =
    process.platform === 'win32'
      ? spawnSync('where', ['code'], { stdio: 'ignore' })
      : spawnSync('sh', ['-c', 'command -v code'], { stdio: 'ignore' });
  return res.status === 0;
}

/** Install a VSIX with VS Code's `code` command; returns its exit status. */
function install(vsix) {
  if (!hasCode()) {
    console.error(
      "VS Code's `code` command isn't on PATH. Add it (in VS Code: \"Shell Command: Install 'code' command in PATH\" on macOS; " +
        'the "Add to PATH" install option on Windows), or run with --out FILE and install the VSIX from the Extensions view ("Install from VSIX...").',
    );
    return 1;
  }
  // `code` is a .cmd on Windows, which Node only spawns through a shell.
  const res =
    process.platform === 'win32'
      ? spawnSync(`code --install-extension "${vsix}" --force`, { stdio: 'inherit', shell: true })
      : spawnSync('code', ['--install-extension', vsix, '--force'], { stdio: 'inherit' });
  if (res.error) throw res.error;
  return res.status ?? 1;
}

function main(argv) {
  const pkg = manifestOf();
  const id = `${pkg.publisher}.${pkg.name}`;
  const at = argv.indexOf('--out');
  if (at !== -1) {
    const out = argv[at + 1];
    if (!out) {
      console.error('--out needs a file name, like --out lore-board.vsix');
      return 2;
    }
    writeFileSync(resolve(out), zip(vsixEntries(pkg)));
    console.log(`Wrote ${resolve(out)} (${id}@${pkg.version}). In VS Code: Extensions view → "..." → "Install from VSIX...".`);
    return 0;
  }
  const dir = mkdtempSync(join(tmpdir(), 'lore-board-'));
  const vsix = join(dir, `${pkg.name}-${pkg.version}.vsix`);
  try {
    writeFileSync(vsix, zip(vsixEntries(pkg)));
    const status = install(vsix);
    if (status === 0) console.log(`Installed ${id}@${pkg.version}. If the Board button doesn't appear, run "Developer: Reload Window".`);
    return status;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
