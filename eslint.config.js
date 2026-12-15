// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'src/data/engine.js'],
  },
  // pocket-graph (docs/architecture/graph-db-v3.md §7d): the generic core imports only its own files, never the
  // app ('@/…'), React Native, Expo or Node, and never touches the network. scripts/pocket-graph-contracts-selftest.ts
  // checks the same, plus that relative imports stay inside src/lib/pocket-graph.
  {
    files: ['src/lib/pocket-graph/**/*.{ts,tsx,js}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@/*', '~/*'], message: 'pocket-graph may not import app code; put app-specific parts in src/lib/health-graph.' },
            { group: ['react', 'react-native', 'react-native/*', 'expo', 'expo-*', '@expo/*', 'node:*', 'fs', 'path', 'http', 'https', 'net'], message: 'pocket-graph core is plain TypeScript with no platform imports.' },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'pocket-graph makes no network calls.' },
        { name: 'XMLHttpRequest', message: 'pocket-graph makes no network calls.' },
        { name: 'WebSocket', message: 'pocket-graph makes no network calls.' },
      ],
    },
  },
]);
