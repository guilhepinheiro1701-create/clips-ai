import { describe, expect, it } from "vitest";
import { pickPage, readStatus, reelUrl } from "@/social/facebook";

describe("Facebook Reels", () => {
  it("posts to the Page linked to Instagram, else the first with a token", () => {
    const a = { id: "1", name: "A", access_token: "t1" };
    const b = { id: "2", name: "B", access_token: "t2", instagram_business_account: { id: "ig" } };
    const c = { id: "3", name: "C" };
    expect(pickPage([a, b])?.id).toBe("2");
    expect(pickPage([c, a])?.id).toBe("1");
    expect(pickPage([c])).toBeNull();
  });

  it("reads Meta's status as processing, published or a failure", () => {
    expect(readStatus({ video_status: "processing", publishing_phase: { status: "not_started" } })).toBe("processing");
    expect(readStatus({ video_status: "ready", publishing_phase: { status: "complete" } })).toBe("published");
    expect(readStatus({ processing_phase: { status: "error", error: { message: "Aspect ratio" } } })).toEqual({ error: "Aspect ratio" });
    expect(readStatus({ video_status: "error" })).toEqual({ error: "no reason given" });
  });

  it("makes a full link of Meta's permalink", () => {
    expect(reelUrl("/reel/123", "123")).toBe("https://www.facebook.com/reel/123");
    expect(reelUrl("https://www.facebook.com/x/videos/9", "9")).toBe("https://www.facebook.com/x/videos/9");
    expect(reelUrl(undefined, "77")).toBe("https://www.facebook.com/reel/77");
  });
});
