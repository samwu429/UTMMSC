import { describe, expect, it } from 'vitest';
import { UPDATE_RELOAD_FLAG, type FlagStorage } from './pwa';
import { splashSkipped } from './SplashScreen';

function storage(flagged: boolean): FlagStorage & { items: Map<string, string> } {
  const items = new Map<string, string>(flagged ? [[UPDATE_RELOAD_FLAG, '1']] : []);
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

describe('splashSkipped', () => {
  it('plays the animation on an ordinary launch', () => {
    expect(splashSkipped(storage(false), () => false)).toBe(false);
    expect(splashSkipped(null, () => false)).toBe(false);
  });

  it('skips it on the reload after an update, and only that once', () => {
    const flagged = storage(true);
    expect(splashSkipped(flagged, () => false)).toBe(true);
    expect(flagged.items.size).toBe(0);
    expect(splashSkipped(flagged, () => false)).toBe(false);
  });

  it('skips it under reduced motion, still consuming the update flag', () => {
    const flagged = storage(true);
    expect(splashSkipped(flagged, () => true)).toBe(true);
    expect(flagged.items.size).toBe(0);
    expect(splashSkipped(storage(false), () => true)).toBe(true);
  });

  it('plays it when the motion preference cannot be read', () => {
    expect(
      splashSkipped(storage(false), () => {
        throw new Error('no matchMedia');
      }),
    ).toBe(false);
  });
});
