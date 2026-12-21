/**
 * The Viewx scraper: reading Viewx's answers, the oRPC client, the scrape
 * pass, the forecast, and the MCP tools on top.
 *
 * The campaign and ranking samples keep the shape of real public answers from
 * api.viewx.com.br (December 2026), trimmed; account answers follow the field
 * names Viewx's web app reads.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

import {
  forecast,
  fillDays,
  forecastDaily,
  holt,
  paceFrom,
  pointOf,
  positionFor,
} from "@/lib/viewx/forecast";
import type { ViewxData, ViewxPoint } from "@/lib/viewx/types";
import { account, board, campaign, viewsByDay } from "@/viewx/normalize";
import {
  cookieFromPaste,
  cookieHeaderFrom,
  isReadProcedure,
  mergeCookies,
  refreshSession,
  rpc,
  sendSignInCode,
  signInWithCode,
  ViewxAuthError,
} from "@/viewx/client";
import { scrapeViewx } from "@/viewx/scrape";

const PRIZES = [3000, 2000, 1000, 900, 800, 600, 500, 450, 400, 350].map(
  (amount, i) => ({ amount, position: i + 1 }),
);

const rawCampaign = (over: Record<string, unknown> = {}) => ({
  id: "cmp_lumo",
  name: "Campeonato de Cortes - Lumo",
  slug: "campeonato-de-cortes-lumo",
  image: "https://cdn.example/lumo.jpg",
  type: "clips",
  status: "active",
  budget: { spent: 0, value: 0, remaining: 0 },
  payoutModel: {
    model: "LEADERBOARD",
    leaderboard: { prizes: PRIZES, frequency: "manual", gracePeriodHours: 36 },
  },
  startDate: "2026-12-08T03:00:00.000Z",
  endDate: "2027-01-10T02:59:00.000Z",
  timezone: "America/Sao_Paulo",
  targeting: { platforms: ["instagram", "youtube", "tiktok"] },
  requirements: {
    text: { hashtags: ["#lumo"] },
    mention: {
      handle: "eulumoo",
      platforms: ["instagram", "tiktok", "youtube"],
    },
    mentions: [
      { handle: "eulumoo", platform: "instagram" },
      { handle: "eulumoo", platform: "tiktok" },
    ],
  },
  participantCount: 177,
  activePosterCount: 96,
  activePeriod: {
    id: "lp_lumo",
    startDate: "2026-12-09T03:00:00.000Z",
    endDate: "2027-01-10T02:59:00.000Z",
    status: "active",
  },
  workspace: { id: "ws_1", name: "Lumo", slug: "lumo" },
  ...over,
});

const row = (
  position: number,
  username: string,
  totalViews: number,
  viewsGained: number,
  userId = `usr_${username}`,
) => ({
  userId,
  totalViews,
  submissionCount: 10,
  position,
  username,
  firstName: "X",
  lastName: "Y",
  profilePicture: null,
  viewsGained,
  positionChange: 0,
  badges: [],
  projectedPrize: 0,
  bonus: 0,
  totalPrize: 0,
});

describe("reading Viewx answers", () => {
  it("reads a leaderboard campaign with its prizes, rules and running period", () => {
    const c = campaign(rawCampaign(), new Set(["cmp_lumo"]))!;
    expect(c).toMatchObject({
      id: "cmp_lumo",
      slug: "campeonato-de-cortes-lumo",
      model: "LEADERBOARD",
      hashtags: ["#lumo"],
      mentions: ["eulumoo"],
      periodId: "lp_lumo",
      joined: true,
      participantCount: 177,
    });
    expect(c.prizes[0]).toEqual({ position: 1, amount: 3000 });
    expect(c.cpm).toBeNull();
  });

  it("reads a CPM campaign pay rate", () => {
    const c = campaign(
      rawCampaign({
        payoutModel: {
          model: "CPM",
          cpm: { payRate: 2.5, minViews: 1000, maxViewsPerPost: 500000 },
        },
      }),
    )!;
    expect(c.cpm).toEqual({
      payRate: 2.5,
      minViews: 1000,
      maxViewsPerPost: 500000,
    });
    expect(c.joined).toBe(false);
  });

  it("skips what is not a campaign instead of failing", () => {
    expect(campaign({ name: "no id" })).toBeNull();
    expect(campaign(null)).toBeNull();
  });

  it("finds the owner on the board by user id or username, else from getUserRank", () => {
    const answer = {
      rankings: [
        row(1, "mikerich", 108874, 78299),
        row(2, "Sxmezx", 99721, 19719),
      ],
    };
    expect(board("c", "p", answer, { userId: "usr_Sxmezx" }).me?.position).toBe(
      2,
    );
    expect(
      board("c", "p", answer, { username: "MIKERICH" }).me?.totalViews,
    ).toBe(108874);
    const below = board("c", "p", answer, {
      userId: "usr_me",
      username: "eu",
      rank: { position: 140, totalViews: 900, userId: "usr_me" },
    });
    expect(below.me).toMatchObject({
      position: 140,
      totalViews: 900,
      username: "eu",
    });
    expect(below.rows).toHaveLength(2);
  });

  it("reads daily views with each platform", () => {
    const days = viewsByDay([
      {
        date: "2026-12-20",
        views: 1500,
        posts: 4,
        tiktok: 1000,
        instagram: 500,
        youtube: 0,
      },
    ]);
    expect(days).toEqual([
      {
        date: "2026-12-20",
        views: 1500,
        posts: 4,
        byPlatform: { tiktok: 1000, instagram: 500 },
      },
    ]);
  });

  it("reads the account without ever needing payment details", () => {
    const a = account({
      user: { id: "usr_me", username: "eu", firstName: "Gui", lastName: "P" },
      balance: { paid: 300, incoming: 120 },
      withdrawalOverview: { available: 80, minimum: 100, open: null },
      earnings: {
        earnings: [
          {
            id: "e1",
            amount: 300,
            status: "paid",
            campaign: { name: "Lumo" },
            createdAt: "2026-11-30T10:00:00Z",
          },
        ],
      },
      withdrawals: {
        items: [
          {
            id: "w1",
            amount: 300,
            status: "paid",
            createdAt: "2026-12-01T10:00:00Z",
          },
        ],
      },
      viewsByDay: [{ date: "2026-12-20", views: 10, posts: 1 }],
      positions: [{ campaignId: "cmp_lumo", position: 7, amount: 500 }],
      submissions: [
        {
          campaignId: "cmp_lumo",
          answer: {
            page: [
              {
                id: "s1",
                platform: "tiktok",
                url: "https://tiktok.com/x",
                status: "approved",
                views: 900,
              },
            ],
          },
        },
      ],
      connected: [
        { platform: "tiktok", username: "eu.cortes", status: "approved" },
      ],
    })!;
    expect(a.user).toEqual({ id: "usr_me", username: "eu", name: "Gui P" });
    expect(a.balance).toEqual({
      available: 80,
      incoming: 120,
      paid: 300,
      minimumWithdrawal: 100,
    });
    expect(a.earnings[0]).toMatchObject({
      amount: 300,
      campaign: "Lumo",
      status: "paid",
    });
    expect(a.positions).toEqual([
      { campaignId: "cmp_lumo", position: 7, amount: 500 },
    ]);
    expect(a.submissions[0]).toMatchObject({
      campaignId: "cmp_lumo",
      views: 900,
      platform: "tiktok",
    });
    expect(a.connectedAccounts[0]).toMatchObject({
      platform: "tiktok",
      handle: "eu.cortes",
    });
  });
});

describe("Viewx client", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("calls oRPC as POST /rpc/<group>/<proc> with {json} and unwraps the answer", async () => {
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ json: { ok: 1 } }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetch);
    expect(await rpc("payments.getMyBalance", {}, "a=b")).toEqual({ ok: 1 });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.viewx.com.br/rpc/payments/getMyBalance");
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"json":{}}');
    expect((init.headers as Record<string, string>).cookie).toBe("a=b");
  });

  it("turns 401 into a sign-in error and refuses odd paths", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              json: { code: "UNAUTHORIZED", message: "Não autenticado" },
            }),
            { status: 401 },
          ),
      ),
    );
    await expect(rpc("users.getCurrentUser")).rejects.toBeInstanceOf(
      ViewxAuthError,
    );
    await expect(rpc("../admin")).rejects.toThrow("Not a Viewx procedure");
  });

  it("keeps only read procedures for the MCP", () => {
    expect(isReadProcedure("leaderboard.listPeriods")).toBe(true);
    expect(isReadProcedure("payments.getMyBalance")).toBe(true);
    expect(isReadProcedure("campaigns.leave")).toBe(false);
    expect(isReadProcedure("users.updateUserProfile")).toBe(false);
  });

  it("builds a Cookie header from Set-Cookie, and from a pasted token", () => {
    expect(
      cookieHeaderFrom([
        "__Secure-viral.session_token=abc.def; Path=/; HttpOnly; Secure",
        "viral.session_data=; Max-Age=0",
      ]),
    ).toBe("__Secure-viral.session_token=abc.def");
    expect(cookieFromPaste("Cookie: a=1; b=2")).toBe("a=1; b=2");
    expect(cookieFromPaste("abc.def")).toBe(
      "__Secure-viral.session_token=abc.def",
    );
  });

  it("signs in with an e-mailed code, as the Viewx site does (no passwords)", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"success":true}', { status: 200 }))
      .mockResolvedValueOnce(
        new Response('{"token":"t"}', {
          status: 200,
          headers: [
            [
              "set-cookie",
              "__Secure-viral.session_token=tok.sig; Path=/; HttpOnly; Secure",
            ],
          ],
        }),
      );
    vi.stubGlobal("fetch", fetch);
    await sendSignInCode("me@example.com");
    expect(await signInWithCode("me@example.com", "123456")).toBe(
      "__Secure-viral.session_token=tok.sig",
    );
    const [u1, i1] = fetch.mock.calls[0] as [string, RequestInit];
    const [u2, i2] = fetch.mock.calls[1] as [string, RequestInit];
    expect(u1).toBe(
      "https://api.viewx.com.br/api/auth/email-otp/send-verification-otp",
    );
    expect(JSON.parse(i1.body as string)).toEqual({
      email: "me@example.com",
      type: "sign-in",
    });
    expect(u2).toBe("https://api.viewx.com.br/api/auth/sign-in/email-otp");
    expect(JSON.parse(i2.body as string)).toEqual({
      email: "me@example.com",
      otp: "123456",
    });
  });

  it("says so when Viewx refuses the code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response('{"code":"INVALID_OTP","message":"Invalid OTP"}', {
            status: 400,
          }),
      ),
    );
    await expect(signInWithCode("me@example.com", "000000")).rejects.toThrow(
      "Invalid OTP",
    );
  });

  it("refreshes the session and keeps renewed cookies", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response('{"session":{"id":"s"},"user":{}}', {
            status: 200,
            headers: [["set-cookie", "viral.session_data=new; Path=/"]],
          }),
      ),
    );
    expect(
      await refreshSession(
        "__Secure-viral.session_token=t; viral.session_data=old",
      ),
    ).toBe("__Secure-viral.session_token=t; viral.session_data=new");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("null", { status: 200 })),
    );
    expect(await refreshSession("__Secure-viral.session_token=t")).toBeNull();
    expect(mergeCookies("a=1; b=2", "b=3")).toBe("a=1; b=3");
  });
});

describe("a scrape pass", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads public campaigns and boards without a session, and the account with one", async () => {
    const answers: Record<string, unknown> = {
      "campaigns/list": [rawCampaign()],
      "campaigns/listJoined": [rawCampaign()],
      "users/getCurrentUser": { id: "usr_me", username: "eu" },
      "leaderboard/getPeriodRankingsOptimized": {
        rankings: [row(1, "a", 5000, 800), row(2, "eu", 3000, 400, "usr_me")],
      },
      "leaderboard/getUserRank": { position: 2, totalViews: 3000 },
      "payments/getMyBalance": { paid: 0, incoming: 0 },
      "withdrawals/getMyWithdrawalOverview": { available: 0, minimum: 100 },
      "payments/listMyEarnings": { earnings: [] },
      "withdrawals/listMyWithdrawals": { items: [] },
      "submissions/getUserViewsByDay": [
        { date: "2026-12-20", views: 400, posts: 2 },
      ],
      "leaderboard/getMyPositions": [
        { campaignId: "cmp_lumo", position: 2, amount: 2000 },
      ],
      "connectedAccounts/listMy": [],
      "submissions/listMy": { page: [] },
    };
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      const path = url.replace("https://api.viewx.com.br/rpc/", "");
      const signed = Boolean((init.headers as Record<string, string>).cookie);
      if (path === "users/getCurrentUser" && !signed)
        return new Response('{"json":{"code":"UNAUTHORIZED"}}', {
          status: 401,
        });
      if (path in answers)
        return new Response(JSON.stringify({ json: answers[path] }), {
          status: 200,
        });
      return new Response('{"json":{"code":"NOT_FOUND","message":"nope"}}', {
        status: 404,
      });
    });
    vi.stubGlobal("fetch", fetch);

    const pub = await scrapeViewx(null, new Date("2026-12-21T12:00:00Z"));
    expect(pub.scope).toBe("public");
    expect(pub.data.campaigns).toHaveLength(1);
    expect(pub.data.boards.cmp_lumo?.rows).toHaveLength(2);
    expect(pub.data.account).toBeNull();
    expect(fetch.mock.calls.some(([u]) => String(u).includes("payments"))).toBe(
      false,
    );

    const mine = await scrapeViewx("s=1", new Date("2026-12-21T12:00:00Z"));
    expect(mine.scope).toBe("account");
    expect(mine.data.campaigns[0]?.joined).toBe(true);
    expect(mine.data.boards.cmp_lumo?.me?.position).toBe(2);
    expect(mine.data.account?.positions[0]?.amount).toBe(2000);
    // Payment details are never asked for.
    expect(
      fetch.mock.calls.some(([u]) => /PaymentProfile/i.test(String(u))),
    ).toBe(false);
    // An extra that 404s is recorded, not fatal.
    expect(Object.keys(mine.errors).length).toBeGreaterThan(0);
  });

  it("reports a refused session instead of failing the pass", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).endsWith("users/getCurrentUser")
          ? new Response('{"json":{"code":"UNAUTHORIZED"}}', { status: 401 })
          : new Response(JSON.stringify({ json: [] }), { status: 200 }),
      ),
    );
    const r = await scrapeViewx("expired=1");
    expect(r.authExpired).toBe(true);
    expect(r.scope).toBe("public");
  });
});

describe("forecast maths", () => {
  it("fills missing days with zero", () => {
    const d = fillDays([
      { date: "2026-12-01", views: 5, posts: 1, byPlatform: {} },
      { date: "2026-12-03", views: 7, posts: 1, byPlatform: {} },
    ]);
    expect(d.map((x) => x.views)).toEqual([5, 0, 7]);
  });

  it("follows a steady trend and keeps the band ordered and widening", () => {
    const series = Array.from({ length: 30 }, (_, i) => 1000 + i * 50);
    const { trend } = holt(series);
    expect(trend).toBeGreaterThan(30);
    const f = forecastDaily(series, 10);
    expect(f[0]!.base).toBeGreaterThan(2400);
    for (const d of f) expect(d.low).toBeLessThanOrEqual(d.base);
    for (const d of f) expect(d.high).toBeGreaterThanOrEqual(d.base);
    expect(f[9]!.high - f[9]!.low).toBeGreaterThanOrEqual(
      f[0]!.high - f[0]!.low,
    );
  });

  it("never forecasts negative views", () => {
    const f = forecastDaily([1000, 800, 600, 400, 200, 0], 20);
    for (const d of f) expect(d.low).toBeGreaterThanOrEqual(0);
  });

  it("measures a pace from readings and ranks a final total", () => {
    const t = Date.parse("2026-12-10T00:00:00Z");
    expect(
      paceFrom([
        { at: t, views: 1000 },
        { at: t + 2 * 86_400_000, views: 3000 },
      ]),
    ).toBe(1000);
    expect(paceFrom([{ at: t, views: 1000 }])).toBeNull();
    expect(positionFor(500, [900, 600, 100])).toBe(3);
  });
});

describe("the Ranking forecast", () => {
  const takenAt = "2026-12-21T12:00:00.000Z";
  const days = Array.from({ length: 21 }, (_, i) => ({
    date: new Date(Date.parse("2026-12-01T12:00:00Z") + i * 86_400_000)
      .toISOString()
      .slice(0, 10),
    views: 2000 + i * 100,
    posts: 3,
    byPlatform: {},
  }));
  const lumo = campaign(
    rawCampaign({
      endDate: "2026-12-31T02:59:00.000Z",
      activePeriod: { id: "lp_lumo", endDate: "2026-12-31T02:59:00.000Z" },
    }),
    new Set(["cmp_lumo"]),
  )!;
  const data: ViewxData = {
    takenAt,
    campaigns: [lumo],
    boards: {
      cmp_lumo: {
        campaignId: "cmp_lumo",
        periodId: "lp_lumo",
        rows: [
          {
            position: 1,
            userId: "a",
            username: "a",
            totalViews: 100_000,
            viewsGained: 1000,
            posts: 50,
            positionChange: 0,
            projectedPrize: null,
          },
          {
            position: 2,
            userId: "b",
            username: "b",
            totalViews: 60_000,
            viewsGained: 3000,
            posts: 40,
            positionChange: 0,
            projectedPrize: null,
          },
          {
            position: 3,
            userId: "me",
            username: "eu",
            totalViews: 50_000,
            viewsGained: 2000,
            posts: 30,
            positionChange: 0,
            projectedPrize: null,
          },
          {
            position: 4,
            userId: "c",
            username: "c",
            totalViews: 40_000,
            viewsGained: 500,
            posts: 20,
            positionChange: 0,
            projectedPrize: null,
          },
        ],
        me: {
          position: 3,
          userId: "me",
          username: "eu",
          totalViews: 50_000,
          viewsGained: 2000,
          posts: 30,
          positionChange: 0,
          projectedPrize: null,
        },
      },
    },
    account: {
      user: { id: "me", username: "eu", name: null },
      balance: { available: 0, incoming: 0, paid: 0, minimumWithdrawal: 100 },
      earnings: [
        {
          id: "e",
          amount: 450,
          status: "paid",
          campaign: "Old",
          createdAt: "2026-12-05T10:00:00.000Z",
          paidAt: null,
        },
      ],
      withdrawals: [],
      viewsByDay: days,
      positions: [{ campaignId: "cmp_lumo", position: 3, amount: 1000 }],
      submissions: [],
      connectedAccounts: [],
    },
    extra: {},
  };

  it("projects views, the final position and the prize per scenario", () => {
    const f = forecast(data, [], { horizonDays: 30, monthlyCost: 60 });
    expect(f.views.filter((d) => d.views === null)).toHaveLength(30);
    expect(f.viewsTotal.low).toBeLessThanOrEqual(f.viewsTotal.base);
    expect(f.viewsTotal.base).toBeLessThanOrEqual(f.viewsTotal.high);

    const o = f.campaigns[0]!;
    expect(o).toMatchObject({
      campaignId: "cmp_lumo",
      position: 3,
      prizeNow: 1000,
      endsInWindow: true,
      paceSource: "viewsGained",
      pace: 2000,
    });
    // ~9.6 days left: b reaches ~89k, the owner ~69k at base pace.
    expect(o.projected.base.position).toBe(3);
    expect(o.projected.base.prize).toBe(1000);
    expect(o.projected.high.views).toBeGreaterThanOrEqual(
      o.projected.base.views,
    );
    expect(o.nextGoal).toMatchObject({ position: 2, prize: 2000 });
    expect(o.nextGoal!.views).toBeGreaterThan(0);

    expect(f.revenue.base).toBe(o.projected.base.prize);
    expect(f.cost).toBe(60);
    expect(f.profit.base).toBe(f.revenue.base - 60);
    // The statement starts the earnings line, then the prize lands on the campaign's last day.
    expect(f.earnings.find((p) => p.date === "2026-12-21")?.earned).toBe(450);
    expect(f.earnings[f.earnings.length - 1]!.base).toBe(
      450 + o.projected.base.prize,
    );
  });

  it("prefers the pace measured across snapshots", () => {
    const before: ViewxPoint = {
      ...pointOf({ ...data, takenAt: "2026-12-19T12:00:00.000Z" }),
      mine: { cmp_lumo: 40_000 },
    };
    const o = forecast(data, [before], { horizonDays: 30 }).campaigns[0]!;
    expect(o.paceSource).toBe("history");
    expect(o.pace).toBe(5000);
  });

  it("counts nothing for a campaign that ends after the window", () => {
    const f = forecast(data, [], { horizonDays: 3 });
    expect(f.campaigns[0]!.endsInWindow).toBe(false);
    expect(f.revenue.base).toBe(0);
    expect(f.notes.some((n) => n.includes("Widen the window"))).toBe(true);
  });

  it("works on public data alone", () => {
    const f = forecast({ ...data, account: null, boards: {} }, [], {
      horizonDays: 7,
    });
    expect(f.campaigns).toHaveLength(1);
    expect(f.notes.some((n) => n.includes("No Viewx session"))).toBe(true);
  });
});

describe("Viewx MCP tools", () => {
  it("lists the Viewx tools and refuses writes and payment details", async () => {
    const { TOOLS, handleRpc } = await import("@/services/mcp");
    const names = TOOLS.map((t) => t.name);
    for (const n of [
      "viewx_sync",
      "viewx_overview",
      "viewx_campaigns",
      "viewx_campaign_ranking",
      "viewx_my_posts",
      "viewx_forecast",
      "viewx_query",
    ]) {
      expect(names).toContain(n);
    }
    const call = async (procedure: string) =>
      (await handleRpc({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "viewx_query", arguments: { procedure } },
      })) as {
        result: { isError?: boolean; content: Array<{ text: string }> };
      };
    expect((await call("campaigns.leave")).result).toMatchObject({
      isError: true,
    });
    expect(
      (await call("users.getMyPaymentProfile")).result.content[0]!.text,
    ).toContain("Payment details");
  });
});
