"use client";

/**
 * Building blocks shared by both modes of the Bitcoin Standard calculator
 * (StandardCalculator.tsx for estimates, BankCalculator.tsx for bank data):
 * labelled fields, number inputs, and a debounce hook.
 */
import { useEffect, useState } from "react";

/** `value`, but only after it stopped changing for `ms` milliseconds. */
export function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/** Label + input + hint or error message. */
export function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: React.ReactNode;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {error ? <p className="text-xs text-down">{error}</p> : hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

export interface TextInputProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  invalid: boolean;
  prefix?: string;
  placeholder?: string;
  small?: boolean;
  /** Accessible name when no <label for> points at this input. */
  label?: string;
}

/** A text box for numbers, with a "$" or "₿" in front. */
export function TextInput({ id, value, onChange, invalid, prefix, placeholder, small = false, label }: TextInputProps) {
  return (
    <div className="relative w-full">
      {prefix && (
        <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted">{prefix}</span>
      )}
      <input
        id={id}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="decimal"
        autoComplete="off"
        placeholder={placeholder}
        aria-invalid={invalid}
        className={`w-full rounded-lg border bg-bg pr-3 pl-7 font-mono focus:ring-2 focus:ring-btc focus:outline-none ${
          small ? "py-1.5 text-sm" : "py-2.5"
        } ${invalid ? "border-down" : "border-line"}`}
      />
    </div>
  );
}

export const MoneyInput = (props: Omit<TextInputProps, "prefix">) => <TextInput {...props} prefix="$" />;

/** The cash buffer's hint, shared by both modes (states the "one-time buffer" choice). */
export function BufferHint() {
  return (
    <>
      Part of your starting capital kept in dollars and spent before any BTC; 0 = all of it becomes BTC. One-time:
      paychecks don&apos;t top it back up, they all go into BTC.
    </>
  );
}
