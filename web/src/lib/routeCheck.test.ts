import { describe, expect, it } from "vitest";
import { checkGoodsPath } from "./routeCheck";

describe("checkGoodsPath", () => {
  const slugs = new Set(["eggs", "smartphones"]);
  const exists = async (s: string) => slugs.has(s);
  it("knows slugs, the lecture route and junk", async () => {
    expect(await checkGoodsPath("eggs", exists)).toBe("ok");
    expect(await checkGoodsPath("Eggs", exists)).toBe("ok");
    expect(await checkGoodsPath("lecture", exists)).toBe("ok");
    expect(await checkGoodsPath("nope", exists)).toBe("not-found");
    expect(await checkGoodsPath("a b", exists)).toBe("not-found");
    expect(await checkGoodsPath("%E0%A4%A", exists)).toBe("not-found");
  });
});
