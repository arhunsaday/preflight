import { AsyncLocalStorage } from "node:async_hooks";

/** The signal of the command being executed, when the caller can cancel it. */
const running = new AsyncLocalStorage<AbortSignal>();

export const runCancellable = <T>(signal: AbortSignal | undefined, run: () => Promise<T>) =>
  signal ? running.run(signal, run) : run();

export const cancelSignal = () => running.getStore();

/** Throws once cancelled; called before a step that cannot be undone midway. */
export const throwIfCancelled = () => running.getStore()?.throwIfAborted();

/** A timeout that also ends when the running command is cancelled. */
export const timeoutSignal = (ms: number) => {
  const cancel = running.getStore();
  const timeout = AbortSignal.timeout(ms);
  return cancel ? AbortSignal.any([cancel, timeout]) : timeout;
};
