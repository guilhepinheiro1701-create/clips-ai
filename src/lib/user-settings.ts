/**
 * Per-user switches the pipeline and the renderer read on the server.
 */
import { prisma } from '@/lib/db';

/** Whether this user's clips may zoom by themselves (Settings, on by default). */
export async function autoZoomEnabled(userId: string): Promise<boolean> {
  const row = await prisma.userSettings.findUnique({ where: { userId }, select: { autoZoom: true } });
  return row?.autoZoom ?? true;
}
