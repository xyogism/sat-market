"use client";

/**
 * A small pool of web workers for the sensitivity analysis (sens.worker.ts):
 * one per CPU core minus one, 1 to 4. Tasks wait in a priority queue (lower
 * first: the heatmap before the entry points) and go to whichever worker is
 * free. Each task belongs to a "lane" (heatmap, goal, entries...): cancelling
 * a lane drops its queued tasks (their promises reject with CANCELLED);
 * tasks already running finish, and the caller ignores stale answers.
 * Without workers, tasks run on the main thread, one per tick.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPriceLookup, type PriceLookup } from "@/lib/standard/prices";
import { type PriceCache, runSensTask, type SensTask, type SensTaskResult } from "@/lib/standard/sensitivity";
import type { DailyClose } from "@/lib/standard/types";

export const CANCELLED = "cancelled";

interface Job {
  id: number;
  lane: string;
  priority: number;
  task: SensTask;
  resolve: (r: unknown) => void;
  reject: (e: Error) => void;
}

type Out = { type: "done"; id: number; result: unknown; ms: number } | { type: "error"; id: number; message: string };

export interface SensPool {
  run<T extends SensTask>(task: T, lane: string, priority: number): Promise<SensTaskResult<T>>;
  cancel(lane: string): void;
  /** Workers in use (0 = main thread). */
  size: number;
}

export function useSensPool(closes: DailyClose[]): SensPool {
  const workers = useRef<{ w: Worker; busy: Job | null }[]>([]);
  const queue = useRef<Job[]>([]);
  const nextId = useRef(0);
  const [size, setSize] = useState(0);
  const main = useRef<{ history: PriceLookup; cache: PriceCache; running: boolean } | null>(null);

  // pump() schedules itself again on the main thread; through a ref, as a callback can't name itself.
  const pumpAgain = useRef<() => void>(() => {});
  const pump = useCallback(() => {
    const q = queue.current;
    if (workers.current.length === 0) {
      // Main thread: one task per tick so the page keeps painting.
      if (!main.current || main.current.running || q.length === 0) return;
      q.sort((a, b) => a.priority - b.priority || a.id - b.id);
      const job = q.shift()!;
      main.current.running = true;
      setTimeout(() => {
        try {
          job.resolve(runSensTask(job.task, main.current!.history, main.current!.cache));
        } catch (err) {
          job.reject(err instanceof Error ? err : new Error(String(err)));
        }
        main.current!.running = false;
        pumpAgain.current();
      }, 0);
      return;
    }
    for (const slot of workers.current) {
      if (slot.busy || q.length === 0) continue;
      q.sort((a, b) => a.priority - b.priority || a.id - b.id);
      const job = q.shift()!;
      slot.busy = job;
      slot.w.postMessage({ type: "task", id: job.id, task: job.task });
    }
  }, []);

  useEffect(() => {
    pumpAgain.current = pump;
  }, [pump]);

  useEffect(() => {
    const n = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
    const slots: { w: Worker; busy: Job | null }[] = [];
    try {
      for (let i = 0; i < n; i++) {
        const w = new Worker(new URL("../lib/standard/sens.worker.ts", import.meta.url), { type: "module" });
        const slot = { w, busy: null as Job | null };
        w.onmessage = (e: MessageEvent<Out>) => {
          const job = slot.busy;
          slot.busy = null;
          if (job && job.id === e.data.id) {
            if (e.data.type === "done") job.resolve(e.data.result);
            else job.reject(new Error(e.data.message));
          }
          pump();
        };
        w.onerror = (ev) => {
          ev.preventDefault();
          const job = slot.busy;
          slot.busy = null;
          job?.reject(new Error("The calculation worker stopped"));
          pump();
        };
        w.postMessage({ type: "init", closes });
        slots.push(slot);
      }
    } catch {
      for (const s of slots) s.w.terminate();
      slots.length = 0;
    }
    workers.current = slots;
    main.current = slots.length ? null : { history: createPriceLookup(closes), cache: new Map(), running: false };
    setTimeout(() => setSize(slots.length), 0);
    pump();
    return () => {
      for (const s of slots) {
        s.busy?.reject(new Error(CANCELLED));
        s.w.terminate();
      }
      workers.current = [];
    };
  }, [closes, pump]);

  const run = useCallback(
    <T extends SensTask>(task: T, lane: string, priority: number) =>
      new Promise<SensTaskResult<T>>((resolve, reject) => {
        queue.current.push({ id: ++nextId.current, lane, priority, task, resolve: resolve as (r: unknown) => void, reject });
        pump();
      }),
    [pump],
  );
  const cancel = useCallback((lane: string) => {
    const keep: Job[] = [];
    for (const job of queue.current) {
      if (job.lane === lane) job.reject(new Error(CANCELLED));
      else keep.push(job);
    }
    queue.current = keep;
  }, []);

  return useMemo(() => ({ run, cancel, size }), [run, cancel, size]);
}
