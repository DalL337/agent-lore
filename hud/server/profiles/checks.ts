// Built-in checks (docs/plans/profile-system.md, D4, slice 6): the four
// declarative checks LORE runs itself, for a requirement whose check is
// `builtin:<name>`. They read files and run nothing: no code from a profile,
// no network. Each reads only files git lists in the checkout (tracked, or
// untracked and not ignored; LORE's own folders left out), follows no link,
// and answers in one line saying what it found, which a task records as the
// requirement's evidence or the reason it failed.
//
// A profile's arguments were checked when it was validated, but the project
// sets parameter values of its own, so each value is checked again here.

import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { globMatcher } from './glob.ts';
import { BUILTINS, INSIDE, PATH_ARGS, repoPath } from './schema.ts';
import { repoFiles } from './staffing.ts';
import { shown } from './units.ts';

export interface CheckResult {
  passed: boolean;
  /** What it found, in one line. */
  says: string;
}

/** Files larger than this aren't read: a check reads documents and manifests, not build output. */
const MAX_READ = 4 * 1024 * 1024;
const NAMED = 3;

/** The files a check can see in a checkout. Listed once for all the checks a task runs. */
export const checkableFiles = (root: string): string[] => repoFiles(root);

/** Run one built-in check against the checkout at `root`. */
export function runBuiltin(name: string, args: Record<string, string>, root: string, files: readonly string[]): CheckResult {
  if (!Object.hasOwn(BUILTINS, name)) return { passed: false, says: `LORE has no built-in check "${shown(name)}"` };
  const takes = BUILTINS[name];
  root = path.resolve(root);
  for (const key of Object.keys(takes)) {
    const value = args[key];
    if (typeof value !== 'string' || !value.trim()) return { passed: false, says: `its ${key} has no value` };
    if (value.startsWith('param:')) return { passed: false, says: `its ${key} is ${value}, and the project hasn't set that parameter` };
    if (PATH_ARGS.has(key) && !repoPath(value)) return { passed: false, says: `its ${key}, "${shown(value)}", ${INSIDE}` };
  }
  switch (name) {
    case 'file-exists': {
      const found = fileIn(root, files, args.path);
      return found.problem ? { passed: false, says: found.problem } : { passed: true, says: `${shown(args.path)} is there` };
    }
    case 'glob-matches': {
      const matches = files.filter(globMatcher(args.glob));
      if (!matches.length) return { passed: false, says: `no file matches ${shown(args.glob)}` };
      const some = matches.slice(0, NAMED).map(shown).join(', ');
      return { passed: true, says: `${matches.length} file${matches.length === 1 ? ' matches' : 's match'} ${shown(args.glob)}: ${some}${matches.length > NAMED ? `, +${matches.length - NAMED}` : ''}` };
    }
    case 'json-valid': {
      const read = textOf(root, files, args.path);
      if ('problem' in read) return { passed: false, says: read.problem };
      try {
        JSON.parse(read.text);
      } catch (err) {
        return { passed: false, says: `${shown(args.path)} isn't valid JSON: ${shown(oneLine((err as Error).message))}` };
      }
      return { passed: true, says: `${shown(args.path)} is valid JSON` };
    }
    case 'heading-present': {
      const read = textOf(root, files, args.path);
      if ('problem' in read) return { passed: false, says: read.problem };
      const wanted = plain(args.heading);
      const line = headings(read.text).find((h) => plain(h.text) === wanted)?.line;
      return line
        ? { passed: true, says: `${shown(args.path)} has the heading "${shown(oneLine(args.heading))}" (line ${line})` }
        : { passed: false, says: `${shown(args.path)} has no heading "${shown(oneLine(args.heading))}"` };
    }
  }
  return { passed: false, says: `LORE has no built-in check "${shown(name)}"` };
}

/** A regular file git lists here, not a link: its absolute path, or why not. */
function fileIn(root: string, files: readonly string[], rel: string): { full?: string; problem?: string } {
  const own = ['lore/', '.lore/', '.research/'].find((dir) => rel.startsWith(dir));
  if (own) return { problem: `${shown(rel)} is in LORE's own ${own}, which checks don't read` };
  if (!files.includes(rel)) return { problem: `${shown(rel)} isn't in the repository (git lists no such file here)` };
  const full = path.join(root, ...rel.split('/'));
  let stat;
  try {
    stat = lstatSync(full);
  } catch {
    return { problem: `${shown(rel)} is listed by git but missing from the checkout` };
  }
  if (stat.isSymbolicLink()) return { problem: `${shown(rel)} is a link, and LORE doesn't follow links` };
  if (!stat.isFile()) return { problem: `${shown(rel)} isn't a file` };
  // A folder on the way that is a link could lead outside the checkout.
  let dir = path.dirname(full);
  while (dir.length > root.length && dir.startsWith(root)) {
    try {
      if (lstatSync(dir).isSymbolicLink()) return { problem: `${shown(rel)} is reached through a link, and LORE doesn't follow links` };
    } catch {
      break;
    }
    dir = path.dirname(dir);
  }
  return { full };
}

/** A listed file's text, as UTF-8 with any byte-order mark dropped. */
function textOf(root: string, files: readonly string[], rel: string): { text: string } | { problem: string } {
  const found = fileIn(root, files, rel);
  if (found.problem) return { problem: found.problem };
  const bytes = readFileSync(found.full!);
  if (bytes.length > MAX_READ) return { problem: `${shown(rel)} is ${Math.round(bytes.length / 1024 / 1024)} MiB, more than a check reads` };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { problem: `${shown(rel)} isn't UTF-8 text` };
  }
  return { text: text.charCodeAt(0) === 0xfeff ? text.slice(1) : text };
}

const oneLine = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 160 ? `${flat.slice(0, 157)}...` : flat;
};
/** A heading as compared: case and runs of spaces don't count. */
const plain = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** The headings of a markdown text, with their line numbers: ATX (`## Text`) and setext (underlined), outside fenced code. */
export function headings(text: string): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  const lines = text.split(/\r\n|\r|\n/);
  let fence: string | null = null;
  let paragraph: { text: string; line: number } | null = null;
  lines.forEach((raw, i) => {
    const opens = /^ {0,3}(`{3,}|~{3,})/.exec(raw);
    if (fence !== null) {
      if (opens && opens[1][0] === fence[0] && opens[1].length >= fence.length && /^ {0,3}(`+|~+)\s*$/.test(raw)) fence = null;
      return;
    }
    if (opens) {
      fence = opens[1];
      paragraph = null;
      return;
    }
    const atx = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(raw);
    if (atx) {
      out.push({ text: atx[2] ?? '', line: i + 1 });
      paragraph = null;
      return;
    }
    if (paragraph && /^ {0,3}(=+|-+)[ \t]*$/.test(raw)) {
      out.push(paragraph);
      paragraph = null;
      return;
    }
    paragraph = raw.trim() && !/^ {4}/.test(raw) ? (paragraph ?? { text: raw.trim(), line: i + 1 }) : null;
    if (paragraph && paragraph.line !== i + 1) paragraph = { text: `${paragraph.text} ${raw.trim()}`, line: paragraph.line };
  });
  return out;
}
