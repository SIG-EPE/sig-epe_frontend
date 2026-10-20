import { describe, expect, it, vi } from 'vitest';
import { readRecoveryDetails } from '../bounded-recovery-reader';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe('bounded recovery detail reads', () => {
  it('reads all50 once with peak5 and stable input order despite out-of-order responses', async () => {
    const pending = Array.from({ length: 50 }, () => deferred<number>());
    let active = 0;
    let peak = 0;
    const read = vi.fn(async (index: number) => {
      peak = Math.max(peak, ++active);
      try { return await pending[index].promise; } finally { active--; }
    });
    const result = readRecoveryDetails(pending.map((_, i) => i), read, new AbortController().signal);
    expect(read).toHaveBeenCalledTimes(5);
    for (let batch = 0; batch < 10; batch++) {
      for (let i = 4; i >= 0; i--) pending[batch * 5 + i].resolve(batch * 5 + i);
      await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    }
    expect(await result).toEqual(pending.map((_, i) => i));
    expect(read).toHaveBeenCalledTimes(50);
    expect(peak).toBe(5);
  });

  it('stops queued GETs on abort even if transport ignores cancellation', async () => {
    const controller = new AbortController();
    const pending = deferred<number>();
    const read = vi.fn(() => pending.promise);
    const result = readRecoveryDetails(Array.from({ length: 50 }, (_, i) => i), read, controller.signal);
    const rejected = expect(result).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    pending.resolve(1);
    await rejected;
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('propagates read failure without dispatching the remaining queue or retrying a command', async () => {
    const pending = deferred<number>();
    const read = vi.fn(() => pending.promise);
    const result = readRecoveryDetails(Array.from({ length: 50 }, (_, i) => i), read, new AbortController().signal);
    const error = new Error('read failed');
    const rejected = expect(result).rejects.toBe(error);
    pending.reject(error);
    await rejected;
    expect(read).toHaveBeenCalledTimes(5);
  });
});
