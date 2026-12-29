import { describe, expect, it } from "vitest";
import { goodsItemMeta, pageMeta, SITE_DESCRIPTION, SITE_TITLE } from "./seo";

const text = (m: { title?: unknown }) => String(m.title);

describe("seo", () => {
  it("pageMeta carries OpenGraph, twitter and canonical", () => {
    const m = pageMeta({ title: "T", description: "D", path: "/x" });
    expect(m.alternates?.canonical).toBe("/x");
    expect(m.openGraph).toMatchObject({ title: "T · Sat Market", description: "D", url: "/x", siteName: "Sat Market" });
    expect(m.twitter).toMatchObject({ card: "summary" });
    expect(m.robots).toBeUndefined();
    expect(pageMeta({ title: "T", description: "D", path: "/x", noindex: true }).robots).toMatchObject({ index: false });
    expect(pageMeta({ title: "T", description: "D" }).alternates).toBeUndefined();
  });

  it("the site title says what the site is", () => {
    expect(SITE_TITLE).toBe("Sat Market: Pricing Life on a Bitcoin Standard");
    expect(SITE_DESCRIPTION).toMatch(/sats/);
    expect(SITE_DESCRIPTION).not.toMatch(/stock/i);
  });

  it("goods items are unique and unknown ones are noindex", () => {
    const item = { name: "Eggs", unit: "dozen", category: "groceries", sats: 5000, usd: 3.5, month: "2026-08-01" };
    const m = goodsItemMeta("eggs", item);
    expect(text(m)).toBe("Eggs price in sats");
    expect(m.description).toContain("5,000 sats ($3.5) per dozen");
    expect(text(goodsItemMeta("milk", { ...item, name: "Milk" }))).not.toBe(text(m));
    expect(goodsItemMeta("nope", null).robots).toMatchObject({ index: false });
  });
});
