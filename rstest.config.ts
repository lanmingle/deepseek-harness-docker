import { defineConfig } from '@rstest/core';
import { pluginReact } from '@rsbuild/plugin-react';

export default defineConfig({
  projects: [
    {
      name: 'server',
      include: ['tests/*.test.ts'],
      testEnvironment: 'node',
    },
    {
      name: 'web',
      plugins: [pluginReact()],
      include: ['tests/web/**/*.test.ts', 'tests/web/**/*.test.tsx'],
      testEnvironment: 'happy-dom',
    },
  ],
});
