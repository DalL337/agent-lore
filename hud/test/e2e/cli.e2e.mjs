// End-to-end check of the CLI as a user runs it: `lore hud` (background
// start, reuse, status, the brief's pointer, stop), then `lore init`,
// `check` and `sync` in a scratch git repository. Needs the build
// (npm run build).

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const bin = path.join(root, 'bin', 'lore.mjs');
if (!existsSync(path.join(root, 'hud/dist/server/main.js'))) {
  console.error('cli.e2e: build the HUD first (npm run build)');
  process.exit(1);
}

const repo = await mkdtemp(path.join(tmpdir(), 'lore-cli-e2e-'));
await cp(path.join(root, 'hud/fixtures/demo'), repo, { recursive: true });
const lore = (...args) => {
  const r = spawnSync(process.execPath, [bin, ...args, '--repo', repo], { encoding: 'utf8', timeout: 30_000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
};
const registry = async () => JSON.parse(await readFile(path.join(repo, '.lore', 'hud.json'), 'utf8').catch(() => 'null'));

const results = [];
function check(name, ok, detail = '') {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

let pid = null;
try {
  const started = lore('hud', '--no-open');
  const entry = await registry();
  pid = entry?.pid ?? null;
  const meta = entry ? await fetch(`${entry.url}/api/meta`).then((r) => r.json()).catch(() => null) : null;
  check(
    'lore hud starts it in the background and returns',
    started.code === 0 && /in the background, pid \d+/.test(started.out) && entry && alive(entry.pid) && meta?.pid === entry.pid,
    `${entry?.url} pid ${entry?.pid}`,
  );
  check('it gets the repository’s stable port', entry && entry.port >= 5200 && entry.port < 6000, String(entry?.port));

  const again = lore('hud', '--no-open');
  check('lore hud again reuses the running one', again.code === 0 && /already running/.test(again.out) && (await registry())?.pid === pid);

  // The owner HUD needs a real terminal, which this shell (like an agent's) lacks.
  const owner = lore('hud', '--owner', '--no-open');
  check(
    'lore hud --owner refuses without a terminal and leaves the HUD running',
    owner.code === 1 && /--owner needs your own terminal/.test(owner.out) && (await registry())?.pid === pid && meta?.owner === false,
    owner.out.split('\n')[0],
  );

  const status = lore('hud', 'status');
  check('lore hud status reports it', status.code === 0 && status.out.includes(`running → ${entry?.url}`));

  const brief = lore('brief');
  check('the brief points at it', brief.out.includes(`HUD: ${entry?.url} (running)`));

  const stopped = lore('hud', 'stop');
  await new Promise((r) => setTimeout(r, 300));
  check('lore hud stop stops it and clears the record', stopped.code === 0 && /stopped/.test(stopped.out) && !alive(pid) && (await registry()) === null);

  const after = lore('hud', 'status');
  check('status then says not running', /not running/.test(after.out));
} catch (err) {
  check('run', false, err.message);
} finally {
  if (pid && alive(pid)) process.kill(pid);
  await rm(repo, { recursive: true, force: true }).catch(() => {});
}

// lore init / check / sync, in a repository with a committed AGENTS.md.
const scratch = await mkdtemp(path.join(tmpdir(), 'lore-init-e2e-'));
const plain = await mkdtemp(path.join(tmpdir(), 'lore-nogit-e2e-'));
const gitIn = (...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'core.autocrlf=false', ...args], { cwd: scratch, encoding: 'utf8' });
const run = (cwd, ...args) => {
  const r = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8', timeout: 30_000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
/** As run, with `input` on stdin. */
const runWith = (input, cwd, ...args) => {
  const r = spawnSync(process.execPath, [bin, ...args], { cwd, input, encoding: 'utf8', timeout: 30_000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
try {
  gitIn('init', '-q', '-b', 'main');
  await writeFile(path.join(scratch, 'AGENTS.md'), '# Acme\n\nRun the tests before every PR.\n');
  gitIn('add', '-A');
  gitIn('commit', '-q', '-m', 'init');
  const clean = () => gitIn('status', '--porcelain', '--untracked-files=all') === '';

  const probed = run(scratch, 'probe');
  const probedJson = run(scratch, 'probe', '--json');
  const unprobed = run(plain, 'probe');
  check(
    'lore probe before any install: the fingerprints for an agent, nothing written; outside git it says why (exit 1)',
    probed.code === 0 &&
      /^Probe · lore-init-e2e-\S+ · 1 file git lists$/m.test(probed.out) &&
      /^ {2}AGENTS\.md: Acme$/m.test(probed.out) &&
      probedJson.code === 0 &&
      JSON.parse(probedJson.out).rules[0].file === 'AGENTS.md' &&
      !existsSync(path.join(scratch, '.lore')) &&
      clean() &&
      unprobed.code === 1 &&
      /the probe reads the files git lists, and .* isn't a git repository/.test(unprobed.out),
    probed.code === 0 ? '' : probed.out,
  );

  const proposal = JSON.stringify({
    kind: { name: 'A tested service', evidence: ['AGENTS.md'] },
    professionals: [
      { id: 'qa', title: 'QA', from: 'catalog', ref: 'qa@1.0.0', why: 'Its rules ask for tests before every PR.', evidence: ['AGENTS.md'], covered: 'AGENTS.md: run the tests before every PR' },
      { id: 'release', title: 'Release engineer', from: 'write', why: 'It ships PRs.', evidence: ['AGENTS.md'] },
    ],
  });
  const early = runWith(proposal, scratch, 'probe', 'propose', '--by', 'e2e-agent');
  check(
    'lore probe propose before an install refuses: reading needs none, recording does',
    early.code === 1 && /LORE isn't installed in lore-init-e2e-\S+: `lore probe` reads it without an install/.test(early.out) && !existsSync(path.join(scratch, '.lore')),
    early.out,
  );

  const dry = run(scratch, 'init', '--dry-run');
  check('lore init --dry-run lists the changes and writes nothing', dry.code === 0 && /would copy \d+ files/.test(dry.out) && !existsSync(path.join(scratch, 'lore')) && clean());

  const init = run(scratch, 'init', '--yes', '--no-open');
  check(
    'lore init installs LORE and git status stays empty',
    init.code === 0 && existsSync(path.join(scratch, 'lore', 'LORE.md')) && existsSync(path.join(scratch, 'AGENTS.override.md')) && clean(),
    init.code === 0 ? '' : init.out,
  );
  check(
    'lore init: the Staffing step says core only when nothing here matches a profile’s signals, and --yes hires nothing',
    /^Staffing: nothing here matches a profile's signals .*so this repository stays core only/m.test(init.out) && !/\? Hire:/.test(init.out),
    init.out.split('\n').find((l) => l.startsWith('Staffing')) ?? '',
  );
  const again = run(scratch, 'init');
  check('lore init again changes nothing', again.code === 0 && /nothing changed/.test(again.out));
  check('lore check passes', run(scratch, 'check').code === 0);

  await appendFile(path.join(scratch, 'lore', 'LORE.md'), '\n## Acme\n\nShip on Fridays.\n');
  const stale = run(scratch, 'check');
  check('lore check fails once lore/LORE.md changes', stale.code === 1 && /AGENTS\.override\.md is out of date/.test(stale.out));
  const synced = run(scratch, 'sync');
  const override = await readFile(path.join(scratch, 'AGENTS.override.md'), 'utf8');
  check('lore sync regenerates, and check passes again', synced.code === 0 && override.includes('Ship on Fridays') && run(scratch, 'check').code === 0 && clean());

  const outside = run(plain, 'init');
  check('lore init outside git stops and says why', outside.code === 1 && /git init/.test(outside.out));

  // The probe's proposal, recorded and chosen from the CLI (docs/plans/chat-and-probe.md, part 1).
  const offer = run(scratch, 'update');
  check('lore update offers the probe while nothing is hired', offer.code === 0 && /^Nothing is hired here\. An agent can probe this repository/m.test(offer.out), offer.out);
  const proposed = runWith(proposal, scratch, 'probe', 'propose', '--by', 'e2e-agent');
  const broken = runWith('{ "kind": {}, "professionals": [] }', scratch, 'probe', 'propose', '--by', 'e2e-agent');
  const shown = run(scratch, 'probe', 'show');
  const chose = [run(scratch, 'probe', 'choose', 'qa', 'rules', '--by', 'e2e-agent'), run(scratch, 'probe', 'choose', 'release', 'hire', '--by', 'e2e-agent')];
  const asHud = run(scratch, 'probe', 'choose', 'qa', 'hire', '--by', 'hud');
  // The cards go in an area the board has, linked to the journal the reading was recorded in.
  const noJournal = run(scratch, 'probe', 'apply', '--by', 'e2e-agent', '--journal', '2026-12-11-probe.md');
  const noArea = run(scratch, 'probe', 'apply', '--by', 'e2e-agent', '--area', 'staffing');
  const boardFile = path.join(scratch, '.lore', 'board.json');
  const withArea = JSON.parse(await readFile(boardFile, 'utf8'));
  await writeFile(boardFile, JSON.stringify({ ...withArea, areas: { ...withArea.areas, staffing: 'Who works here, and under which rules' } }, null, 2));
  await mkdir(path.join(scratch, '.research'), { recursive: true });
  await writeFile(path.join(scratch, '.research', '2026-12-11-probe.md'), '# Probe staffing\n');
  const applied = run(scratch, 'probe', 'apply', '--by', 'e2e-agent', '--area', 'staffing', '--journal', '.research/2026-12-11-probe.md');
  const board = JSON.parse(await readFile(boardFile, 'utf8'));
  const shownJson = JSON.parse(run(scratch, 'probe', 'show', '--json').out);
  check(
    'lore probe propose, show, choose and apply: checked, kept in .lore/probe/, the hires become cards in an area, linked to the journal, and git status stays empty',
    proposed.code === 0 &&
      /^Recorded the proposal \(\S+\.json\): 2 professionals for A tested service\.$/m.test(proposed.out) &&
      broken.code === 1 &&
      /The proposal needs fixing first:/.test(broken.out) &&
      shown.code === 0 &&
      /^ {2}qa · QA · catalog: qa@1\.0\.0 · not chosen yet$/m.test(shown.out) &&
      /^2 still to choose/m.test(shown.out) &&
      chose.every((c) => c.code === 0) &&
      /Every professional has a choice/.test(chose[1].out) &&
      asHud.code === 1 &&
      applied.code === 0 &&
      /^ {2}\+ Draft this repository's profile$/m.test(applied.out) &&
      /^ {2}\+ Write the Release engineer professional$/m.test(applied.out) &&
      board.cards.length === 2 &&
      board.cards.every((card) => card.area?.join() === 'staffing' && card.links?.journals?.join() === '2026-12-11-probe.md') &&
      noJournal.code === 1 &&
      /--journal 2026-12-11-probe\.md: no such journal in \.research\/\./.test(noJournal.out) &&
      noArea.code === 1 &&
      /--area staffing: the board has no such area/.test(noArea.out) &&
      shownJson.choices.qa.choice === 'rules' &&
      shownJson.applied.by === 'e2e-agent' &&
      clean(),
    [proposed, broken, shown, ...chose, asHud, applied].filter((r) => r.code !== 0).map((r) => r.out).join('\n---\n'),
  );
} catch (err) {
  check('init run', false, err.message);
} finally {
  await rm(scratch, { recursive: true, force: true }).catch(() => {});
  await rm(plain, { recursive: true, force: true }).catch(() => {});
}

// Agents: the runtime and launcher, the session hook, connect, memory seed.
const wired = await mkdtemp(path.join(tmpdir(), 'lore-agents-e2e-'));
const memoryDir = await mkdtemp(path.join(tmpdir(), 'lore-memory-e2e-'));
let sessionPid = null;
// As the hooks run it: through .lore/lore.mjs, with CI unset (CI skips the HUD autostart).
const launcher = (...args) => {
  const r = spawnSync(process.execPath, [path.join(wired, '.lore', 'lore.mjs'), ...args], {
    cwd: wired,
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, CI: '' },
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
try {
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: wired });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: wired });
  const clean = () => execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: wired, encoding: 'utf8' }) === '';

  const init = run(wired, 'init', '--agents', 'claude,codex', '--yes', '--no-open');
  const settings = JSON.parse(await readFile(path.join(wired, '.claude', 'settings.local.json'), 'utf8').catch(() => '{}'));
  check(
    'lore init --agents wires both: runtime, launcher, hooks; git status empty',
    init.code === 0 &&
      existsSync(path.join(wired, '.lore', 'runtime', 'bin', 'lore.mjs')) &&
      existsSync(path.join(wired, '.codex', 'hooks.json')) &&
      settings.hooks?.SessionStart?.length === 1 &&
      /trust LORE’s session hook/.test(init.out) &&
      clean(),
    init.code === 0 ? '' : init.out,
  );

  const started = launcher('session', '--agent', 'claude');
  sessionPid = JSON.parse(await readFile(path.join(wired, '.lore', 'hud.json'), 'utf8').catch(() => 'null'))?.pid ?? null;
  check(
    'the session hook prints the brief and starts the HUD',
    started.code === 0 && /=== LORE board/.test(started.out) && /HUD: http:\/\/127\.0\.0\.1:\d+ \(running\)/.test(started.out) && sessionPid !== null && alive(sessionPid),
    started.out.split('\n').find((l) => l.startsWith('HUD')) ?? started.out,
  );
  check('the brief names the launcher, which works without lore on PATH', started.out.includes('`node .lore/lore.mjs hud`'));
  const stopped = launcher('hud', 'stop');
  await new Promise((r) => setTimeout(r, 300));
  check('the launcher runs the rest of the CLI (hud stop)', stopped.code === 0 && /stopped/.test(stopped.out) && !alive(sessionPid));

  // Two sessions at once (an editor restoring several): one HUD between them.
  const together = await Promise.all(
    ['claude', 'codex'].map(
      (agent) =>
        new Promise((done) => {
          const child = spawn(process.execPath, [path.join(wired, '.lore', 'lore.mjs'), 'session', '--agent', agent], { cwd: wired, env: { ...process.env, CI: '' } });
          let out = '';
          child.stdout.on('data', (d) => (out += d));
          child.on('close', () => done(out.match(/HUD: (\S+) \(running\)/)?.[1] ?? null));
        }),
    ),
  );
  const shared = JSON.parse(await readFile(path.join(wired, '.lore', 'hud.json'), 'utf8').catch(() => 'null'));
  // Each start writes one header line to the log; the first session's start is already there.
  const starts = (await readFile(path.join(wired, '.lore', 'hud.log'), 'utf8')).split('\n').filter((l) => /^── \S+ lore hud /.test(l)).length;
  check(
    'two sessions starting together share one HUD',
    together[0] !== null && together[0] === together[1] && together[0] === shared?.url && starts === 2,
    `${together.join(' · ')} · ${starts - 1} start(s)`,
  );
  if (shared?.pid) sessionPid = shared.pid;
  launcher('hud', 'stop');

  // Profiles: LORE's catalog ships in the runtime copy; the project's own units sit beside it in lore/profiles/ (private, like lore/).
  const profiles = launcher('profile', 'list');
  check(
    'lore profile list: LORE’s catalog, from the runtime copy',
    profiles.code === 0 && /^ {2}qa@1\.0\.0 +professional +QA +sha256:[0-9a-f]{12}$/m.test(profiles.out) && /^ {2}designer@1\.0\.0 /m.test(profiles.out) && /This project \(lore\/profiles\/\): none yet/.test(profiles.out),
    profiles.code === 0 ? '' : profiles.out,
  );
  const webQa = path.join(wired, 'lore', 'profiles', 'qa', 'web', '1.0.0');
  const webManifest = { schema: 1, kind: 'professional', id: 'qa/web', version: '1.0.0', title: 'Web QA', extends: 'qa@1.0.0', raise: ['qa:regression'] };
  await mkdir(webQa, { recursive: true });
  await writeFile(path.join(webQa, 'professional.json'), JSON.stringify(webManifest, null, 2));
  await writeFile(path.join(webQa, 'ROLE.md'), '# Web QA\n\nRaises `qa:regression` for the web.\n');
  const valid = launcher('profile', 'validate');
  check(
    'lore profile validate: a specialization in lore/profiles/ checks out against the catalog; git status stays empty',
    valid.code === 0 && /^ {2}✓ qa\/web@1\.0\.0 +lore\/profiles\/qa\/web\/1\.0\.0$/m.test(valid.out) && /^6 units checked: 6 valid\.$/m.test(valid.out) && clean(),
    valid.code === 0 ? '' : valid.out,
  );
  const twice = launcher('profile', 'validate', 'qa', 'qa@1.0.0');
  check('…naming one unit twice checks it once', twice.code === 0 && /^1 unit checked: 1 valid\.$/m.test(twice.out), twice.out.split('\n').slice(1, 4).join(' '));
  const shown = launcher('profile', 'show', 'qa/web');
  check('lore profile show: what it extends, and the should it raised', shown.code === 0 && /^extends +qa@1\.0\.0$/m.test(shown.out) && /^ {2}must +qa:regression +from qa@1\.0\.0, raised from should$/m.test(shown.out), shown.code === 0 ? '' : shown.out);
  // Resolve: what lore/profiles/project.json hires adds up to.
  const none = launcher('profile', 'resolve');
  check('lore profile resolve: with no project.json, nothing is hired (exit 0)', none.code === 0 && /nothing is hired, so work runs on LORE's core rules alone/.test(none.out), none.code === 0 ? '' : none.out);
  const profileDir = (id) => path.join(wired, 'lore', 'profiles', id, '1.0.0');
  const writeProfile = async (id, manifest) => {
    await mkdir(profileDir(id), { recursive: true });
    await writeFile(path.join(profileDir(id), 'profile.json'), JSON.stringify({ schema: 1, kind: 'profile', id, version: '1.0.0', title: id, ...manifest }, null, 2));
    await writeFile(path.join(profileDir(id), 'PROFILE.md'), `# ${id}\n\nThe staff for this project.\n`);
  };
  const hire = (profiles) => writeFile(path.join(wired, 'lore', 'profiles', 'project.json'), JSON.stringify({ schema: 1, profiles }, null, 2));
  await writeProfile('web', {
    staff: [
      { role: 'tester', professional: 'qa/web@1.0.0', scope: { kinds: ['page'] } },
      { role: 'designer', professional: 'designer@1.0.0', scope: { paths: 'src/ui/**' } },
    ],
    reviews: [{ of: 'designer', by: 'tester' }],
  });
  const hiredByCommand = launcher('profile', 'hire', 'web');
  const hiredAgain = launcher('profile', 'hire', 'web@1.0.0');
  check(
    'lore profile hire: project.json hires it, nothing is active, and hiring it again changes nothing',
    hiredByCommand.code === 0 &&
      /^Hired web@1\.0\.0 in lore\/profiles\/project\.json: selected, and nothing is active until the owner approves and activates it\.$/m.test(hiredByCommand.out) &&
      !existsSync(path.join(wired, 'lore', 'profiles', 'lock.json')) &&
      hiredAgain.code === 0 &&
      /hires web@1\.0\.0 already/.test(hiredAgain.out),
    hiredByCommand.out + hiredAgain.out,
  );
  const hired = launcher('profile', 'resolve');
  check(
    'lore profile resolve: a project profile staffing the catalog resolves cleanly; git status stays empty',
    hired.code === 0 && /^ {2}tester · qa\/web@1\.0\.0 → qa@1\.0\.0 · staffed by web@1\.0\.0$/m.test(hired.out) && /^ {6}reviewed by +tester$/m.test(hired.out) && /^Resolves cleanly: 2 roles, /m.test(hired.out) && clean(),
    hired.code === 0 ? '' : hired.out,
  );
  const asJson = launcher('profile', 'resolve', '--json');
  let parsed = null;
  try {
    parsed = JSON.parse(asJson.out);
  } catch {}
  check('…--json prints the resolution itself', asJson.code === 0 && parsed?.clean === true && parsed.roles.map((r) => r.key).join(' ') === 'web@1.0.0#designer web@1.0.0#tester', parsed ? '' : asJson.out.slice(0, 200));
  await writeProfile('app', { staff: [{ role: 'tester', professional: 'qa@1.0.0', scope: { kinds: ['screen'] } }], conflicts: [{ with: 'web', note: 'Two release cadences.' }] });
  await hire(['app@1.0.0', 'web@1.0.0']);
  const open = launcher('profile', 'resolve');
  check(
    '…an open declared conflict fails resolve (exit 1), with its source and what to do',
    open.code === 1 && /✗ declared:app~web: app and web are declared in conflict/.test(open.out) && /app@1\.0\.0: app conflicts with web: Two release cadences\./.test(open.out) && /→ record the owner's decision in project\.json/.test(open.out),
    open.out.split('\n').slice(-3).join(' '),
  );
  // The owner's acts: this shell has no terminal, as an agent's never does.
  await hire(['web@1.0.0']);
  const ledger = path.join(wired, 'lore', 'profiles', 'ledger.jsonl');
  const refused = launcher('profile', 'approve');
  check(
    'lore profile approve without a terminal: refused (exit 1), naming the command the owner runs; units written here wait for a review',
    refused.code === 1 &&
      /only the owner can do it, at a terminal/.test(refused.out) &&
      /Owner: run `lore profile approve designer@1\.0\.0 qa@1\.0\.0` in your own terminal\. Or run `lore hud --owner` there/.test(refused.out) &&
      /web@1\.0\.0 · profile .*\n {4}✗ was written or adapted here, so it needs an independent review/.test(refused.out) &&
      !existsSync(ledger),
    refused.code === 1 ? '' : refused.out,
  );
  const reviewed = launcher('profile', 'review', 'web@1.0.0', '--by', 'codex', '--verdict', 'pass', '--note', 'Staffing matches the brief.');
  check(
    'lore profile review: an agent records its verdict in the ledger; git status stays empty',
    reviewed.code === 0 &&
      /Recorded in lore\/profiles\/ledger\.jsonl: codex · pass · Staffing matches the brief\.$/m.test(reviewed.out) &&
      /^Next: the owner approves it: `lore profile approve web@1\.0\.0` at a terminal, or in the owner HUD \(`lore hud --owner`\)\.$/m.test(reviewed.out) &&
      existsSync(ledger) &&
      clean(),
    reviewed.code === 0 ? '' : reviewed.out,
  );
  const waiting = launcher('profile', 'status');
  check(
    'lore profile status: no lock, and what waits for the owner',
    waiting.code === 0 && /^No lock: core only\./m.test(waiting.out) && /^ {2}web@1\.0\.0 · sha256:[0-9a-f]{12} · ready: `lore profile approve`$/m.test(waiting.out) && /^ {2}qa\/web@1\.0\.0 · .* needs an independent review/m.test(waiting.out) &&
      /^The owner approves at a terminal, or in the owner HUD \(`lore hud --owner`\)\.$/m.test(waiting.out),
    waiting.code === 0 ? '' : waiting.out,
  );
  // An agent asks instead (docs/plans/chat-and-probe.md, part 2): a request in the owner HUD, deciding nothing.
  const asked = launcher('profile', 'approve', '--ask', '--by', 'e2e-agent', '--note', 'The owner said yes in chat.');
  const askedAgain = launcher('profile', 'approve', 'web', '--ask', '--by', 'e2e-agent');
  const waitedOut = spawnSync(process.execPath, [path.join(wired, '.lore', 'lore.mjs'), 'profile', 'approve', 'web', '--ask', '--wait', '--by', 'e2e-agent'], {
    cwd: wired,
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, CI: '', LORE_WAIT_MS: '1500' },
  });
  const ledgerLines = existsSync(ledger) ? (await readFile(ledger, 'utf8')).trim().split('\n').length : 0;
  check(
    'lore profile approve --ask: a request for each unit ready for the owner, once; --wait gives up when the time is up (exit 1); the ledger records nothing; git status stays empty',
    asked.code === 0 &&
      /^Asked the owner to approve web@1\.0\.0 at sha256:[0-9a-f]{12} \(r-[0-9a-f]{8}\): waiting in the owner HUD\.$/m.test(asked.out) &&
      /^Asked the owner to approve designer@1\.0\.0 /m.test(asked.out) &&
      !/qa\/web@1\.0\.0/.test(asked.out) &&
      /owner HUD/.test(asked.out.split('\n').at(-2) ?? '') &&
      askedAgain.code === 0 &&
      /^web@1\.0\.0 is asked for already \(r-[0-9a-f]{8}, by e2e-agent\)/m.test(askedAgain.out) &&
      waitedOut.status === 1 &&
      /^Still waiting in the owner HUD: approve web@1\.0\.0/m.test(waitedOut.stdout) &&
      ledgerLines === 1 &&
      clean(),
    [asked.out, askedAgain.out, waitedOut.stdout + waitedOut.stderr].join('\n---\n'),
  );
  const early = launcher('profile', 'activate');
  check("lore profile activate before approval: exit 1, naming what isn't approved", early.code === 1 && /✗ web@1\.0\.0 isn't approved at sha256:/.test(early.out), early.code === 1 ? '' : early.out);
  const held = launcher('profile', 'suspend', 'designer', '--by', 'codex', '--reason', 'Cites a policy that was removed.');
  const lift = launcher('profile', 'unsuspend', 'designer');
  check(
    'lore profile suspend: an agent can; lifting it needs the owner',
    held.code === 0 && /Suspended designer@1\.0\.0/.test(held.out) && lift.code === 1 && /Owner: run `lore profile unsuspend designer@1\.0\.0`/.test(lift.out),
    held.code === 0 && lift.code === 1 ? '' : `${held.out}\n${lift.out}`,
  );
  await writeFile(path.join(webQa, 'professional.json'), JSON.stringify({ ...webManifest, remove: ['qa:evidence'] }, null, 2));
  const loose = launcher('profile', 'validate', 'qa/web');
  check('…one that tries to loosen qa fails validate (exit 1) and says why', loose.code === 1 && /✗ remove: isn't a field: nothing can remove, override or lower a requirement/.test(loose.out), loose.out.split('\n').slice(1, 3).join(' '));
  await rm(path.join(wired, 'lore', 'profiles'), { recursive: true, force: true });

  // Staffing in init: a profile the project wrote, whose signal this repository bears out. No terminal here, as in an agent's shell.
  await writeProfile('site', { signals: [{ file: 'index.html' }], staff: [{ role: 'designer', professional: 'designer@1.0.0', scope: { paths: ['*.html'] } }] });
  await writeFile(path.join(wired, 'index.html'), '<p>hi</p>\n');
  execFileSync('git', ['-c', 'core.autocrlf=false', 'add', 'index.html'], { cwd: wired });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '-m', 'page'], { cwd: wired });
  const offered = launcher('init', '--yes', '--no-open');
  check(
    'lore init: the Staffing step recommends the profile with its evidence and gap, and --yes hires nothing',
    offered.code === 0 &&
      /^ {2}site@1\.0\.0 · site · lore\/profiles\/site\/1\.0\.0\n {4}seen: index\.html\n {4}staff: designer \(designer@1\.0\.0\)\n {4}gap: designer is designer@1\.0\.0, a base professional/m.test(offered.out) &&
      /Nothing hired: `lore init --profiles site` selects it/.test(offered.out) &&
      !existsSync(path.join(wired, 'lore', 'profiles', 'project.json')),
    offered.code === 0 ? '' : offered.out,
  );
  const contradict = launcher('init', '--profiles', 'site', '--core-only', '--no-open');
  const professionalHired = launcher('init', '--profiles', 'designer', '--no-open');
  check(
    'lore init --profiles refuses a contradiction and a professional (exit 1), writing nothing',
    contradict.code === 1 && /--profiles and --core-only say opposite things/.test(contradict.out) && professionalHired.code === 1 && /designer is a professional: a project hires profiles/.test(professionalHired.out) && clean(),
    `${contradict.out.trim()} | ${professionalHired.out.trim().split('\n').pop()}`,
  );
  const selected = launcher('init', '--profiles', 'site', '--no-open');
  const project = JSON.parse(await readFile(path.join(wired, 'lore', 'profiles', 'project.json'), 'utf8').catch(() => '{}'));
  check(
    'lore init --profiles without a terminal: selected in project.json, waiting for the owner, who is told the commands; git status stays empty',
    selected.code === 0 &&
      /✓ lore\/profiles\/project\.json +created: hires site@1\.0\.0: selected, and nothing is active until the owner approves and activates it/.test(selected.out) &&
      /^Staffing: site@1\.0\.0 selected, waiting for the owner\./m.test(selected.out) &&
      /^ {2}site@1\.0\.0 · sha256:[0-9a-f]{12} · was written or adapted here, so it needs an independent review/m.test(selected.out) &&
      /^Owner: `lore profile approve`, then `lore profile activate`, at a terminal\. Or both in the owner HUD \(`lore hud --owner`\)\.$/m.test(selected.out) &&
      JSON.stringify(project.profiles) === '["site@1.0.0"]' &&
      !existsSync(path.join(wired, 'lore', 'profiles', 'lock.json')) &&
      clean(),
    selected.code === 0 ? '' : selected.out,
  );
  const restated = launcher('init', '--no-open');
  check(
    'lore init again: it says what is hired and waiting, and asks nothing',
    restated.code === 0 && /^Staffing: lore\/profiles\/project\.json hires site@1\.0\.0, not active yet/m.test(restated.out),
    restated.out.split('\n').find((l) => l.startsWith('Staffing')) ?? restated.out,
  );
  await rm(path.join(wired, 'lore', 'profiles'), { recursive: true, force: true });

  // Tasks: with no staff active, a task has nothing to record. (Activation needs the owner's terminal; tasks.test.ts covers the rest.)
  const coreOnly = launcher('task', 'open', 'forest', '--paths', 'levels/**', '--by', 'codex');
  check(
    'lore task open with no lock: core rules alone, exit 0, nothing written; git status stays empty',
    coreOnly.code === 0 && /No staff is active \(no lore\/profiles\/lock\.json\): this work runs on core rules alone/.test(coreOnly.out) && !existsSync(path.join(wired, '.lore', 'tasks')) && clean(),
    coreOnly.out,
  );
  const nobody = launcher('task', 'open', 'forest', '--paths', 'levels/**');
  const missing = launcher('task', 'close', 'forest', '--by', 'codex');
  const listed = launcher('task', 'show');
  check(
    'lore task: --by is required, an unknown task is refused (exit 1), and show says there are none',
    nobody.code === 1 && /--by names who acts/.test(nobody.out) && missing.code === 1 && /No task forest in \.lore\/tasks\//.test(missing.out) && listed.code === 0 && /^No tasks yet \(\.lore\/tasks\/\)/m.test(listed.out),
    `${nobody.out.trim()} | ${missing.out.trim()} | ${listed.out.trim()}`,
  );

  // Authoring: the installed suite carries the policy, and a draft records its author, who can't then review it.
  const drafted = launcher('profile', 'new', 'qa/game', '--extends', 'qa', '--by', 'codex');
  const draftValid = launcher('profile', 'validate', 'qa/game');
  const selfReview = launcher('profile', 'review', 'qa/game', '--by', 'codex', '--verdict', 'pass');
  check(
    'lore profile new: a draft in lore/profiles/ that validates, its author in the ledger, who then can’t review it; git status stays empty',
    existsSync(path.join(wired, 'lore', 'policies', 'profiles.md')) &&
      drafted.code === 0 &&
      /Drafted qa\/game@1\.0\.0, a professional \(extends qa@1\.0\.0\)/.test(drafted.out) &&
      existsSync(path.join(wired, 'lore', 'profiles', 'qa', 'game', '1.0.0', 'ROLE.md')) &&
      draftValid.code === 0 &&
      /it adds nothing to qa@1\.0\.0 yet/.test(draftValid.out) &&
      selfReview.code === 1 &&
      /codex drafted it, so its review has to come from someone else/.test(selfReview.out) &&
      clean(),
    `${drafted.out.trim()} | ${draftValid.out.trim().split('\n').slice(-2).join(' ')} | ${selfReview.out.trim().split('\n').pop()}`,
  );
  await rm(path.join(wired, 'lore', 'profiles'), { recursive: true, force: true });

  const listing = launcher('connect');
  check('lore connect lists both as connected', /Claude Code\s+connected \(default\)/.test(listing.out) && /Codex\s+connected/.test(listing.out));

  const seeded = launcher('memory', 'seed', memoryDir);
  const guarded = JSON.parse(await readFile(path.join(wired, '.claude', 'settings.local.json'), 'utf8'));
  check(
    'lore memory seed shapes the hub and turns on the guard',
    seeded.code === 0 && existsSync(path.join(memoryDir, 'MEMORY.md')) && guarded.hooks?.PostToolUse?.[0]?.matcher === 'Write|Edit' && clean(),
    seeded.code === 0 ? '' : seeded.out,
  );

  const config = JSON.parse(await readFile(path.join(wired, '.lore', 'config.json'), 'utf8'));
  await writeFile(path.join(wired, '.lore', 'config.json'), JSON.stringify({ ...config, autostart: false }));
  const quiet = launcher('session', '--agent', 'codex');
  check('"autostart": false: the session brief, without starting the HUD', quiet.code === 0 && /HUD: not running/.test(quiet.out) && !existsSync(path.join(wired, '.lore', 'hud.json')));
} catch (err) {
  check('agents run', false, err.message);
} finally {
  if (sessionPid && alive(sessionPid)) process.kill(sessionPid);
  await rm(wired, { recursive: true, force: true }).catch(() => {});
  await rm(memoryDir, { recursive: true, force: true }).catch(() => {});
}

// The end of init: the HUD once, then the hand-off while the board is empty.
const handed = await mkdtemp(path.join(tmpdir(), 'lore-handoff-e2e-'));
let handedPid = null;
try {
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: handed });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: handed });
  // No terminal here, as when a script or an agent runs init; BROWSER=none: no tab.
  const initAt = () => spawnSync(process.execPath, [bin, 'init', '--agents', 'claude', '--yes'], { cwd: handed, encoding: 'utf8', timeout: 60_000, env: { ...process.env, CI: '', BROWSER: 'none' } });
  const first = initAt();
  const out = `${first.stdout}${first.stderr}`;
  handedPid = JSON.parse(await readFile(path.join(handed, '.lore', 'hud.json'), 'utf8').catch(() => 'null'))?.pid ?? null;
  check('lore init ends by starting the HUD', first.status === 0 && /^HUD → http:\/\/127\.0\.0\.1:\d+$/m.test(out) && handedPid !== null && alive(handedPid), out.split('\n').find((l) => l.startsWith('HUD')) ?? out);
  check(
    '…then prints the hand-off prompt for the default agent (no terminal to start it in)',
    /To fill the board, start Claude Code in this folder/.test(out) && /^  LORE was just installed .*node \.lore\/lore\.mjs memory seed/m.test(out),
  );
  const { url } = JSON.parse(await readFile(path.join(handed, '.lore', 'hud.json'), 'utf8'));
  const { columns } = await (await fetch(`${url}/api/board`)).json();
  const made = await fetch(`${url}/api/board/card`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ card: { title: 'Ship it', column: columns[0].id } }) });
  const again = initAt();
  check('once the board has cards, init offers no hand-off and leaves the HUD be', made.ok && again.status === 0 && !/To fill the board/.test(again.stdout) && !/^HUD →/m.test(again.stdout), made.ok ? '' : `card: ${made.status}`);
} catch (err) {
  check('hand-off run', false, err.message);
} finally {
  if (handedPid && alive(handedPid)) process.kill(handedPid);
  await new Promise((r) => setTimeout(r, 300));
  await rm(handed, { recursive: true, force: true }).catch(() => {});
}

// Worktrees through git's own hook, update, and uninstall back to exactly where it started.
const fresh = await mkdtemp(path.join(tmpdir(), 'lore-uninstall-e2e-'));
const branch = `${fresh}-feature`;
let worktreePid = null;
/** Every file (with a hash) and folder, .git/info and .git/hooks included. */
const snapshot = (dir) => {
  const out = {};
  const visit = (rel) => {
    for (const name of readdirSync(path.join(dir, rel)).sort()) {
      const child = rel ? `${rel}/${name}` : name;
      if (child === '.git') {
        for (const sub of ['info', 'hooks']) visit(`.git/${sub}`);
      } else if (statSync(path.join(dir, child)).isDirectory()) {
        out[`${child}/`] = 'folder';
        visit(child);
      } else {
        out[child] = createHash('sha1').update(readFileSync(path.join(dir, child))).digest('hex');
      }
    }
  };
  visit('');
  return JSON.stringify(out);
};
try {
  const gitAt = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'core.autocrlf=false', ...a], { cwd, encoding: 'utf8' });
  gitAt(fresh, 'init', '-q', '-b', 'main');
  await writeFile(path.join(fresh, 'README.md'), '# app\n');
  gitAt(fresh, 'add', '-A');
  gitAt(fresh, 'commit', '-q', '-m', 'init');
  const before = snapshot(fresh);

  run(fresh, 'init', '--agents', 'claude,codex', '--yes', '--no-open');
  const added = gitAt(fresh, 'worktree', 'add', '-b', 'feature', branch);
  const copy = await readFile(path.join(branch, 'lore', 'LORE.md'), 'utf8').catch(() => '');
  check(
    'git worktree add: LORE’s hook sets the worktree up, pointing at the main checkout',
    copy.includes(`${fresh.split(path.sep).join('/')}/lore/policies/`) && existsSync(path.join(branch, '.claude', 'settings.local.json')) && gitAt(branch, 'status', '--porcelain', '--untracked-files=all') === '',
    added.split('\n').find((l) => l.startsWith('LORE')) ?? '',
  );
  const inWorktree = spawnSync(process.execPath, [path.join(fresh, '.lore', 'lore.mjs'), 'session', '--agent', 'claude', '--repo', branch], { cwd: branch, encoding: 'utf8', env: { ...process.env, CI: '' } });
  worktreePid = JSON.parse(await readFile(path.join(fresh, '.lore', 'hud.json'), 'utf8').catch(() => 'null'))?.pid ?? null;
  check('a session in the worktree: the brief names the main checkout’s board by absolute path', inWorktree.stdout.includes(`${fresh.split(path.sep).join('/')}/.lore/board.json`), inWorktree.stdout.split('\n')[0]);
  const updated = run(fresh, 'update');
  check('lore update: everything current', updated.code === 0 && /Everything LORE generates is current/.test(updated.out), updated.code === 0 ? '' : updated.out);

  // How the owner works, and the owner HUD's shortcut (docs/plans/chat-and-probe.md, parts 3 and 4): both go with uninstall.
  const unset = run(fresh, 'mode');
  const chat = run(fresh, 'mode', 'chat');
  const briefChat = run(fresh, 'brief');
  const badMode = run(fresh, 'mode', 'sometimes');
  const shortcuts = await mkdtemp(path.join(tmpdir(), 'lore-shortcut-e2e-'));
  const withDir = (...a) => spawnSync(process.execPath, [bin, ...a], { cwd: fresh, encoding: 'utf8', timeout: 60_000, env: { ...process.env, LORE_SHORTCUT_DIR: shortcuts } });
  const place = process.platform === 'linux' ? 'menu' : 'desktop';
  const madeShortcut = withDir('shortcut', place);
  const where = withDir('shortcut');
  const made = readdirSync(shortcuts);
  check(
    'lore mode records how the owner works, and the brief says it; lore shortcut makes the owner HUD’s shortcut where asked',
    /^Not recorded yet\./m.test(unset.out) &&
      chat.code === 0 &&
      /The owner works in chat: run LORE's commands yourself/.test(briefChat.out) &&
      badMode.code === 1 &&
      madeShortcut.status === 0 &&
      made.length === 1 &&
      /^(LORE owner HUD - .+\.(lnk|command)|lore-owner-hud-.+\.desktop)$/.test(made[0]) &&
      where.stdout.includes(made[0]),
    [unset.out, chat.out, madeShortcut.stdout + madeShortcut.stderr, where.stdout].join(' | '),
  );

  const removed = run(fresh, 'uninstall');
  check('lore uninstall removes the owner HUD’s shortcut too', readdirSync(shortcuts).length === 0 && /removed the owner HUD's shortcut/.test(removed.out), removed.out);
  await rm(shortcuts, { recursive: true, force: true }).catch(() => {});
  check('lore uninstall stops the HUD and empties the worktree of LORE', removed.code === 0 && (!worktreePid || !alive(worktreePid)) && gitAt(branch, 'status', '--porcelain', '--untracked-files=all') === '', removed.code === 0 ? '' : removed.out);
  gitAt(fresh, 'worktree', 'remove', branch);
  check('…and the repository is byte for byte as it was before lore init', snapshot(fresh) === before);
} catch (err) {
  check('uninstall run', false, err.message);
} finally {
  if (worktreePid && alive(worktreePid)) process.kill(worktreePid);
  await rm(branch, { recursive: true, force: true }).catch(() => {});
  await rm(fresh, { recursive: true, force: true }).catch(() => {});
}
process.exit(results.every(Boolean) ? 0 : 1);
