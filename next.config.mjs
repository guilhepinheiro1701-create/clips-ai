/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ['@prisma/client', 'bcryptjs'],
  experimental: {
    // Route handlers stream video/large uploads; keep them on Node runtime.
  },
  eslint: { ignoreDuringBuilds: true },
  logging: { fetches: { fullUrl: false } },
};

export default nextConfig;
