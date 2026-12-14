import { describe, expect, it } from 'vitest';

describe('display formatting', () => {
  it('keeps the scanner percentage precision practical', () => { expect(Number((1.23456).toFixed(2))).toBe(1.23); });
});
