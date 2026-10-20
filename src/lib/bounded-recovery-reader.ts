import { awaitQueryWithSignal } from './query-cache';

// Límite solo para GET de recuperación; no cambia lotes ni escrituras financieras.
export async function readRecoveryDetails<Input, Result>(
  inputs: readonly Input[],
  read: (input: Input, signal: AbortSignal) => Promise<Result>,
  signal: AbortSignal,
): Promise<Result[]> {
  const results = new Array<Result>(inputs.length);
  let cursor = 0;
  let failed = false;
  async function worker(): Promise<void> {
    try {
      while (!failed && cursor < inputs.length) {
        signal.throwIfAborted();
        const index = cursor++;
        results[index] = await awaitQueryWithSignal(read(inputs[index], signal), signal);
        signal.throwIfAborted();
      }
    } catch (error) {
      failed = true;
      throw error;
    }
  }
  await Promise.all(Array.from({ length: Math.min(5, inputs.length) }, worker));
  signal.throwIfAborted();
  return results;
}
