import { describe, expect, it } from 'vitest';
import { isNewMapFocus } from './mapFocus';

describe('isNewMapFocus', () => {
  it('requests camera focus only when the focused map changes', () => {
    expect(isNewMapFocus(null, 'ship')).toBe(true);
    expect(isNewMapFocus('ship', 'ship')).toBe(false);
    expect(isNewMapFocus('ship', null)).toBe(false);
    expect(isNewMapFocus(null, 'ship')).toBe(true);
    expect(isNewMapFocus('ship', 'room')).toBe(true);
  });
});
