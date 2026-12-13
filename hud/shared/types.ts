// Shapes shared by the HUD server (server/) and the page (src/).
// board.json is hand-editable by agents: keep every field optional except the
// ones the board cannot render without (id, title, column).

export type Led = 'empty' | 'blue' | 'pulse' | 'amber' | 'red' | 'green';

/**
 * What a column means to the HUD, independent of its id or title: where Inbox
 * items land (intake: issues, active: journals, review: PRs), which column
 * collapses (done), and which counts the header shows.
 */
export type ColumnRole = 'intake' | 'active' | 'review' | 'blocked' | 'done';

export const COLUMN_ROLES: readonly ColumnRole[] = ['intake', 'active', 'review', 'blocked', 'done'];

export interface Column {
  id: string;
  title: string;
  led: Led;
  hint?: string;
  role?: ColumnRole;
}

export interface CardLinks {
  /** Journal filenames in the configured journals folder, e.g. `2026-10-07-search-index.md`. */
  journals?: string[];
  prs?: number[];
  issues?: number[];
  /** Repo-relative paths, e.g. `docs/adrs/012-storage.md`. */
  docs?: string[];
}

export interface Card {
  id: string;
  title: string;
  column: string;
  /** Area keys from the board's `areas`. */
  area?: string[];
  notes?: string;
  links?: CardLinks;
  created?: string;
  updated?: string;
}

/** A card edit: `null` clears a field (absent leaves it untouched). */
export type CardPatch = { [K in keyof Card]?: Card[K] | null };

export interface JournalOverride {
  state: 'closed';
  note?: string;
  /** When it was closed: ISO timestamp (a bare YYYY-MM-DD is read at day precision). */
  at: string;
}

export interface Board {
  version: 1;
  columns: Column[];
  cards: Card[];
  /** The repository's area taxonomy: key → description. Cards carry the keys. */
  areas?: Record<string, string>;
  /** Owner marks on journals (the journal files themselves are never edited). */
  journals?: Record<string, JournalOverride>;
  /** Inbox items the owner chose not to track: `pr:120`, `issue:7`, `journal:<file>`. */
  inboxDismissed?: string[];
}

export type JournalStatus = 'open' | 'stale' | 'concluded' | 'closed';

export interface JournalPolicies {
  /** Named on the journal's `Policies:` line. */
  declared: string[];
  /** Only referred to in the text (`research.md`, "research policy"). */
  mentioned: string[];
}

export interface JournalSummary {
  file: string;
  /** YYYY-MM-DD from the filename, else from mtime. */
  date: string;
  title: string;
  objective: string;
  status: JournalStatus;
  conclusion: string | null;
  nextActions: string[];
  openQuestions: number;
  /** ISO mtime — last time anyone wrote to the journal. */
  modified: string;
  ageDays: number;
  /** `#123` / `PR #123` references found in the text, newest number first. */
  prRefs: number[];
  policies: JournalPolicies;
  override?: JournalOverride;
  /** Closed by the owner, then written to afterwards — so it counts as live again. */
  editedAfterClose: boolean;
}

export interface PolicyRef {
  name: string;
  /** Repo-relative path, forward slashes. */
  path: string;
  reserved: boolean;
}

/** What the page needs to know about the repository it is showing. */
export interface HudMeta {
  repo: string;
  /** Journals folder, repo-relative. */
  journals: string;
  /** Board file, repo-relative. */
  boardFile: string;
  policies: PolicyRef[];
  /** false when git would show the board file as untracked (not ignored); null outside git. */
  boardIgnored: boolean | null;
  version: string;
  /** The server's process id: how `lore hud` confirms a recorded instance is really this one. */
  pid: number;
  /** An owner HUD: it runs at the owner's terminal (`lore hud --owner`) and can pair a browser to approve and activate. */
  owner: boolean;
  /** How the owner runs LORE here, for every command the page shows: `node .lore/lore.mjs` in a per-project install, `lore` with a global one (server/config.ts cliIn). */
  cli: string;
}

export interface GhItem {
  number: number;
  title: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  url: string;
  createdAt: string;
  updatedAt: string;
  mergedAt?: string | null;
  closedAt?: string | null;
  headRefName?: string;
  isDraft?: boolean;
  labels?: string[];
}

export interface GitState {
  branch: string;
  head: string;
  subject: string;
  /** Lines in `git status --porcelain`. */
  dirty: number;
}

export interface RepoState {
  fetchedAt: string;
  /** Set when gh failed; prs/issues then hold the last good fetch (or nothing). */
  error?: string;
  /** With `error`: true when prs/issues come from an earlier successful fetch. */
  lastGood?: boolean;
  prs: GhItem[];
  issues: GhItem[];
  release: { tag: string; publishedAt: string; url: string } | null;
  git: GitState | null;
}

// ── Staff: hired profiles, for the Staff panel (slice 7) ─────────────────

/** Where a unit stands with the owner. */
export type UnitState = 'active' | 'approved' | 'ready' | 'waiting' | 'changed' | 'suspended';

export interface StaffReview {
  by: string;
  at: string;
  verdict: 'pass' | 'changes';
  note?: string;
}

export interface StaffUnit {
  ref: string;
  id: string;
  version: string;
  kind: 'profile' | 'professional';
  title: string | null;
  digest: string;
  /** The digest's first characters, as the terminal shows it. */
  short: string;
  origin: 'catalog' | 'project';
  /** Its folder, repo-relative or the catalog's. */
  where: string;
  /** Identical to LORE's catalog copy: approval doesn't wait for a review. */
  fromCatalog: boolean;
  state: UnitState;
  /** When the owner approved this digest. */
  approved?: string;
  /** Why it can't be approved yet, or what changed. */
  why?: string;
  /** Reviews of this digest, oldest first: the latest decides. */
  reviews: StaffReview[];
  /** Who drafted it, when the ledger says. */
  author?: string;
}

export interface StaffRole {
  key: string;
  role: string;
  profile: string;
  professional: string;
  scope: { paths: string[]; kinds: string[] };
  /** suspended, changed since approval. */
  flags: string[];
}

/** One line of a requirement diff, by requirement id. */
export interface DiffLine {
  /** + added · ↑ raised · ~ text or check changed · ↓ lowered · − removed. */
  mark: '+' | '↑' | '~' | '↓' | '−';
  id: string;
  level: 'must' | 'should';
  /** Its text, where LORE still has it. */
  text?: string;
  loosens: boolean;
}

export interface StaffActivation {
  /** Sent back with the owner's confirmation: what's activated is what was shown. */
  key: string;
  hired: string[];
  /** When the lock it replaces was activated; null for the first. */
  replacing: string | null;
  units: { ref: string; change: '+' | '−' }[];
  requirements: DiffLine[];
  waivers: string[];
  roles: { key: string; professional: string }[];
  /** What it lets go of: the owner confirms it on its own, a second click naming them (the server requires `loosen: true`). */
  loosens: string[];
}

/** A profile whose signals this repository's files bear out, while nothing is hired: what the Staff panel offers to hire. */
export interface StaffMatch {
  ref: string;
  title: string;
  /** Each signal borne out, with the files behind it. */
  seen: string[];
}

export interface StaffView {
  project: { where: string; exists: boolean; hired: string[] };
  lock: { where: string; activated: string; short: string; hired: string[] } | null;
  roles: StaffRole[];
  /** What project.json hires and what the lock holds, profiles first. */
  units: StaffUnit[];
  activation:
    | { state: 'none'; lines: string[]; matches: StaffMatch[] }
    | { state: 'current'; lines: string[] }
    | { state: 'blocked'; lines: string[]; waiting?: { unapproved: string[]; suspended: string[] } }
    | { state: 'ready'; plan: StaffActivation };
  /** What fails `lore check`, and what it reports without failing. */
  problems: string[];
  warnings: string[];
  /** The owner's recent acts in the ledger. */
  acts: string[];
  ledger: { where: string; entries: number; intact: boolean } | null;
  /** Errors reading lore/profiles/ at all. */
  error?: string;
  /** The latest staff proposal from the probe (.lore/probe/), if any. */
  proposal?: Proposal | null;
  /** Requests agents brought to the owner HUD (.lore/requests/): open ones, and stale ones to dismiss. */
  requests?: OwnerRequest[];
  /** Where each of the proposal's hires has got to in lore/profiles/ (server/staff.ts hireUnits). */
  hireUnits?: HireUnits | null;
}

/**
 * Where a proposal's hires have got to in lore/profiles/: this repository's
 * own profile, if one is drafted, and for each hired professional the unit
 * that carries it, if any, with whether a profile here staffs it, and
 * `needs`: every unit its Approve covers (that profile, the professional at
 * the version the profile names, and the bases it extends).
 */
export interface HireUnits {
  /** The repository's own profile, drafted in lore/profiles/; `hired`: project.json hires it. */
  profile: (StaffUnit & { hired: boolean }) | null;
  hires: Record<string, { unit?: StaffUnit; onProfile: boolean; needs?: StaffUnit[] }>;
}

/** An agent's request for an owner act, answered in the owner HUD (hud/server/profiles/requests.ts). */
export interface OwnerRequest {
  schema: 1;
  /** `r-` and 8 hex digits. */
  id: string;
  kind: 'approve' | 'activate';
  /** For approve: the unit and the digest asked for. */
  ref?: string;
  digest?: string;
  /** For activate: the plan's key when it was asked. */
  key?: string;
  /** The agent that asked, and when. */
  by: string;
  at: string;
  /** Why the agent asks, in its words. */
  note?: string;
  state: 'open' | 'approved' | 'activated' | 'declined' | 'stale';
  /** When it closed, and how: where the owner acted, their note on declining, or why it went stale. */
  closed?: { at: string; note?: string };
  /** The session brief has reported its answer. */
  reported?: boolean;
}

export type ProposalChoice = 'hire' | 'rules' | 'later';

export interface ProposedProfessional {
  /** A short slug, unique in the proposal: what `lore probe choose` names. */
  id: string;
  title: string;
  /** In LORE's catalog as it is, a base to specialize, or one to write. */
  from: 'catalog' | 'base' | 'write';
  /** The catalog unit, for `catalog` and `base`. */
  ref?: string;
  why: string;
  /** Files or folders (ending in /) that point to it. */
  evidence: string[];
  /** What the repository's own rules already cover of this discipline. */
  covered?: string;
  /** Where its scope would be, as globs. */
  paths?: string[];
}

/** What an agent made of `lore probe`, and the owner's choices (hud/server/profiles/proposals.ts). */
export interface Proposal {
  schema: 1;
  at: string;
  by: string;
  kind: { name: string; evidence: string[] };
  professionals: ProposedProfessional[];
  choices: Record<string, { choice: ProposalChoice; by: string; at: string }>;
  /** The cards `lore probe apply` made (key → card id), and the hires they cover. */
  applied?: { at: string; by: string; cards: Record<string, string>; hired?: string[] };
}

export interface StaffRequirement {
  id: string;
  level: 'must' | 'should';
  text: string;
  check: string;
  basis: string;
  sources: string[];
  waivable: boolean;
  args?: Record<string, string>;
  conflicts: { with: string; note: string }[];
}

export interface StaffSource {
  id: string;
  title: string;
  publisher?: string;
  version?: string;
  published?: string;
  retrieved?: string;
  url?: string;
  path?: string;
}

/** Everything about one unit, for its page in the Staff panel. */
export interface StaffUnitDetail extends StaffUnit {
  description?: string;
  limitations?: string;
  /** Its document (ROLE.md or PROFILE.md), as written. */
  doc: string | null;
  docName: string;
  issues: { level: 'error' | 'warning'; message: string; at?: string }[];
  /** A professional's chain: what it extends, nearest first. */
  extends: string[];
  requirements: StaffRequirement[];
  inherited: { id: string; level: 'must' | 'should'; from: string }[];
  deliverables: { id: string; text: string }[];
  /** A professional's reviews of its work. */
  workReviews: { id: string; text: string; by: string }[];
  capabilities: string[];
  staff: { role: string; professional: string; paths: string[]; kinds: string[] }[];
  /** A profile's reviews: which role reviews which. */
  reviewing: { by: string; of: string }[];
  signals: string[];
  requires: string[];
  conflicts: { with: string; note: string }[];
  parameters: { id: string; type: string; text?: string; bounds: string }[];
  sources: StaffSource[];
  /** Against the version the lock holds, when it holds another one: what approving this one changes. */
  compared: { with: string; lines: DiffLine[] } | null;
  /** The owner can approve it now: it waits for nothing but the owner. */
  approvable: boolean;
}

// ── Tasks, for the card drawer (slice 7) ─────────────────────────────────

export type TaskStatus = 'pending' | 'satisfied' | 'failed' | 'blocked' | 'n/a' | 'excepted';

export interface TaskView {
  id: string;
  card?: string;
  closed: { at: string; by: string } | null;
  opened: string;
  by: string;
  branch: string | null;
  paths: string[];
  kind?: string;
  roles: { key: string; label: string; professional: string; why: string; blocked: string[] }[];
  items: {
    id: string;
    sort: 'requirement' | 'deliverable' | 'obligation' | 'review';
    level: 'must' | 'should';
    text: string;
    check: string;
    status: TaskStatus;
    roles: string[];
    evidence?: string;
    reason?: string;
    by?: string;
    at?: string;
  }[];
  /** Its musts still pending, failed or blocked: the items show which. */
  openMusts: number;
  /** What else keeps it from closing: the task's own blocks, a role blocked now, a conflict waiting for the owner. */
  blockers: string[];
  conflicts: { n: number; between: [string, string]; note: string; settled: boolean }[];
  /** What doesn't add up in the record: an edit by hand. */
  problems: string[];
  claim: string;
}
