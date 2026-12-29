/**
 * Tests for the calculator form (form.ts). Run with:  npm test
 */
import { describe, expect, it } from "vitest";
import { dayFromIso } from "./days";
import { DEFAULT_FORM, parseForm } from "./form";

const min = dayFromIso("2015-01-01")!;
const last = dayFromIso("2026-10-08")!;
const parse = (over: Partial<typeof DEFAULT_FORM>) => parseForm({ ...DEFAULT_FORM, ...over }, min, last - 30, last);

describe("cash buffer field", () => {
  it("defaults to 0: all starting capital is converted at the switch", () => {
    expect(DEFAULT_FORM.buffer).toBe("0");
    expect(parse({}).inputs?.cashBufferUsd).toBe(0);
  });

  it("accepts amounts like the other money fields, and rejects negatives", () => {
    expect(parse({ buffer: "$2,500" }).inputs?.cashBufferUsd).toBe(2_500);
    const bad = parse({ buffer: "-1" });
    expect(bad.inputs).toBeNull();
    expect(bad.errors.buffer).toBeDefined();
  });
});
