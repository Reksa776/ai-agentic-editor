import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['fluent-ffmpeg', '@remotion/bundler', '@remotion/renderer', 'remotion', 'esbuild'],
  experimental: {
    // Media uploads (footage, voice-over-friendly source files) go through middleware before reaching
    // the route handler; the default 10MB cap truncated larger files mid-upload.
    middlewareClientMaxBodySize: '100mb',
  },
};

export default nextConfig;
