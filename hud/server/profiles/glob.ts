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
