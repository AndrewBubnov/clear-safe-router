#!/usr/bin/env node
// Zero-dependency CLI shipped with the package. `SKILL.md` inside node_modules
// is invisible to skill runners (they scan fixed directories like
// .claude/skills/), so the CLI prints the skill on demand and installs it into
// a scanned directory.
//
//   clear-safe-router skill                 print SKILL.md
//   clear-safe-router skill install         copy into ./.claude/skills/clear-safe-router/
//   clear-safe-router skill install --to X  copy into X/clear-safe-router/
//   clear-safe-router generate [--routes X] [--out Y]
//                                           generate the route tree in-process
//                                           (no child process, cwd-relative)
import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillDir = path.join(packageRoot, 'skills', 'getting-started');
const SKILL = path.join(skillDir, 'SKILL.md');
const HINT = '[clear-safe-router]';
const { version } = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));

const usage = () =>
  [
    `${HINT} usage (package version ${version} — the skill describes THIS version):`,
    '  clear-safe-router skill                 print the AI skill (SKILL.md)',
    '  clear-safe-router skill install         copy into ./.claude/skills/clear-safe-router/',
    '  clear-safe-router skill install --to X  copy into <X>/clear-safe-router/',
    '  clear-safe-router generate [--routes X] [--out Y]  generate the route tree (cwd-relative, in-process)',
  ].join('\n');

const command = process.argv[2];
const sub = process.argv[3];

if (command === 'skill' && sub === 'install') {
  const flagIndex = process.argv.indexOf('--to');
  const targetRoot =
    flagIndex > -1 && process.argv[flagIndex + 1]
      ? path.resolve(process.argv[flagIndex + 1])
      : path.resolve('.claude', 'skills');
  const target = path.join(targetRoot, 'clear-safe-router');
  try {
    mkdirSync(targetRoot, { recursive: true });
    cpSync(skillDir, target, { recursive: true });
    console.log(`${HINT} AI skill installed at ${target}`);
    console.log(`${HINT} point your agent harness at ${path.join(target, 'SKILL.md')} (or scan the parent directory)`);
  } catch (error) {
    console.error(`${HINT} install failed: ${error.message}`);
    process.exitCode = 1;
  }
} else if (command === 'generate') {
  // Runs the generator as a module, in this process — no child process, so
  // sandboxes/CI that forbid spawned children with pipe stdio still work.
  // The generator reads process.argv for --routes/--out (argv.slice(2) starts
  // at 'generate') and CLEAR_ROUTER_ROOT for the base directory.
  try {
    process.env.CLEAR_ROUTER_ROOT ??= process.cwd();
    await import(new URL(`file://${path.join(packageRoot, 'scripts', 'generate-routes.mjs').replaceAll('\\', '/')}`).href);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
} else if (command === 'skill') {
  if (!existsSync(SKILL)) {
    console.error(`${HINT} SKILL.md not found in the installed package (expected ${SKILL})`);
    process.exitCode = 1;
  } else {
    process.stdout.write(readFileSync(SKILL, 'utf8'));
  }
} else if (command === 'skill:install') {
  console.error(`${HINT} unknown command "skill:install" — "skill install" is two words.`);
  process.exitCode = 1;
} else {
  console.error(usage());
  process.exitCode = command === undefined ? 0 : 1;
}
