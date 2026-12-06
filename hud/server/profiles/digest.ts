// How LORE fingerprints a profile or professional (docs/plans/profile-system.md):
// one SHA-256 over the unit's files, so approval, the lock and drift checks
// can name exactly what was approved. Formatting that changes nothing a
// reader or LORE sees doesn't change the digest: line endings and a
// byte-order mark (a checkout with autocrlf is not an edit), and the layout
// of a JSON file (key order, spacing). Anything else does.

import { createHash } from 'node:crypto';

/** Text as LORE reads and hashes it: no byte-order mark, LF line endings. */
export function normalizeText(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

/** JSON with its keys sorted and no spacing: one value, one text, however it was written. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

function canonicalContent(name: string, text: string): string {
  const normal = normalizeText(text);
  if (!name.endsWith('.json')) return normal;
  try {
    return canonicalJson(JSON.parse(normal));
  } catch {
    return normal; // not JSON: the unit is invalid anyway, and its text is what was there
  }
}

/**
 * A unit's digest, `sha256:<hex>`: its files in name order, each framed by
 * its name and length so no two sets of files hash alike.
 */
export function digestFiles(files: { name: string; text: string }[]): string {
  const hash = createHash('sha256').update('lore-unit/1\n');
  for (const file of [...files].sort(byName)) {
    const content = canonicalContent(file.name, file.text);
    hash.update(`${file.name}\n${Buffer.byteLength(content)}\n`).update(content).update('\n');
  }
  return `sha256:${hash.digest('hex')}`;
}

/** The digest as people compare it: the algorithm and the first 12 hex digits. */
export const shortDigest = (digest: string) => digest.slice(0, 'sha256:'.length + 12);

/**
 * Keys that appear twice in one object. JSON.parse keeps the last one
 * silently, so a reviewer reading the file could approve a value LORE never
 * sees. `text` must already be valid JSON.
 */
export function duplicateKeys(text: string): string[] {
  const found: string[] = [];
  // One entry per open object or array; arrays hold no keys.
  const stack: ({ keys: Set<string>; expectKey: boolean } | null)[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      const top = stack.at(-1);
      if (top?.expectKey) {
        const key = JSON.parse(text.slice(i, j + 1)) as string;
        if (top.keys.has(key)) found.push(key);
        else top.keys.add(key);
        top.expectKey = false;
      }
      i = j;
    } else if (c === '{') stack.push({ keys: new Set(), expectKey: true });
    else if (c === '[') stack.push(null);
    else if (c === '}' || c === ']') stack.pop();
    else if (c === ',') {
      const top = stack.at(-1);
      if (top) top.expectKey = true;
    }
  }
  return found;
}
