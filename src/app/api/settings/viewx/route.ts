/**
 * Settings > Viewx: connect the owner's Viewx account, how often to sync,
 * or disconnect. The session and any kept login are sealed on the server and
 * never answered back.
 *
 * POST  { email }                   — Viewx e-mails a one-time sign-in code
 * PUT   { email, code } or { cookie } — connect
 * PATCH { intervalHours }             — sync every 1-24 h
 * DELETE                              — forget the session
 */
import { z } from "zod";
import { errors } from "@/lib/errors";
import { json, route } from "@/lib/api";
import {
  connectViewx,
  disconnectViewx,
  requestViewxCode,
  setViewxInterval,
  viewxStatus,
} from "@/viewx/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Connect = z.object({
  email: z.string().email().optional(),
  code: z.string().trim().min(4).max(12).optional(),
  cookie: z.string().min(10).optional(),
});

export const GET = route(async () => json(await viewxStatus()));

export const POST = route(async ({ req }) => {
  const body = z
    .object({ email: z.string().trim().email() })
    .safeParse(await req.json().catch(() => ({})));
  if (!body.success)
    throw errors.validation("Give the e-mail of your Viewx account.");
  return json(await requestViewxCode(body.data.email));
});

export const PUT = route(async ({ req }) => {
  const body = Connect.safeParse(await req.json().catch(() => ({})));
  if (!body.success)
    throw errors.validation(
      "Give your Viewx e-mail and the code it sent, or paste the session cookie.",
    );
  return json(await connectViewx(body.data));
});

export const PATCH = route(async ({ req }) => {
  const body = z
    .object({ intervalHours: z.number().min(1).max(24) })
    .safeParse(await req.json().catch(() => ({})));
  if (!body.success) throw errors.validation("The interval is 1 to 24 hours.");
  return json(await setViewxInterval(body.data.intervalHours));
});

export const DELETE = route(async () => json(await disconnectViewx()));
