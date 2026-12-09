#!/usr/bin/env node
// profile-check.mjs — the hired staff's guard (LORE.md §1: hired staff
// requirements, as locked, add to the policies within their scope).
//
// The owner activates staff into lore/profiles/lock.json, and agents work
// under it through task records in .lore/tasks/ (`lore task`). This guard
// checks that what's on disk is what was approved, and that work on this
// branch went through a task:
//   E1  the lock or its ledger isn't what LORE wrote (edited by hand, history changed)
//   E2  a locked unit changed or is gone, or is locked without the owner's approval
//   E3  project.json changed since the owner activated it
//   E4  a task record edited by hand, or closed without `lore task close`
//   E5  a file this branch changed is in a role's scope, and no task on the branch has that role
//   W1  a file this branch changed is outside every path its tasks declared
//   W2  a card in the board's done column whose linked task isn't closed
//
// Task records are private to the machine that opened them, so E4, E5, W1
// and W2 run where the records are (a developer's checkout), not in CI. A
// role scoped only by kinds of work can't be checked from a diff: the kind
// is what the task declares. Like the ledger, a record shows an edit; it
// doesn't stop someone who rewrites every hash after it.
//
// Zero dependencies. Usage:
//   node lore/scripts/profile-check.mjs [repo-root] [--base <ref>] [--tasks <dir>] [--board <file>]
// --base is what the branch is compared with (default: where it left
// origin's default branch, else main or master).
// Exit 1 on errors. The checks are the policy; the implementation is fungible.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

const args = process.argv.slice(2);
const VALUED = new Set(['--base', '--tasks', '--board']);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const START = resolve(args.find((a, i) => !a.startsWith('--') && !VALUED.has(args[i - 1])) ?? '.');

const errors = [];
const warnings = [];
const err = (code, where, message) => errors.push([code, where, message]);
const warn = (code, where, message) => warnings.push([code, where, message]);

function git(cwd, list) {
  try {
    return execFileSync('git', list, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).trim();
  } catch {
    return null;
  }
}

const here = resolve(git(START, ['rev-parse', '--show-toplevel']) ?? START);
const firstWorktree = /^worktree (.+)$/m.exec((git(here, ['worktree', 'list', '--porcelain']) ?? '').split(/\r?\n\r?\n/)[0] ?? '')?.[1];
const main = firstWorktree ? resolve(firstWorktree) : here;
// lore/profiles/ in this checkout when lore/ is shared on its branch, else in the main checkout.
const PROFILES = existsSync(join(here, 'lore', 'profiles')) ? join(here, 'lore', 'profiles') : join(main, 'lore', 'profiles');
const TASKS = opt('--tasks') ? resolve(opt('--tasks')) : join(main, '.lore', 'tasks');
const BOARD = opt('--board') ? resolve(opt('--board')) : join(main, '.lore', 'board.json');

// ── Digests, as LORE takes them (hud/server/profiles/digest.ts) ──────

const normal = (text) => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n?/g, '\n');
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
const sha = (text) => `sha256:${createHash('sha256').update(text).digest('hex')}`;
function digestFiles(files) {
  const hash = createHash('sha256').update('lore-unit/1\n');
  for (const f of [...files].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    let content = normal(f.text);
    if (f.name.endsWith('.json')) {
      try {
        content = canonical(JSON.parse(content));
      } catch {
        // not JSON: its text is what was there
      }
    }
    hash.update(`${f.name}\n${Buffer.byteLength(content)}\n`).update(content).update('\n');
  }
  return `sha256:${hash.digest('hex')}`;
}
const SYSTEM = new Set(['.ds_store', 'desktop.ini', 'thumbs.db']);
function unitDigest(dir) {
  const files = [];
  for (const name of readdirSync(dir).sort()) {
    if (SYSTEM.has(name.toLowerCase()) || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (!statSync(full).isFile()) continue;
    try {
      files.push({ name, text: new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(full)) });
    } catch {
      // not UTF-8: LORE leaves it out of the digest too
    }
  }
  return digestFiles(files);
}

// ── Globs, as LORE reads them (hud/server/profiles/glob.ts) ──────────

function segment(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const close = c === '{' ? text.indexOf('}', i) : -1;
    const inside = close > i ? text.slice(i + 1, close) : '';
    if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else if (close > i && inside.includes(',') && !inside.includes('{')) {
      out += `(?:${inside.split(',').map(segment).join('|')})`;
      i = close;
    } else out += c.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  }
  return out;
}
function globRegExp(glob) {
  const parts = glob.replace(/^(\.\/)+/, '').split('/');
  if (parts.length > 1 && parts.at(-1) === '') parts[parts.length - 1] = '**';
  const segments = parts.filter((s, i) => !(s === '**' && parts[i - 1] === '**'));
  const source = segments.map((s, i) => (s === '**' ? (i === segments.length - 1 ? '.*' : '(?:[^/]*/)*') : segment(s) + (i === segments.length - 1 ? '' : '/'))).join('');
  return new RegExp(`^${source}$`);
}

// ── The lock and its ledger ──────────────────────────────────────────

/** A path as people read it: relative inside this checkout, absolute outside it (the main checkout, from a worktree). */
const rel = (p) => {
  const r = relative(here, p);
  return (r && !r.startsWith('..') && !isAbsolute(r) ? r : p).split(/[\\/]/).join('/');
};
const readJson = (file) => JSON.parse(normal(readFileSync(file, 'utf8')));
const LOCK = join(PROFILES, 'lock.json');
let lock = null;

if (existsSync(LOCK)) {
  const where = rel(LOCK);
  try {
    lock = readJson(LOCK);
  } catch (e) {
    err('E1', where, `can't be read: ${e.message}`);
  }
  const ledgerFile = join(PROFILES, 'ledger.jsonl');
  const entries = [];
  if (existsSync(ledgerFile)) {
    const lines = normal(readFileSync(ledgerFile, 'utf8')).split('\n');
    if (lines.at(-1) === '') lines.pop();
    const known = new Set();
    lines.forEach((line, i) => {
      const hash = sha(line);
      let e = null;
      try {
        e = JSON.parse(line);
      } catch {
        err('E1', `${rel(ledgerFile)}:${i + 1}`, 'not a JSON entry: the ledger was edited by hand');
      }
      if (e && (e.prev === null ? i !== 0 : !known.has(e.prev))) err('E1', `${rel(ledgerFile)}:${i + 1}`, "names a line that isn't before it: an earlier line was edited, removed or moved");
      known.add(hash);
      if (e) entries.push({ ...e, hash });
    });
  }
  if (lock) {
    const last = entries.filter((e) => ['activate', 'remove', 'rollback'].includes(e.event)).at(-1);
    const digest = digestFiles([{ name: 'lock.json', text: JSON.stringify(lock) }]);
    if (!last) err('E1', where, "isn't in the ledger: `lore profile activate` didn't write it");
    else if (last.lock !== digest) err('E1', where, "isn't the lock the ledger's last activation wrote: it was edited by hand");
    const approvals = new Map(entries.filter((e) => e.event === 'approve' && e.by === 'owner').map((e) => [e.hash, e.digest]));
    for (const u of Array.isArray(lock.units) ? lock.units : []) {
      const [id, version] = String(u.ref).split('@');
      const dir = join(PROFILES, ...id.split('/'), version);
      if (!existsSync(dir)) err('E2', `${rel(dir)}/`, `${u.ref} is locked, and its folder is gone`);
      else if (unitDigest(dir) !== u.digest) err('E2', `${rel(dir)}/`, `${u.ref} changed since the owner approved it: the owner approves it again and activates`);
      if (approvals.get(u.approval) !== u.digest) err('E2', where, `${u.ref} is locked without the owner's approval of its digest in the ledger`);
    }
    const projectFile = join(PROFILES, 'project.json');
    const project = existsSync(projectFile) ? digestFiles([{ name: 'project.json', text: readFileSync(projectFile, 'utf8') }]) : '';
    if (project !== lock.project?.digest) err('E3', rel(projectFile), `${project ? 'changed' : 'is gone'} since the owner activated the lock: what it says now isn't active`);
  }
}

// ── Task records ─────────────────────────────────────────────────────

const OPEN = new Set(['pending', 'failed', 'blocked']);
const tasks = [];
if (existsSync(TASKS)) {
  for (const name of readdirSync(TASKS).filter((f) => f.endsWith('.json')).sort()) {
    const where = `${rel(join(TASKS, name))}`;
    let r;
    try {
      r = readJson(join(TASKS, name));
    } catch (e) {
      err('E4', where, `can't be read: ${e.message}`);
      continue;
    }
    if (!r || r.schema !== 1 || !Array.isArray(r.items) || !Array.isArray(r.events)) {
      err('E4', where, "isn't a task record LORE wrote");
      continue;
    }
    tasks.push(r);
    let prev = null;
    const replay = new Map();
    r.events.forEach((e, i) => {
      if (e.prev !== prev) err('E4', where, `event ${i + 1} (${e.event}) doesn't follow the one before it: events were edited, removed or reordered`);
      prev = sha(canonical(e));
      if (['open', 'rescope', 'migrate'].includes(e.event)) replay.clear();
      for (const [id, s] of Object.entries(e.set ?? {})) replay.set(id, s);
    });
    const same = (a, b) => a && a.status === b.status && (a.evidence ?? null) === (b.evidence ?? null) && (a.reason ?? null) === (b.reason ?? null);
    const edited = r.items.filter((i) => !same(replay.get(i.id), i)).map((i) => i.id);
    if (edited.length) err('E4', where, `${edited.join(', ')}: the status isn't the one its events set, so it was edited by hand`);
    if (r.closed) {
      const seal = sha(canonical({ ...r, closed: { ...r.closed, seal: '' } }));
      if (r.events.at(-1)?.event !== 'close') err('E4', where, "reads as closed, but `lore task close` didn't close it: the gate was skipped");
      else if (seal !== r.closed.seal) err('E4', where, 'changed after it closed');
      const open = r.items.filter((i) => i.level === 'must' && OPEN.has(i.status));
      if (open.length) err('E4', where, `closed with ${open.length} must(s) open (${open.map((i) => i.id).join(', ')}): the gate was skipped`);
    }
  }
}

// A linked card in the done column, its task still open (the HUD refuses the move; a hand edit doesn't ask).
if (tasks.length && existsSync(BOARD)) {
  try {
    const board = readJson(BOARD);
    const done = (board.columns ?? []).find((c) => c.role === 'done')?.id;
    for (const r of tasks) {
      const card = r.card && (board.cards ?? []).find((c) => c.id === r.card);
      if (card && card.column === done && !r.closed) warn('W2', rel(BOARD), `card ${r.card} is in Done, and task ${r.id} isn't closed: \`lore task close ${r.id}\``);
    }
  } catch {
    // the HUD and `lore brief` report an unreadable board
  }
}

// ── This branch's changes against its tasks ──────────────────────────

const branch = git(here, ['symbolic-ref', '--short', '-q', 'HEAD']);
if (lock && Array.isArray(lock.roles) && existsSync(TASKS) && branch) {
  const fork = (ref) => (ref && git(here, ['rev-parse', '-q', '--verify', `${ref}^{commit}`]) ? git(here, ['merge-base', 'HEAD', ref]) : null);
  const upstream = git(here, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD']);
  const base = opt('--base') ? fork(opt('--base')) : (fork(upstream) ?? fork('main') ?? fork('master'));
  if (opt('--base') && !base) err('E5', opt('--base'), "isn't a commit this branch shares history with");
  const listed = (out) => (out ?? '').split('\0').filter(Boolean);
  const changed = [...new Set([...listed(base ? git(here, ['diff', '--name-only', '-z', base]) : ''), ...listed(git(here, ['ls-files', '--others', '--exclude-standard', '-z']))])]
    .filter((f) => !/^(lore|\.lore|\.research)\//.test(f))
    .sort();
  const mine = tasks.filter((r) => r.branch === branch);
  const roles = new Set(mine.flatMap((r) => (r.roles ?? []).map((x) => x.key)));
  const declared = mine.flatMap((r) => r.paths ?? []).map(globRegExp);
  const scopes = lock.roles.map((r) => ({ key: r.key, role: r.role, paths: (r.scope?.paths ?? []).map(globRegExp) }));
  for (const file of changed) {
    for (const s of scopes) {
      if (s.paths.some((re) => re.test(file)) && !roles.has(s.key)) {
        err('E5', file, `in ${s.role}'s scope (${s.key}), and no task on ${branch} has that role: \`lore task open\`, or \`lore task rescope\` the task this belongs to`);
      }
    }
    if (mine.length && !declared.some((re) => re.test(file))) warn('W1', file, `outside the paths ${branch}'s tasks declared (${mine.map((r) => r.id).join(', ')}): \`lore task rescope <id> --paths …\``);
  }
}

// ── Report ───────────────────────────────────────────────────────────

if (!lock && !tasks.length) {
  console.log('profile-check: no lock and no task records: nothing hired to check.');
  process.exit(0);
}
for (const [code, where, message] of errors) console.log(`${code}  ${where}: ${message}`);
for (const [code, where, message] of warnings) console.log(`${code}  ${where}: ${message}`);
console.log(`profile-check: ${errors.length} error(s), ${warnings.length} warning(s)${existsSync(TASKS) ? '' : ' · no task records here (they stay on the machine that opened them)'}.`);
process.exit(errors.length ? 1 : 0);
