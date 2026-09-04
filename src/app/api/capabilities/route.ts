import { json, route } from '@/lib/api';
import { getCapabilities } from '@/ai/registry';
import { planLimits } from '@/lib/auth';
import { env } from '@/lib/env';

export const runtime = 'nodejs';

export const GET = route(async ({ user }) => {
  const capabilities = await getCapabilities();
  return json({
    capabilities,
    limits: {
      ...planLimits(user.plan),
      maxUploadBytes: Math.min(planLimits(user.plan).maxUploadBytes, env.MAX_UPLOAD_BYTES),
      maxVideoDurationSec: Math.min(planLimits(user.plan).maxVideoDurationSec, env.MAX_VIDEO_DURATION_SEC),
    },
    plan: user.plan,
  });
});
