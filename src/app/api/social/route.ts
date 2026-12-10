/**
 * Social posting overview: each platform's developer-app settings (never the
 * secret), what the platform still asks of the owner, and the connected
 * accounts. See src/social/service.ts.
 */
import { json, route } from '@/lib/api';
import { CONNECTORS, PLATFORM_NOTES, configView, listAccounts, SOCIAL_PLATFORMS } from '@/social/service';

export const runtime = 'nodejs';

export const GET = route(async ({ user }) => {
  const platforms = await Promise.all(
    SOCIAL_PLATFORMS.map(async (id) => ({
      id,
      label: CONNECTORS[id].label,
      scopes: CONNECTORS[id].scopes,
      notes: PLATFORM_NOTES[id],
      config: await configView(id),
    })),
  );
  return json({ platforms, accounts: await listAccounts(user.id) });
});
