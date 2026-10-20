"use client";

import { useEffect, useRef } from "react";

const DRIVE_PROJECTION_POLL_INTERVAL_MS = 15_000;
const DRIVE_PROJECTION_OBSERVATION_WINDOW_MS = 180_000;

interface UseDriveProjectionPollingOptions {
  hasPendingProjection: boolean;
  refetch: () => Promise<unknown> | unknown;
  resourceKey?: string;
}

interface ProjectionRead {
  key: string;
  promise: Promise<unknown>;
}

export function useDriveProjectionPolling({
  hasPendingProjection,
  refetch,
  resourceKey = '',
}: UseDriveProjectionPollingOptions): void {
  const refetchRef = useRef(refetch);
  const inFlightRef = useRef<ProjectionRead | null>(null);
  refetchRef.current = refetch;

  useEffect(() => {
    if (!hasPendingProjection) return;

    const observationEndsAt = Date.now() + DRIVE_PROJECTION_OBSERVATION_WINDOW_MS;
    let intervalId: number | null = null;
    let active = true;

    function stopPolling(): void {
      if (intervalId === null) return;
      window.clearInterval(intervalId);
      intervalId = null;
    }

    function startPolling(): void {
      if (document.hidden || intervalId !== null || Date.now() >= observationEndsAt) {
        return;
      }
      intervalId = window.setInterval(() => {
        if (document.hidden || Date.now() >= observationEndsAt) {
          stopPolling();
          return;
        }
        if (inFlightRef.current?.key === resourceKey) return;
        const promise = Promise.resolve().then(() => active ? refetchRef.current() : undefined)
          .catch(() => undefined)
          .finally(() => {
            if (inFlightRef.current?.promise === promise) inFlightRef.current = null;
          });
        inFlightRef.current = { key: resourceKey, promise };
      }, DRIVE_PROJECTION_POLL_INTERVAL_MS);
    }

    function handleVisibilityChange(): void {
      if (document.hidden) {
        stopPolling();
        return;
      }
      startPolling();
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    startPolling();

    return () => {
      active = false;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      stopPolling();
    };
  }, [hasPendingProjection, resourceKey]);
}
