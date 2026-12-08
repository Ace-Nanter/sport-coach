"use client";

import { useSyncExternalStore } from "react";

export interface LocalStore<T> {
  get(): T;
  set(value: T): void;
  clear(): void;
  subscribe(listener: () => void): () => void;
}

/**
 * Minimal localStorage-backed store meant to be read through
 * useSyncExternalStore. The server snapshot stays the fallback so SSR and
 * hydration agree; the client swaps in the stored value right after
 * hydration, without mismatch warnings.
 */
export function createLocalStore<T>(
  key: string,
  fallback: T,
  parse: (raw: unknown) => T,
): LocalStore<T> {
  let cached: T | null = null;

  const read = (): T => {
    if (cached !== null) return cached;
    try {
      const raw = window.localStorage.getItem(key);
      cached = raw === null ? fallback : parse(JSON.parse(raw));
    } catch {
      cached = fallback;
    }
    return cached;
  };

  const listeners = new Set<() => void>();

  return {
    get: read,
    set(value) {
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // storage unavailable: keep the in-memory value
      }
      cached = value;
      for (const listener of listeners) listener();
    },
    clear() {
      try {
        window.localStorage.removeItem(key);
      } catch {
        // ignore
      }
      cached = null;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      const onStorage = () => {
        cached = null; // re-read external changes (other tabs)
        listener();
      };
      window.addEventListener("storage", onStorage);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", onStorage);
      };
    },
  };
}

export function useLocalStore<T>(store: LocalStore<T>, fallback: T): T {
  return useSyncExternalStore(
    store.subscribe,
    store.get,
    () => fallback,
  );
}
