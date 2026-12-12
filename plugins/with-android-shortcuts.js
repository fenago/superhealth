/**
 * Android app shortcuts: long-press the Super Health icon to jump straight to a screen.
 * Each shortcut opens a superhealth:// link that Expo Router routes to the screen.
 * Writes res/xml/shortcuts.xml, its labels, and points the main activity at it.
 */
const { withAndroidManifest, withDangerousMod, withStringsXml, AndroidConfig } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const SHORTCUTS = [
  { id: 'ask', label: 'Ask a question', long: 'Ask your health helper', url: 'superhealth://tools/chat?talk=1' },
  { id: 'translate', label: 'Talk with doctor', long: 'Talk with my doctor', url: 'superhealth://tools/translate' },
  { id: 'emergency', label: 'Emergency card', long: 'Show my emergency card', url: 'superhealth://tools/emergency' },
  { id: 'pillscan', label: 'Scan pill bottle', long: 'Scan a pill bottle', url: 'superhealth://tools/pill-scan' },
];

const xml = (pkg) => `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
${SHORTCUTS.map(
  (s) => `  <shortcut android:shortcutId="${s.id}" android:enabled="true" android:icon="@mipmap/ic_launcher" android:shortcutShortLabel="@string/shortcut_${s.id}_short" android:shortcutLongLabel="@string/shortcut_${s.id}_long">
    <intent android:action="android.intent.action.VIEW" android:targetPackage="${pkg}" android:targetClass="${pkg}.MainActivity" android:data="${s.url}" />
  </shortcut>`,
).join('\n')}
</shortcuts>
`;

module.exports = function withAndroidShortcuts(config) {
  config = withStringsXml(config, (c) => {
    for (const s of SHORTCUTS) {
      c.modResults = AndroidConfig.Strings.setStringItem(
        [
          { $: { name: `shortcut_${s.id}_short`, translatable: 'false' }, _: s.label },
          { $: { name: `shortcut_${s.id}_long`, translatable: 'false' }, _: s.long },
        ],
        c.modResults,
      );
    }
    return c;
  });
  config = withDangerousMod(config, [
    'android',
    async (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, 'app/src/main/res/xml');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'shortcuts.xml'), xml(c.android.package));
      return c;
    },
  ]);
  config = withAndroidManifest(config, (c) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(c.modResults);
    activity['meta-data'] = (activity['meta-data'] ?? []).filter((m) => m.$['android:name'] !== 'android.app.shortcuts');
    activity['meta-data'].push({ $: { 'android:name': 'android.app.shortcuts', 'android:resource': '@xml/shortcuts' } });
    return c;
  });
  return config;
};
