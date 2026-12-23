import { defineConfig } from 'vitest/config';

/** Shared Vitest settings. Path aliases come from tsconfig.base.json via Vite's native tsconfig resolution. */
export function preset(options: { environment?: 'node' | 'jsdom'; timeoutMs?: number; serial?: boolean } = {}) {
  return defineConfig({
    resolve: { tsconfigPaths: true },
    test: {
      environment: options.environment ?? 'node',
      ...(options.environment === 'jsdom' ? { setupFiles: [new URL('./vitest.jsdom-setup.ts', import.meta.url).pathname] } : {}),
      include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx', 'src/**/*.test.ts'],
      testTimeout: options.timeoutMs ?? 30_000,
      hookTimeout: options.timeoutMs ?? 60_000,
      fileParallelism: options.serial !== true,
    },
  });
}
