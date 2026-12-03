/**
 * Copy text, on plain HTTP too.
 *
 * Browsers only offer `navigator.clipboard` on HTTPS and localhost. On a home
 * server opened as http://umbrel.local it does not exist, so this falls back to
 * selecting the text in a hidden field and copying that.
 */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const focused = document.activeElement as HTMLElement | null;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  try {
    field.select();
    if (!document.execCommand('copy')) throw new Error('The browser refused to copy');
  } finally {
    field.remove();
    focused?.focus();
  }
}
