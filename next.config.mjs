/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // These packages rely on Node built-ins and must stay external (server-only).
    serverComponentsExternalPackages: ['pdfkit', 'unpdf', 'mammoth'],
  },
  eslint: {
    dirs: ['src', 'tests'],
  },
};

export default nextConfig;
