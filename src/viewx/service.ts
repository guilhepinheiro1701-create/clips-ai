/**
 * Viewx sync: the owner's login (sealed), the scraper on a timer, snapshots
 * kept as history, and the report the Ranking screens and the MCP read. The
 * only writes are entering and leaving a campaign (`setViewxCampaign`).
 *
 * The session cookie is sealed with AES-256-GCM
 * (src/ai/keys.ts) in AppSetting and never returned to a browser, the phone,
 * the MCP or a log.
 */
import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { errors } from "@/lib/errors";
import { openKey, sealKey } from "@/ai/keys";
import { forecast, pointOf, type ViewxForecast } from "@/lib/viewx/forecast";
import type { ViewxData, ViewxPoint } from "@/lib/viewx/types";
import {
  advise,
  gains,
  goalProgress,
  myStats,
  simulate,
  type Advice,
  type Gains,
  type GoalProgress,
  type MyStats,
  type Simulation,
  type SimulationInput,
  type ViewxGoals,
} from "@/lib/viewx/insights";
import { bestSplit, clipper, clippers, moneyOf, type Clipper, type ClipperCompare, type MoneyFlow, type Split } from "@/lib/viewx/clippers";
import {
  ViewxAuthError,
  ViewxError,
  cookieFromPaste,
  refreshSession,
  rpc,
  sendSignInCode,
  signInWithCode,
} from "./client";
import { scrapeViewx } from "./scrape";

const COOKIE = "viewx:cookie";
const LOGIN = "viewx:login";
const STATE = "viewx:state";

const DEFAULT_INTERVAL_H = 3;
/** Full snapshots kept this long; older days keep one snapshot each. */
const KEEP_ALL_DAYS = 14;
const HISTORY_DAYS = 30;

export interface ViewxState {
  lastSyncAt: string | null;
  lastScope: "account" | "public" | null;
  lastError: string | null;
  authExpired: boolean;
  intervalHours: number;
  username: string | null;
}

const initialState: ViewxState = {
  lastSyncAt: null,
  lastScope: null,
  lastError: null,
  authExpired: false,
  intervalHours: DEFAULT_INTERVAL_H,
  username: null,
};

async function getSetting(key: string) {
  return (
    (await prisma.appSetting.findUnique({ where: { key } }))?.value ?? null
  );
}
async function putSetting(key: string, value: string) {
  await prisma.appSetting.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
}

export async function viewxState(): Promise<ViewxState> {
  const raw = await getSetting(STATE);
  try {
    return {
      ...initialState,
      ...(raw ? (JSON.parse(raw) as Partial<ViewxState>) : {}),
    };
  } catch {
    return initialState;
  }
}

async function saveState(change: Partial<ViewxState>) {
  const next = { ...(await viewxState()), ...change };
  await putSetting(STATE, JSON.stringify(next));
  return next;
}

/** What Settings and the phone may see: never the cookie. */
export async function viewxStatus() {
  const [cookie, login, state] = await Promise.all([
    getSetting(COOKIE),
    getSetting(LOGIN),
    viewxState(),
  ]);
  return {
    connected: Boolean(cookie),
    keepsLogin: Boolean(login),
    ...state,
    syncing: Boolean(sync.__viewxSync),
  };
}

async function sessionCookie(): Promise<string | null> {
  const sealed = await getSetting(COOKIE);
  return sealed ? openKey(sealed) : null;
}

/** Step one of signing in: Viewx e-mails a one-time code. */
export async function requestViewxCode(email: string) {
  await sendSignInCode(email.trim());
  return { sent: true };
}

/**
 * Connect the account: the e-mail and the code Viewx sent to it, or a cookie
 * pasted from a signed-in browser. Checks the session before saving it.
 * Viewx has no passwords, so nothing can sign in again by itself: each sync
 * refreshes the session instead, which keeps it alive while syncs run.
 */
export async function connectViewx(input: {
  email?: string;
  code?: string;
  cookie?: string;
}) {
  let cookie: string;
  if (input.cookie?.trim()) cookie = cookieFromPaste(input.cookie);
  else if (input.email && input.code)
    cookie = await signInWithCode(input.email.trim(), input.code.trim());
  else
    throw errors.validation(
      "Give your Viewx e-mail and the code it sent, or paste the session cookie.",
    );

  const user = await rpc<Record<string, unknown>>(
    "users.getCurrentUser",
    {},
    cookie,
  ).catch((err: Error) => {
    throw errors.validation(
      err instanceof ViewxError && err.status === 401
        ? "Viewx did not accept that session."
        : err.message,
    );
  });
  const u = (user?.user ?? user) as { username?: string } | null;

  await putSetting(COOKIE, sealKey(cookie));
  await prisma.appSetting.deleteMany({ where: { key: LOGIN } });
  await saveState({
    authExpired: false,
    lastError: null,
    username: u?.username ?? null,
  });
  void syncViewx().catch(() => {});
  return viewxStatus();
}

/** Forget the session and the login. The snapshots stay. */
export async function disconnectViewx() {
  await prisma.appSetting.deleteMany({
    where: { key: { in: [COOKIE, LOGIN] } },
  });
  await saveState({ authExpired: false, username: null });
  return viewxStatus();
}

/**
 * Enter or leave a campaign, as the site's own buttons do. Entering also puts
 * the owner's approved accounts in it: without that Viewx counts no post. The
 * rules stay for the owner to read and accept on the site. These two are the
 * only things ClipForge ever changes on Viewx, and only when asked to.
 */
export async function setViewxCampaign(slug: string, action: "join" | "leave") {
  const cookie = await sessionCookie();
  if (!cookie) throw new ViewxAuthError();
  type Campaign = { id: string; name: string; hasJoined?: boolean; targeting?: { platforms?: string[] }; requirements?: { rules?: { links?: { url: string }[] } }; alternativeRules?: { rulesPdf?: { url?: string } } };
  const c = await rpc<Campaign | null>("campaigns.getBySlug", { slug }, cookie);
  if (!c) throw new ViewxError(`No Viewx campaign "${slug}".`, "NOT_FOUND", 404);
  if (action === "leave") {
    if (c.hasJoined) await rpc("campaigns.leave", { campaignId: c.id }, cookie);
    void syncViewx().catch(() => {});
    return { campaign: c.name, joined: false, accounts: [], rules: null };
  }
  if (!c.hasJoined)
    await rpc("campaigns.join", { campaignId: c.id }, cookie).catch((err) => {
      // Already in.
      if (!(err instanceof ViewxError && err.code === "CONFLICT")) throw err;
    });
  type Mine = { id: string; platform: string; username: string; status: string };
  type Sent = { connectedAccountId: string; status: string };
  const mine = await rpc<Mine[]>("connectedAccounts.listMy", {}, cookie);
  const sent = await rpc<Sent[]>("campaignAccounts.listMyAccountSubmissions", { campaignId: c.id }, cookie);
  const allowed = c.targeting?.platforms;
  const accounts: { platform: string; username: string; status: string }[] = [];
  for (const a of mine.filter((x) => x.status === "approved" && (!allowed?.length || allowed.includes(x.platform)))) {
    const before = sent.find((s) => s.connectedAccountId === a.id && s.status !== "deleted");
    const status = before?.status ?? (await rpc("campaignAccounts.submitAccountForCampaign", { campaignId: c.id, connectedAccountId: a.id }, cookie)
      .then(() => "sent")
      .catch((err: Error) => `failed: ${err.message}`));
    accounts.push({ platform: a.platform, username: a.username, status });
  }
  void syncViewx().catch(() => {});
  return { campaign: c.name, joined: true, accounts, rules: c.requirements?.rules?.links?.[0]?.url ?? c.alternativeRules?.rulesPdf?.url ?? null };
}

export async function setViewxInterval(hours: number) {
  const h = Math.min(24, Math.max(1, Math.round(hours)));
  await saveState({ intervalHours: h });
  return viewxStatus();
}

/**
 * Keep the session alive: Viewx renews a session that is used. Saves any
 * renewed cookie; null when Viewx no longer knows the session.
 */
async function keepAlive(cookie: string): Promise<string | null> {
  try {
    const fresh = await refreshSession(cookie);
    if (fresh && fresh !== cookie) await putSetting(COOKIE, sealKey(fresh));
    return fresh;
  } catch {
    return cookie; // Viewx unreachable: let the scrape say so.
  }
}

// Kept on the process: the ticker and the API routes are separate bundles.
const sync = globalThis as unknown as { __viewxSync?: Promise<SyncOutcome> | null };

export interface SyncOutcome {
  snapshotId: string;
  takenAt: string;
  scope: "account" | "public";
  campaigns: number;
  boards: number;
  errors: Record<string, string>;
  authExpired: boolean;
}

/** Run one scrape now (or join the one already running) and keep it. */
export function syncViewx(): Promise<SyncOutcome> {
  sync.__viewxSync ??= doSync().finally(() => {
    sync.__viewxSync = null;
  });
  return sync.__viewxSync;
}

async function doSync(): Promise<SyncOutcome> {
  let cookie = await sessionCookie();
  if (cookie) cookie = await keepAlive(cookie);
  const result = await scrapeViewx(cookie);
  if (cookie === null && (await getSetting(COOKIE))) result.authExpired = true;
  const saved = await prisma.viewxSnapshot.create({
    data: {
      takenAt: new Date(result.data.takenAt),
      scope: result.scope,
      data: result.data as unknown as Prisma.InputJsonValue,
      errors: Object.keys(result.errors).length ? result.errors : undefined,
      point: pointOf(result.data) as unknown as Prisma.InputJsonValue,
    },
    select: { id: true },
  });
  const failed = Object.keys(result.errors).length;
  await saveState({
    lastSyncAt: result.data.takenAt,
    lastScope: result.scope,
    authExpired: result.authExpired,
    lastError: result.authExpired
      ? "The Viewx session expired. Sign in again from Ranking or Settings."
      : failed && result.data.campaigns.length === 0
        ? Object.values(result.errors)[0]!
        : null,
    ...(result.data.account
      ? { username: result.data.account.user.username }
      : {}),
  });
  await prune().catch(() => {});
  return {
    snapshotId: saved.id,
    takenAt: result.data.takenAt,
    scope: result.scope,
    campaigns: result.data.campaigns.length,
    boards: Object.keys(result.data.boards).length,
    errors: result.errors,
    authExpired: result.authExpired,
  };
}

/** Keep two weeks whole; before that, the last snapshot of each day. */
async function prune() {
  const cutoff = new Date(Date.now() - KEEP_ALL_DAYS * 86_400_000);
  const old = await prisma.viewxSnapshot.findMany({
    where: { takenAt: { lt: cutoff } },
    select: { id: true, takenAt: true },
    orderBy: { takenAt: "desc" },
  });
  const seen = new Set<string>();
  const drop: string[] = [];
  for (const s of old) {
    const day = s.takenAt.toISOString().slice(0, 10);
    if (seen.has(day)) drop.push(s.id);
    else seen.add(day);
  }
  if (drop.length)
    await prisma.viewxSnapshot.deleteMany({ where: { id: { in: drop } } });
}

export async function latestSnapshot(): Promise<{
  id: string;
  takenAt: Date;
  scope: string;
  data: ViewxData;
  errors: Record<string, string> | null;
} | null> {
  const row = await prisma.viewxSnapshot.findFirst({
    orderBy: { takenAt: "desc" },
  });
  if (!row) return null;
  return {
    id: row.id,
    takenAt: row.takenAt,
    scope: row.scope,
    data: row.data as unknown as ViewxData,
    errors: (row.errors as Record<string, string> | null) ?? null,
  };
}

export async function history(
  days = HISTORY_DAYS,
  before?: Date,
): Promise<ViewxPoint[]> {
  const rows = await prisma.viewxSnapshot.findMany({
    where: {
      takenAt: {
        gte: new Date(Date.now() - days * 86_400_000),
        ...(before ? { lt: before } : {}),
      },
    },
    select: { point: true },
    orderBy: { takenAt: "asc" },
  });
  return rows
    .map((r) => r.point as unknown as ViewxPoint | null)
    .filter((p): p is ViewxPoint => Boolean(p));
}

export interface ViewxReport {
  status: Awaited<ReturnType<typeof viewxStatus>>;
  takenAt: string | null;
  data: ViewxData | null;
  forecast: ViewxForecast | null;
  /** Gains over `gainDays`, join/stay/leave advice, the owner's averages and goals (lib/viewx/insights.ts). */
  insights: {
    stats: MyStats;
    gains: Gains;
    advice: Advice[];
    goals: ViewxGoals;
    progress: GoalProgress[];
    /** Everyone on the boards over all campaigns, money by campaign and month, and the best use of the owner's views (lib/viewx/clippers.ts). */
    clippers: Clipper[];
    money: MoneyFlow;
    split: Split;
  } | null;
}

const GOALS = "viewx:goals";

export async function viewxGoals(): Promise<ViewxGoals> {
  const raw = await getSetting(GOALS);
  if (!raw) return {};
  try {
    return JSON.parse(raw) as ViewxGoals;
  } catch {
    return {};
  }
}

/** Replace the goals; a missing or zero target clears that goal. */
export async function setViewxGoals(goals: ViewxGoals): Promise<ViewxGoals> {
  const clean: ViewxGoals = {
    monthlyEarnings: goals.monthlyEarnings && goals.monthlyEarnings > 0 ? goals.monthlyEarnings : null,
    dailyViews: goals.dailyViews && goals.dailyViews > 0 ? Math.round(goals.dailyViews) : null,
    positions: Object.fromEntries(
      Object.entries(goals.positions ?? {}).filter(([, p]) => Number.isInteger(p) && p > 0).slice(0, 50),
    ),
  };
  await putSetting(GOALS, JSON.stringify(clean));
  return clean;
}

const FOLLOWED = "viewx:followed";

/** Clippers the owner follows, by username in lower case. */
export async function viewxFollowed(): Promise<string[]> {
  try {
    return JSON.parse((await getSetting(FOLLOWED)) ?? "[]") as string[];
  } catch {
    return [];
  }
}

export async function followClipper(username: string, follow: boolean): Promise<string[]> {
  const name = username.trim().replace(/^@/, "").toLowerCase();
  const others = (await viewxFollowed()).filter((n) => n !== name);
  const list = follow && name ? [...others, name].slice(-50) : others;
  await putSetting(FOLLOWED, JSON.stringify(list));
  return list;
}

/** One clipper against the owner, or null when nobody on the boards has that name. */
export async function viewxClipper(username: string, days = 7): Promise<ClipperCompare | null> {
  const latest = await latestSnapshot();
  if (!latest) return null;
  const past = await history(Math.max(HISTORY_DAYS, days + 1), latest.takenAt);
  return clipper(latest.data, past, gains(latest.data, past, days), username, await viewxFollowed());
}

/** The division of a day's views that pays the most (lib/viewx/clippers.ts). */
export async function viewxBestSplit(viewsPerDay?: number, campaignIds?: string[]): Promise<Split | null> {
  const latest = await latestSnapshot();
  if (!latest) return null;
  const s = myStats(latest.data);
  return bestSplit(latest.data, await history(HISTORY_DAYS, latest.takenAt), viewsPerDay ?? Math.max(s.viewsPerDay7, s.viewsPerDay30), campaignIds);
}

/** "If I bring N views a day": the latest snapshot, run forward (lib/viewx/insights.ts). */
export async function simulateViewx(input: SimulationInput): Promise<Simulation | null> {
  const latest = await latestSnapshot();
  if (!latest) return null;
  return simulate(latest.data, await history(HISTORY_DAYS, latest.takenAt), input);
}

/** The latest snapshot, its forecast for the window asked, and the sync status. */
/**
 * The newest snapshot's id alone: cheap, so a report can be served from
 * `reports` until a new reading lands instead of loading weeks of history.
 */
export async function latestViewxId(): Promise<string | null> {
  const row = await prisma.viewxSnapshot.findFirst({ orderBy: { takenAt: "desc" }, select: { id: true } });
  return row?.id ?? null;
}

type Body = Omit<ViewxReport, "status">;
/** Reports by snapshot, options and goals. A new snapshot or goal makes a new key; old ones age out. */
const reports = new Map<string, { at: number; body: Body }>();
const REPORT_TTL_MS = 10 * 60_000;

export async function viewxReport(
  options: { horizonDays?: number; monthlyCost?: number; gainDays?: number } = {},
): Promise<ViewxReport> {
  const [status, id, goals, followed] = await Promise.all([viewxStatus(), latestViewxId(), viewxGoals(), viewxFollowed()]);
  if (!id) return { status, takenAt: null, data: null, forecast: null, insights: null };
  // Gains may look further back than the forecast needs.
  const gainDays = Math.min(365, Math.max(1, Math.round(options.gainDays ?? 7)));
  const key = JSON.stringify([id, options.horizonDays ?? null, options.monthlyCost ?? null, gainDays, goals, followed]);
  const now = Date.now();
  const hit = reports.get(key);
  if (hit && now - hit.at < REPORT_TTL_MS) return { status, ...hit.body };

  const latest = await latestSnapshot();
  if (!latest) return { status, takenAt: null, data: null, forecast: null, insights: null };
  const past = await history(Math.max(HISTORY_DAYS, gainDays + 1), latest.takenAt);
  const outlook = forecast(latest.data, past, options);
  const gained = gains(latest.data, past, gainDays);
  const stats = myStats(latest.data);
  const body: Body = {
    takenAt: latest.takenAt.toISOString(),
    data: latest.data,
    forecast: outlook,
    insights: {
      stats,
      gains: gained,
      advice: advise(latest.data, past, outlook),
      goals,
      progress: goalProgress(goals, latest.data, past, outlook),
      clippers: clippers(latest.data, gained, followed),
      money: moneyOf(latest.data),
      split: bestSplit(latest.data, past, Math.max(stats.viewsPerDay7, stats.viewsPerDay30)),
    },
  };
  for (const [k, v] of reports) if (now - v.at >= REPORT_TTL_MS || reports.size > 30) reports.delete(k);
  reports.set(key, { at: now, body });
  return { status, ...body };
}

/** A read-only Viewx procedure with the owner's session, for the MCP. */
export async function queryViewx(path: string, input: unknown) {
  return rpc(path, input ?? {}, await sessionCookie());
}

let timer: NodeJS.Timeout | null = null;

/** Sync on the owner's interval (default every 3 h), checked every 10 minutes. */
export function startViewxTicker(checkEveryMs = 10 * 60_000): void {
  if (timer) return;
  const tick = async () => {
    try {
      const state = await viewxState();
      // Nothing to follow until the owner connects Viewx or syncs once.
      if (!state.lastSyncAt && !(await getSetting(COOKIE))) return;
      const due =
        !state.lastSyncAt ||
        Date.now() - Date.parse(state.lastSyncAt) >=
          state.intervalHours * 3_600_000;
      if (due && !sync.__viewxSync) await syncViewx();
    } catch (err) {
      console.warn("[viewx] sync failed:", (err as Error).message);
    }
  };
  setTimeout(() => void tick(), 60_000).unref?.();
  timer = setInterval(() => void tick(), checkEveryMs);
  timer.unref?.();
}
