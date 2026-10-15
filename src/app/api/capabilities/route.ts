import { json, route } from '@/lib/api';
import { getCapabilities } from '@/ai/registry';
import { publicLimits } from '@/lib/limits';

export const runtime = 'nodejs';

export const GET = route(async () => {
  const capabilities = await getCapabilities();
  return json({ capabilities, limits: publicLimits() });
});
