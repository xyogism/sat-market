import { describe, expect, it } from "vitest";
import { TtlCache } from "./ttlCache";

describe("TtlCache", () => {
  it("expires entries and caps its size", () => {
    let t = 0;
    const c = new TtlCache<number>(2, () => t);
    c.set("a", 1, 100);
    expect(c.get("a")).toBe(1);
    t = 100;
    expect(c.get("a")).toBeUndefined();
    c.set("a", 1, 1000);
    c.set("b", 2, 1000);
    c.set("c", 3, 1000);
    expect(c.get("a")).toBeUndefined(); // oldest dropped
    expect(c.get("b")).toBe(2);
    expect(c.size).toBe(2);
  });
});
