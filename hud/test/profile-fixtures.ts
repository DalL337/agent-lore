// Scratch folders of profiles and professionals, for the profile tests.

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { policyNames } from '../server/profiles/units.ts';
import { emptyRepo } from './helpers.ts';

export const CATALOG = fileURLToPath(new URL('../../suite/catalog', import.meta.url));
export const SUITE = fileURLToPath(new URL('../../suite/lore', import.meta.url));
/** The suite's policy names, which no unit id may start with. */
export const RESERVED = policyNames(path.join(SUITE, 'policies'));

export type Json = Record<string, unknown>;
export interface Spec {
  manifest: Json | string;
  /** The document; null leaves it out. Defaults to a short one. */
  doc?: string | null;
  /** Other files to put in the unit's folder. */
  extra?: Record<string, string>;
  /** Which manifest file to write, when not the manifest's own kind. */
  file?: 'professional' | 'profile';
}

/** A folder of units: each key is <id>/<version>, or any path for a file of its own. */
export async function units(specs: Record<string, Spec>, files: Record<string, string> = {}): Promise<string> {
  const dir = await emptyRepo();
  for (const [where, spec] of Object.entries(specs)) {
    const folder = path.join(dir, where);
    await mkdir(folder, { recursive: true });
    const kind = spec.file ?? (typeof spec.manifest === 'string' ? 'professional' : (spec.manifest.kind as string));
    const manifest = typeof spec.manifest === 'string' ? spec.manifest : `${JSON.stringify(spec.manifest, null, 2)}\n`;
    await writeFile(path.join(folder, kind === 'profile' ? 'profile.json' : 'professional.json'), manifest);
    if (spec.doc !== null) await writeFile(path.join(folder, kind === 'profile' ? 'PROFILE.md' : 'ROLE.md'), spec.doc ?? '# A unit\n\nSee the manifest.\n');
    for (const [name, text] of Object.entries(spec.extra ?? {})) await writeFile(path.join(folder, name), text);
  }
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await writeFile(path.join(dir, rel), text);
  }
  return dir;
}
