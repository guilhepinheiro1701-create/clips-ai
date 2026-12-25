/** The bundled sounds are only ever laid by hand: nothing adds one by itself. */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { OPERATIONS } from '@/lib/design/ops';
import { SFX_ABOUT, SFX_FILES, SFX_NAMES } from '@/lib/sfx';
import * as sfx from '@/lib/sfx';

describe('the bundled sounds', () => {
  it('each have a file and a description', () => {
    for (const name of SFX_NAMES) {
      expect(existsSync(path.join(process.cwd(), 'public', SFX_FILES[name])), name).toBe(true);
      expect(SFX_ABOUT[name].length).toBeGreaterThan(5);
    }
  });

  it('are never planned automatically', () => {
    expect(Object.keys(sfx).sort()).toEqual(['SFX_ABOUT', 'SFX_FILES', 'SFX_NAMES']);
    expect(OPERATIONS).not.toHaveProperty('set_auto_sfx');
    expect(OPERATIONS).toHaveProperty('add_sound');
  });
});
