/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Next 15: renamed from experimental.serverComponentsExternalPackages.
  serverExternalPackages: ["pg", "loopscale-sdk", "openai"],
  // Transpile loopmem + @getloopscale/ui from source on the fly.
  transpilePackages: ["loopmem", "@getloopscale/ui"],
  // loopmem ships TS source with NodeNext-style `.js` imports.
  // Webpack must resolve those to `.ts` files when consumed via file: link.
  webpack(config) {
    config.resolve = config.resolve ?? {};
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      ".js": [".ts", ".tsx", ".js"],
    };
    // `natural` (used by docs/distillation-evaluation/metrics.ts) pulls in
    // `sylvester` which optionally imports `lapack` (native FFI). The lapack
    // binding is not needed for our BLEU/NGrams paths; mark as fallback so
    // Webpack treats it as `module not found OK`.
    config.resolve.fallback = {
      ...(config.resolve.fallback ?? {}),
      lapack: false,
    };
    return config;
  },
};

export default nextConfig;
