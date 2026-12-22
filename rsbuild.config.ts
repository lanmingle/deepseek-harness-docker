import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginTailwindcss } from '@rsbuild/plugin-tailwindcss';
import path from 'node:path';

export default defineConfig({
  environments: {
    server: {
      source: {
        entry: {
          server: './src/server/index.ts',
        },
      },
      output: {
        target: 'node',
        distPath: { root: 'dist/server' },
        externals: ['hono', '@hono/node-server', 'http-proxy', 'node-pty', 'ws', 'semver', 'yaml'],
      },
    },
    web: {
      plugins: [pluginReact(), pluginTailwindcss()],
      source: {
        entry: {
          index: './src/web/main.tsx',
        },
      },
      output: {
        target: 'web',
        distPath: { root: 'dist/public' },
        assetPrefix: '/__admin/assets/',
      },
      resolve: {
        alias: {
          '@': path.resolve(process.cwd(), 'src/web'),
        },
      },
      html: {
        template: './src/web/index.html',
        title: 'DSH 管理后台',
      },
    },
  },
});
