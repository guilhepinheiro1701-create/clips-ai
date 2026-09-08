#!/usr/bin/env node
/**
 * Pull the latest ClipForge and do whatever that pull now requires.
 *
 *   npm run update      (or update.bat / ./update.sh)
 *
 * Re-cloning the repository to pick up a change is a waste of a 250 MB
 * storage directory and a .env that took effort to get right. The only reason
 * anyone does it is that a plain `git pull` sometimes is not enough — a new
 * dependency, a changed schema — and there is no way to tell which. So this
 * pulls, then looks at what actually changed and runs only what that needs.
 *
 * Local edits are never thrown away: if the tree is dirty, this stops and says
 * so rather than deciding for you.
 */
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { bold, dim, green, cyan, step, ok, warn, info, bail, setProgramName } from './lib/ui.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_WINDOWS = process.platform === 'win32';
const args = new Set(process.argv.slice(2));
const FORCE = args.has('--force');

setProgramName('Update');

function run(command, cmdArgs, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, cmdArgs, {
      cwd: ROOT,
      stdio: options.quiet ? 'ignore' : 'inherit',
      shell: IS_WINDOWS,
    });
    child.on('error', () => resolve(false));
    child.on('close', (code) => resolve(code === 0));
  });
}
function capture(command, cmdArgs) {
  const res = spawnSync(command, cmdArgs, { cwd: ROOT, encoding: 'utf8', shell: IS_WINDOWS, timeout: 120_000 });
  if (res.error || res.status !== 0) return null;
  return (res.stdout ?? '').trim();
}

async function main() {
  console.log(`
  ${bold('ClipForge')} ${dim('- update')}
  ${dim('Pulls the latest version and runs only what the change needs.')}
`);

  // --- Sanity -------------------------------------------------------------
  step('Checking the checkout');
  if (capture('git', ['rev-parse', '--is-inside-work-tree']) !== 'true') {
    bail('This folder is not a git checkout, so there is nothing to pull.', [
      'If you downloaded a ZIP, clone the project instead:',
      '  git clone https://github.com/guilhepinheiro1701-create/clips-ai.git',
    ]);
  }

  const branch = capture('git', ['rev-parse', '--abbrev-ref', 'HEAD']) ?? 'HEAD';
  ok(`on branch ${branch}`);

  // Anything staged or modified. Untracked files are fine — .env and storage/
  // are untracked by design and must survive.
  const dirty = capture('git', ['status', '--porcelain', '--untracked-files=no']);
  if (dirty && !FORCE) {
    bail('You have local changes that a pull could conflict with.', [
      'Keep them:     git stash            (then run this again, and: git stash pop)',
      'Discard them:  git checkout -- .    (this throws your edits away)',
      'Or re-run with --force to attempt the pull anyway.',
      '',
      'Changed files:',
      ...dirty.split('\n').map((l) => `  ${l}`),
    ]);
  }

  const before = capture('git', ['rev-parse', 'HEAD']);

  // --- Pull ---------------------------------------------------------------
  step('Fetching the latest version');
  if (!(await run('git', ['pull', '--ff-only', 'origin', branch]))) {
    bail('Could not pull.', [
      'If it complains about diverged history, your copy has commits the server does not.',
      `Reset to the published version with:  git reset --hard origin/${branch}`,
      '  (that discards local commits, but never touches .env or storage/)',
    ]);
  }

  const after = capture('git', ['rev-parse', 'HEAD']);
  if (before === after) {
    ok('already up to date');
    console.log(`\n  ${green(bold('Nothing to do.'))}\n`);
    return;
  }

  const changed = capture('git', ['diff', '--name-only', `${before}..${after}`])?.split('\n') ?? [];
  const subjects = capture('git', ['log', '--oneline', `${before}..${after}`])?.split('\n') ?? [];
  ok(`${subjects.length} new commit(s), ${changed.length} file(s) changed`);
  for (const line of subjects.slice(0, 8)) info(line);
  if (subjects.length > 8) info(`... and ${subjects.length - 8} more`);

  const touched = (...names) => changed.some((f) => names.some((n) => f === n || f.startsWith(n)));

  // --- Only what the change needs -----------------------------------------
  if (touched('package.json', 'package-lock.json')) {
    step('Installing changed dependencies');
    if (!(await run('npm', ['install']))) {
      bail('npm install failed.', ['Read the errors above, fix them, then run this again.']);
    }
    ok('dependencies up to date');
  }

  if (touched('prisma/')) {
    step('Updating the database schema');
    // Never --accept-data-loss here: an update must not silently drop a
    // column full of someone's projects. If the change needs that, it should
    // say so and let the user decide.
    if (!(await run('npx', ['prisma', 'db', 'push']))) {
      bail('The schema update failed.', [
        'Your data is untouched. Read the error above — if it warns about data loss,',
        'decide what to do before re-running with: npx prisma db push --accept-data-loss',
      ]);
    }
    ok('schema up to date');
  }

  if (touched('src/', 'next.config.mjs', 'public/')) {
    info('App code changed — restart ClipForge to pick it up.');
  }

  if (touched('.env.example')) {
    warn('.env.example changed — there may be new settings worth copying into your .env.');
    info('Compare them with:  git diff HEAD~1 -- .env.example');
  }

  console.log(`\n  ${green(bold('Updated.'))}\n`);
  console.log(`  ${dim('Start it again:')} ${cyan(IS_WINDOWS ? 'start.bat' : './start.sh')}`);
  console.log(`  ${dim('Check everything:  npm run doctor')}\n`);
}

main().catch((err) => {
  console.error(`\nUpdate failed: ${err?.message ?? err}\n`);
  process.exit(1);
});
