/**
 * What a model wrote, as plain words. Small models sometimes answer a field
 * with a piece of the JSON around it, or break an accented letter in two
 * (U+FFFD); older clips keep both, so this runs on the way in and on the way out.
 */
const FIELDS = ['hook', 'title', 'text', 'description'];

export function plainWords(value: string, field = 'hook'): string {
  let s = value;
  if (/^\s*(```|[{[])/.test(s) && /["'][\w ]+["']\s*:|^\s*[{[]\s*["'{]/.test(s)) {
    // The field asked for first, then any of the readable ones. Cut-off JSON does not parse, so it is read as text.
    const said = [field, ...FIELDS].map((f) => new RegExp(`"${f}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`).exec(s)?.[1]).find((x) => x?.trim());
    s = said ? said.replace(/\\n/g, ' ').replace(/\\u([0-9a-f]{4})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))).replace(/\\(.)/g, '$1') : '';
  }
  return s.replace(/\uFFFD+/g, '').replace(/[ \t]{2,}/g, ' ').trim();
}
