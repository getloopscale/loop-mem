import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'src/{core,local,loopzero,agent-tools,embedders,llms}/**/__tests__/**/*.test.ts',
      'src/__tests__/**/*.test.ts',
      'tests/unit/**/*.test.ts',
    ],
    passWithNoTests: true,
    typecheck: {
      enabled: true,
      include: ['src/{core,loopzero}/**/__tests__/**/*.test-d.ts'],
      tsconfig: './tsconfig.contract.json',
    },
    coverage: {
      enabled: false,
    },
  },
});
