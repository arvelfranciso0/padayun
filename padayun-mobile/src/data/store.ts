import { useSyncExternalStore } from 'react';

/**
 * A tiny in-memory store for the static build: one value, shared by every
 * screen that reads it, gone on reload. Each one gets replaced by a TanStack
 * Query read and mutation once the backend exists.
 */
export function createStore<T extends object>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return {
    use: () => useSyncExternalStore(subscribe, () => value, () => value),
    get: () => value,
    update: (patch: Partial<T>) => {
      value = { ...value, ...patch };
      listeners.forEach((listener) => listener());
    },
    /** Replace the whole value, e.g. to clear it. */
    set: (next: T) => {
      value = next;
      listeners.forEach((listener) => listener());
    },
  };
}
