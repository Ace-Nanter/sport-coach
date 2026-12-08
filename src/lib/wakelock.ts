"use client";

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

type NavigatorWithWakeLock = Navigator & {
  wakeLock?: { request(type: "screen"): Promise<WakeLockSentinelLike> };
};

let sentinel: WakeLockSentinelLike | null = null;

/** Ask the browser to keep the screen on while a timer runs. */
export async function requestWakeLock(): Promise<void> {
  if (typeof navigator === "undefined") return;
  try {
    const nav = navigator as NavigatorWithWakeLock;
    if (!nav.wakeLock) return;
    try {
      await sentinel?.release();
    } catch {
      // already released
    }
    sentinel = await nav.wakeLock.request("screen");
  } catch {
    sentinel = null;
  }
}

export function releaseWakeLock(): void {
  try {
    void sentinel?.release();
  } catch {
    // ignore
  }
  sentinel = null;
}
