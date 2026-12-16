// Divergence — Twin Worlds: hand-in entry point (Node 22+, standard library only).
//
// The game itself is the static site in game/ (open game/index.html in any
// browser; it runs offline, from file:// or any static host, with no network
// requests and no external assets). This program hands the entry in: it copies
// game/ and screenshots/ from beside this file into the output directory
// (MAKEFUN_OUTPUT_DIR, default /output) and writes dossier.json there using
// the vendored make.fun library in vendor/.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//
// Exit code is 0 on success. If the dossier builder refuses the entry (too
// many or too large screenshots, oversized game tree, missing index.html),
// every problem found is printed to stderr and the exit code is 1.

import { cpSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Scorer caps for this bounty.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) {
  cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });
}

try {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, caps));
  console.log('Divergence handed in: game/, screenshots/ and dossier.json written to ' + out);
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  console.error('main.ts: no dossier.json written: ' + err.message);
  for (const problem of diagnose(out)) console.error('  ' + problem);
  process.exitCode = 1;
}

// Walk the copied tree and report every cap or format problem at once, so a
// refused entry can be fixed in one pass instead of one error at a time.
function diagnose(root: string): string[] {
  const problems: string[] = [];
  const gameDir = join(root, 'game');
  if (!existsSync(join(gameDir, 'index.html'))) {
    problems.push('game/index.html is missing');
  }
  let files = 0;
  let bytes = 0;
  const walk = (dir: string, rel: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = rel === '' ? entry.name : rel + '/' + entry.name;
      if (Buffer.byteLength(path) > caps.game_path_max_bytes) {
        problems.push('game/' + path + ' path is over ' + caps.game_path_max_bytes + ' bytes');
      }
      files += 1;
      if (entry.isDirectory()) walk(join(dir, entry.name), path);
      else if (entry.isFile()) bytes += statSync(join(dir, entry.name)).size;
      else problems.push('game/' + path + ' is not a plain file or directory');
    }
  };
  if (existsSync(gameDir)) walk(gameDir, '');
  if (files > caps.game_max_files) problems.push('game/ has ' + files + ' entries (max ' + caps.game_max_files + ')');
  if (bytes > caps.game_max_bytes) problems.push('game/ files total ' + bytes + ' bytes (max ' + caps.game_max_bytes + ')');

  const shotsDir = join(root, 'screenshots');
  const shots = existsSync(shotsDir)
    ? readdirSync(shotsDir).filter((name) => !name.startsWith('.')).sort()
    : [];
  if (shots.length === 0) problems.push('screenshots/ holds no image (the first by name is the cover)');
  if (shots.length > caps.screenshots.max) {
    problems.push('screenshots/ has ' + shots.length + ' files (max ' + caps.screenshots.max + '): ' + shots.join(', '));
  }
  for (const name of shots) {
    const path = join(shotsDir, name);
    const size = statSync(path).size;
    if (size > caps.screenshots.max_bytes) {
      problems.push('screenshots/' + name + ' is ' + size + ' bytes (max ' + caps.screenshots.max_bytes + ')');
    }
    const head = Buffer.alloc(4);
    const fd = openSync(path, 'r');
    try { readSync(fd, head, 0, 4, 0); } finally { closeSync(fd); }
    const isJpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
    const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    if (!isJpeg && !isPng) problems.push('screenshots/' + name + ' is neither a PNG nor a JPEG');
  }
  return problems;
}
