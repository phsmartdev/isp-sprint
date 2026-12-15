// O kit de design (docs/design-kit) é entregue a outros sistemas (ex.: Zenith): tem de ser igual ao RevOps.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import config from '../tailwind.config.js';
import preset from '../../../docs/design-kit/tailwind-preset.js';

const kit = join(__dirname, '../../../docs/design-kit');

describe('kit de design', () => {
  it('tokens.css do kit é cópia fiel do RevOps', () => {
    expect(readFileSync(join(kit, 'tokens.css'), 'utf8')).toBe(readFileSync(join(__dirname, '../src/styles/tokens.css'), 'utf8'));
  });
  it('preset Tailwind do kit tem o mesmo tema do RevOps', () => {
    expect(JSON.stringify(preset.theme)).toBe(JSON.stringify(config.theme));
  });
});
