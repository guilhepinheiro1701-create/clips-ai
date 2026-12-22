import { describe, expect, it } from "vitest";
import { linkKey, metrics, type PostedVideo } from "@/lib/metrics";
import type { ViewxData } from "@/lib/viewx/types";

const day = (date: string, tiktok: number, instagram: number, posts = 2) => ({
  date,
  views: tiktok + instagram,
  posts,
  byPlatform: { tiktok, instagram },
});

const data = {
  takenAt: "2026-12-22T12:00:00.000Z",
  campaigns: [{ id: "cmp", name: "Campeonato - Lumo" }],
  boards: {},
  account: {
    viewsByDay: [day("2026-12-19", 100, 50), day("2026-12-20", 200, 100), day("2026-12-21", 300, 0), day("2026-12-22", 400, 100)],
    submissions: [
      { id: "s1", campaignId: "cmp", platform: "tiktok", url: "https://www.tiktok.com/@eu/video/111?lang=pt", status: "approved", views: 900, createdAt: "2026-12-21T10:00:00Z" },
      { id: "s2", campaignId: "cmp", platform: "instagram", url: "https://instagram.com/reel/ABC/", status: "approved", views: 300, createdAt: "2026-12-20T10:00:00Z" },
      { id: "s3", campaignId: "cmp", platform: "tiktok", url: "https://tiktok.com/@eu/video/222", status: "approved", views: 50, createdAt: "2026-11-01T10:00:00Z" },
    ],
  },
} as unknown as ViewxData;

const posted: PostedVideo[] = [
  { id: "p1", platform: "tiktok", title: "O corte do ano", url: "https://vm.tiktok.com/@eu/video/111", views: null, publishedAt: "2026-12-21T09:00:00Z", clipId: "c1" },
  { id: "p2", platform: "youtube", title: "Short", url: "https://youtube.com/shorts/xyz", views: 1200, publishedAt: "2026-12-22T09:00:00Z", clipId: "c2" },
];

describe("metrics", () => {
  it("reduces links from both sources to the same video", () => {
    expect(linkKey("https://www.tiktok.com/@eu/video/111?lang=pt")).toBe("tiktok:111");
    expect(linkKey("https://youtu.be/xyz")).toBe("youtube:xyz");
    expect(linkKey("https://www.youtube.com/watch?v=xyz")).toBe("youtube:xyz");
    expect(linkKey("https://instagram.com/reel/ABC/")).toBe("instagram:ABC");
  });

  it("totals the window from Viewx's statement, per channel and per day", () => {
    const m = metrics(data, posted, 2);
    expect(m).toMatchObject({ days: 2, from: "2026-12-21", to: "2026-12-22", total: 800, previous: 450, perDay: 400, posts: 4 });
    expect(m.byChannel[0]).toMatchObject({ platform: "tiktok", views: 700 });
    expect(m.byChannel.find((c) => c.platform === "instagram")).toMatchObject({ views: 100 });
    expect(m.daily.map((d) => d.views)).toEqual([300, 500]);
  });

  it("ranks the videos, once each, with ClipForge's title", () => {
    const m = metrics(data, posted, 0);
    expect(m.top.map((v) => [v.platform, v.views, v.source])).toEqual([
      ["youtube", 1200, "clipforge"],
      ["tiktok", 900, "both"],
      ["instagram", 300, "viewx"],
      ["tiktok", 50, "viewx"],
    ]);
    expect(m.top[1]).toMatchObject({ title: "O corte do ano", campaign: "Campeonato - Lumo", clipId: "c1" });
    // A window leaves out what was posted before it.
    expect(metrics(data, posted, 7).top).toHaveLength(3);
  });

  it("works on ClipForge's posts alone", () => {
    const m = metrics(null, posted, 30, new Date("2026-12-22T12:00:00Z"));
    expect(m.total).toBe(1200);
    expect(m.previous).toBeNull();
    expect(m.byChannel.map((c) => c.platform)).toEqual(["youtube", "tiktok"]);
    expect(m.sources).toEqual({ viewx: null, clipforge: 2 });
  });
});
