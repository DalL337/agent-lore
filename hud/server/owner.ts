// The owner HUD (docs/plans/profile-system.md, slice 7, D1): how the HUD
// takes the owner's approve and activate, and nobody else's.
//
// The terminal gate holds because agents' shells have no terminal. The HUD
// is a local web server, and anything running as the owner can call it, so
// an approve button with no check would let an agent around that gate. The
// board stays open to everyone, as before; only the owner's acts need this.
//
// Only a HUD whose own process runs at the owner's terminal (`lore hud
// --owner`: the CLI checks that stdin and stdout are both a TTY) has a desk.
// The desk mints a one-time pass, which reaches the owner's browser only
// through the link the CLI opens: it's never printed, since an editor can
// read a terminal's output. The page trades it for a session, which it keeps
// in that tab's sessionStorage and sends as a header. Storage is scoped to
// the HUD's origin, port included; a cookie would also go to every other
// server on 127.0.0.1. A background HUD, the kind `lore init`, `lore update`
// and agents start, has no desk, so it takes no owner act at all.
//
// One browser acts as the owner at a time: redeeming a new pass ends the
// session before it. Not covered: a program that reads the pass from the
// browser's launch command in the moment it's there, or drives the owner's
// browser. The owner's own browser is then refused the pass and says so,
// the terminal reports a second try, and every act is in the ledger
// (`via: hud`) and the next brief.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** The header the page sends its session in. */
export const OWNER_HEADER = 'x-lore-owner';
/** How long a pass waits to be used: the browser opens at once, so not long. */
const PASS_TTL_MS = 2 * 60_000;
const USED_KEPT = 8;

export interface OwnerEvents {
  /** A browser traded a pass for a session. */
  paired?(at: Date): void;
  /** A pass already traded was offered again: something else had it too. */
  reused?(at: Date): void;
  /** An act the owner took in the HUD, for the terminal to show. */
  acted?(line: string, at: Date): void;
}

export interface OwnerDesk {
  /** A new one-time pass, replacing any unused one. */
  mint(): string;
  /** Trade a pass for a session (ending any earlier one); null when the pass is unknown, used or expired. */
  redeem(pass: string): string | null;
  /** Is this the current session? */
  holds(session: string | undefined): boolean;
  /** Tell the terminal what the owner did in the HUD. */
  acted(line: string): void;
}

const hash = (value: string) => createHash('sha256').update(value).digest();
const same = (a: Buffer, b: Buffer | null) => b !== null && a.length === b.length && timingSafeEqual(a, b);
const token = () => randomBytes(32).toString('base64url');

export function createOwnerDesk(options: { events?: OwnerEvents; now?: () => number; ttlMs?: number } = {}): OwnerDesk {
  const now = options.now ?? Date.now;
  const ttl = options.ttlMs ?? PASS_TTL_MS;
  const events = options.events ?? {};
  let pass: { hash: Buffer; expires: number } | null = null;
  let session: Buffer | null = null;
  const used: Buffer[] = [];
  return {
    mint() {
      const value = token();
      pass = { hash: hash(value), expires: now() + ttl };
      return value;
    },
    redeem(offered) {
      if (typeof offered !== 'string' || !offered || offered.length > 200) return null;
      const h = hash(offered);
      if (used.some((u) => same(h, u))) {
        events.reused?.(new Date(now()));
        return null;
      }
      if (!pass || !same(h, pass.hash) || now() > pass.expires) return null;
      used.push(pass.hash);
      if (used.length > USED_KEPT) used.shift();
      pass = null;
      const value = token();
      session = hash(value);
      events.paired?.(new Date(now()));
      return value;
    },
    holds(offered) {
      return typeof offered === 'string' && offered.length > 0 && offered.length <= 200 && same(hash(offered), session);
    },
    acted(line) {
      events.acted?.(line, new Date(now()));
    },
  };
}
