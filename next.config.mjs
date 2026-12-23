/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ['@prisma/client', 'bcryptjs', 'sharp'],
  experimental: {
    // Route handlers stream video/large uploads; keep them on Node runtime.
  },
  eslint: { ignoreDuringBuilds: true },
  logging: { fetches: { fullUrl: false } },

  /**
   * Keep the Node-only startup code out of the non-Node bundles.
   *
   * instrumentation.ts is compiled once per runtime. Its body is guarded by
   * NEXT_RUNTIME so it only ever *runs* under Node, but webpack still follows
   * the imports when it builds the edge and client bundles — and the worker it
   * pulls in reaches node:child_process, which those bundles cannot resolve.
   * `next dev` turns that into a ModuleBuildError and serves 500 for every
   * page, including /login. (The production build happens to tree-shake it,
   * so this only ever broke the command the setup script tells people to run.)
   *
   * Dropping them from those bundles is safe precisely because the runtime
   * guard means nothing outside Node can reach them. Both are server-only:
   * they are imported by instrumentation and by route handlers, and no route
   * opts into the edge runtime.
   */
  webpack: (config, { nextRuntime, webpack }) => {
    if (nextRuntime !== 'nodejs') {
      // IgnorePlugin rather than resolve.alias: the `@/` prefix is served by a
      // tsconfig-paths resolver plugin, so an alias entry for it never gets a
      // chance to match. This matches on the request itself.
      config.plugins.push(
        new webpack.IgnorePlugin({
          resourceRegExp: /^@\/(workers\/runner|services\/onboarding|services\/learning|services\/media|social\/service|social\/progress|social\/autopost|viewx\/service)$/,
        }),
      );
    }
    return config;
  },
};

export default nextConfig;
