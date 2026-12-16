// Learn more: https://docs.expo.dev/guides/customizing-metro/
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// expo-sqlite's web build ships a .wasm file; let Metro bundle it.
config.resolver.assetExts.push('wasm');
// The on-phone graph model's weights (src/lib/health-graph/learn-asset.ts).
config.resolver.assetExts.push('pgw');

module.exports = config;
