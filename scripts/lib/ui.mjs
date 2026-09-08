/**
 * Console output shared by the setup scripts.
 *
 * Extracted so `setup.mjs` and `setup-ai.mjs` cannot drift into looking like
 * two different programs. Zero dependencies on purpose: setup runs before
 * `npm install` has necessarily happened.
 */
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;

export const paint = (code, text) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);
export const bold = (t) => paint('1', t);
export const dim = (t) => paint('2', t);
export const green = (t) => paint('32', t);
export const yellow = (t) => paint('33', t);
export const red = (t) => paint('31', t);
export const cyan = (t) => paint('36', t);

let stepNumber = 0;
export const step = (title) => console.log(`\n${bold(`[${++stepNumber}] ${title}`)}`);
export const ok = (msg) => console.log(`    ${green('OK')} ${msg}`);
export const warn = (msg) => console.log(`    ${yellow('!')}  ${msg}`);
export const info = (msg) => console.log(`       ${dim(msg)}`);

/**
 * What `bail` calls itself. Each script sets this once, so the update script
 * does not announce that "setup" stopped.
 */
let programName = 'Setup';
export const setProgramName = (name) => {
  programName = name;
};

export function bail(message, fixes = []) {
  console.log(`\n${red(bold(`${programName} stopped.`))} ${message}\n`);
  for (const fix of fixes) console.log(`  -> ${fix}`);
  console.log();
  process.exit(1);
}

/** Human-readable byte size, for download progress. */
export function humanBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '?';
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(0)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}
