"use client";

/**
 * Runs calculator jobs (lib/standard/labRun.ts) in a web worker, so dragging
 * a slider never blocks the page: with "Best" each scenario is two full
 * simulations, and up to 4 saved scenarios are compared next to the current
 * one. The newest job wins; answers to older jobs are dropped. If the
 * worker can't start (old browser, blocked), jobs run on the main thread.
 */
import { useEffect, useRef, useState } from "react";
import { computeLabJob, type LabJob, type LabResult } from "@/lib/standard/labRun";
import type { PriceLookup } from "@/lib/standard/prices";
import { createPriceLookup } from "@/lib/standard/prices";
import type { DailyClose } from "@/lib/standard/types";

type Out<R> = { type: "result"; id: number; result: R } | { type: "error"; id: number; message: string };

export interface WorkerRuns<J, R> {
  /** The newest finished result (kept while a newer job runs, or while inputs don't parse). */
  result: R | null;
  /** The job `result` answers. */
  resultJob: J | null;
  /** `job` hasn't been answered yet. */
  pending: boolean;
  error: string | null;
}

export type LabRuns = WorkerRuns<LabJob, LabResult>;

export function useLabRuns(closes: DailyClose[], job: LabJob | null): LabRuns {
  return useWorkerRuns(closes, job, "run", computeLabJob);
}

function useWorkerRuns<J, R>(closes: DailyClose[], job: J | null, kind: "run", compute: (job: J, prices: PriceLookup) => R): WorkerRuns<J, R> {
  const workerRef = useRef<Worker | null>(null);
  // true when the worker couldn't start: jobs then run on the main thread.
  const [fallback, setFallback] = useState(false);
  const latest = useRef(0);
  const [state, setState] = useState<{ job: J | null; result: R | null; error: string | null }>({
    job: null,
    result: null,
    error: null,
  });
  const jobs = useRef(new Map<number, J>());

  // Start the worker once per set of closes.
  useEffect(() => {
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL("../lib/standard/lab.worker.ts", import.meta.url), { type: "module" });
    } catch {
      setTimeout(() => setFallback(true), 0);
      return;
    }
    worker.onmessage = (e: MessageEvent<Out<R>>) => {
      const msg = e.data;
      const done = jobs.current.get(msg.id) ?? null;
      jobs.current.delete(msg.id);
      if (msg.id !== latest.current) return;
      setState((s) => (msg.type === "result" ? { job: done, result: msg.result, error: null } : { ...s, job: done, error: msg.message }));
    };
    worker.onerror = () => {
      // A worker that fails to load: switch to the main thread for good.
      worker?.terminate();
      workerRef.current = null;
      setFallback(true); // the effect below then re-runs the latest job here
    };
    worker.postMessage({ type: "init", closes });
    workerRef.current = worker;
    return () => {
      worker?.terminate();
      workerRef.current = null;
    };
  }, [closes]);

  // Send each new job (fallback: compute it on the main thread, after this render).
  const prices = useRef<{ closes: DailyClose[]; lookup: ReturnType<typeof createPriceLookup> } | null>(null);
  useEffect(() => {
    if (!job) return;
    const id = ++latest.current;
    const worker = workerRef.current;
    if (worker && !fallback) {
      jobs.current.set(id, job);
      worker.postMessage({ type: kind, id, job });
      return;
    }
    const timer = setTimeout(() => {
      if (!prices.current || prices.current.closes !== closes) prices.current = { closes, lookup: createPriceLookup(closes) };
      try {
        const result = compute(job, prices.current.lookup);
        if (id === latest.current) setState({ job, result, error: null });
      } catch (err) {
        if (id === latest.current) setState((s) => ({ ...s, job, error: err instanceof Error ? err.message : String(err) }));
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [job, closes, fallback, kind, compute]);

  return { result: state.result, resultJob: state.job, pending: !!job && state.job !== job, error: job ? state.error : null };
}
