// Globs over repository paths (docs/plans/profile-system.md): a profile's
// signals in discovery (slice 4), and a role's scope paths after it. Paths
// are relative to the repository root, with forward slashes, as git lists
// them; a glob is anchored at that root.
//
//   *        any characters within one folder or file name (dot files too)
//   ?        one character within a name
//   **       as a whole segment: any number of folders, none included
//   {a,b}    either alternative (not nested)
//   dir/     everything under dir/
//
// Matching is case-sensitive, as git's paths are. Anything else is literal,
// so a glob never reads as a regular expression.

const SPECIAL = /[\\^$.*+?()[\]{}|]/g;

/** One segment (no slashes) as a regular expression. */
function segment(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else if (c === '{') {
      const close = text.indexOf('}', i);
      const inside = close > i ? text.slice(i + 1, close) : '';
      if (close > i && inside.includes(',') && !inside.includes('{')) {
        out += `(?:${inside.split(',').map(segment).join('|')})`;
        i = close;
      } else out += '\\{';
    } else out += c.replace(SPECIAL, '\\$&');
  }
  return out;
}

/** The glob as a regular expression over a whole path. */
export function globRegExp(glob: string): RegExp {
  const parts = glob.replace(/^(\.\/)+/, '').split('/');
  if (parts.length > 1 && parts.at(-1) === '') parts[parts.length - 1] = '**';
  // Repeated ** say no more than one, and each adds a way for a match to backtrack.
  const segments = parts.filter((s, i) => !(s === '**' && parts[i - 1] === '**'));
  let source = '';
  segments.forEach((s, i) => {
    const last = i === segments.length - 1;
    if (s === '**') source += last ? '.*' : '(?:[^/]*/)*';
    else source += segment(s) + (last ? '' : '/');
  });
  return new RegExp(`^${source}$`);
}

/** A test for paths, compiled once. */
export function globMatcher(glob: string): (file: string) => boolean {
  const re = globRegExp(glob);
  return (file) => re.test(file);
}

/** Does the glob name a file in its own words, with no wildcard? */
export const literalGlob = (glob: string) => !/[*?{]/.test(glob) && !glob.endsWith('/');

// ── Overlap (slice 5): could one path match both globs? ──────────────
//
// A task declares the paths it works in as globs, and a role's scope is
// globs too, so neither side is a list of files: a task can create the files
// it names. Each glob becomes a small automaton over path characters, and
// the two overlap when some path takes both to their end. The answer is
// exact for the syntax above, not a guess from sample paths.

type Label = { c: string } | 'name' | 'any';
interface Nfa {
  /** Each state's moves on one character, and its moves on none. */
  moves: { on: Label; to: number }[][];
  free: number[][];
  accept: number;
  /** The characters it names. */
  chars: Set<string>;
}

const MAX_ALTERNATIVES = 256;

/** A segment with its {a,b} alternatives written out; null past MAX_ALTERNATIVES. */
function expand(text: string): string[] | null {
  let out = [''];
  for (let i = 0; i < text.length; i++) {
    const close = text[i] === '{' ? text.indexOf('}', i) : -1;
    const inside = close > i ? text.slice(i + 1, close) : '';
    if (close > i && inside.includes(',') && !inside.includes('{')) {
      out = out.flatMap((head) => inside.split(',').map((alt) => head + alt));
      i = close;
    } else out = out.map((head) => head + text[i]);
    if (out.length > MAX_ALTERNATIVES) return null;
  }
  return out;
}

/** The glob's alternatives, each as segments, read the way globRegExp reads it; null when there are too many. */
function alternatives(glob: string): string[][] | null {
  const parts = glob.replace(/^(\.\/)+/, '').split('/');
  if (parts.length > 1 && parts.at(-1) === '') parts[parts.length - 1] = '**';
  const segments = parts.filter((s, i) => !(s === '**' && parts[i - 1] === '**'));
  let out: string[][] = [[]];
  for (const s of segments) {
    const options = s === '**' ? ['**'] : expand(s);
    if (!options) return null;
    out = out.flatMap((head) => options.map((o) => [...head, o]));
    if (out.length > MAX_ALTERNATIVES) return null;
  }
  return out;
}

/** One alternative's automaton. A `**` segment inside a glob reads "nothing, or anything ending in /"; a last one, anything. */
function automaton(segments: string[]): Nfa {
  const n: Nfa = { moves: [[]], free: [[]], accept: 0, chars: new Set(['/']) };
  const state = () => (n.moves.push([]), n.free.push([]), n.moves.length - 1);
  let at = 0;
  const step = (on: Label) => {
    const next = state();
    n.moves[at].push({ on, to: next });
    if (typeof on === 'object') n.chars.add(on.c);
    at = next;
  };
  segments.forEach((s, i) => {
    const last = i === segments.length - 1;
    if (s === '**') {
      const next = state();
      if (last) {
        n.moves[at].push({ on: 'any', to: at });
        n.free[at].push(next);
      } else {
        const inner = state();
        n.free[at].push(next);
        n.moves[at].push({ on: { c: '/' }, to: next }, { on: 'any', to: inner });
        n.moves[inner].push({ on: 'any', to: inner }, { on: { c: '/' }, to: next });
      }
      at = next;
      return;
    }
    for (const c of s) {
      if (c === '?') step('name');
      else if (c === '*') {
        const next = state();
        n.moves[at].push({ on: 'name', to: at });
        n.free[at].push(next);
        at = next;
      } else step({ c });
    }
    if (!last) step({ c: '/' });
  });
  n.accept = at;
  return n;
}

const takes = (on: Label, c: string | null) => (on === 'any' ? true : on === 'name' ? c !== '/' : on.c === c);

function closure(n: Nfa, from: number): number[] {
  const seen = new Set([from]);
  const todo = [from];
  while (todo.length) for (const to of n.free[todo.pop()!]) if (!seen.has(to)) (seen.add(to), todo.push(to));
  return [...seen];
}

function intersect(a: Nfa, b: Nfa): boolean {
  // null stands for any character neither glob names.
  const alphabet: (string | null)[] = [...new Set([...a.chars, ...b.chars]), null];
  const seen = new Set<string>();
  const todo: [number, number][] = [];
  const visit = (p: number, q: number) => {
    for (const x of closure(a, p)) {
      for (const y of closure(b, q)) {
        const key = `${x},${y}`;
        if (!seen.has(key)) (seen.add(key), todo.push([x, y]));
      }
    }
  };
  visit(0, 0);
  while (todo.length) {
    const [p, q] = todo.pop()!;
    if (p === a.accept && q === b.accept) return true;
    for (const c of alphabet) {
      for (const m of a.moves[p]) if (takes(m.on, c)) for (const k of b.moves[q]) if (takes(k.on, c)) visit(m.to, k.to);
    }
  }
  return false;
}

/**
 * Could some path match both globs? Two globs with more than 256
 * alternatives between their braces are taken to overlap, so a role is
 * never left out because its scope was hard to compare.
 */
export function globsOverlap(a: string, b: string): boolean {
  const left = alternatives(a);
  const right = alternatives(b);
  if (!left || !right) return true;
  const machines = right.map(automaton);
  return left.some((x) => {
    const m = automaton(x);
    return machines.some((y) => intersect(m, y));
  });
}
