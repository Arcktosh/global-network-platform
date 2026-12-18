import type { NextConfig } from 'next';
const config: NextConfig = {
  output: 'export',
  trailingSlash: true,
  devIndicators: false,
  experimental: { cpus: 2 },
  webpack(config) {
    // The shared TypeScript modules use the emitted ESM extension for Node tests.
    config.resolve.extensionAlias = { ...config.resolve.extensionAlias, '.js': ['.ts', '.tsx', '.js'] };
    return config;
  },
};
export default config;
