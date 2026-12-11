# Super Health

The Health Super List as a native iPhone and Android app, built with Expo (SDK 58) and Expo Router.

Everything the user enters stays on the phone. There is no account and no server.

## Run it

You need Node 20+.

```bash
npm install
npx expo start
```

Then:

- **iPhone Simulator (Mac with Xcode):** press `i`.
- **Your own phone:** install **Expo Go** from the App Store or Google Play and scan the QR code. Use `npx expo start --tunnel` if the phone is not on the same Wi-Fi.
- **Android Emulator:** press `a`.

## Where things are

| Path | What it is |
| --- | --- |
| `src/app/` | Screens (Expo Router). Tabs: Home, My list (`build.tsx`), Guide, Full list, More. |
| `src/components/` | UI pieces and the renderer that turns guide content into native views. |
| `src/constants/theme.ts` | Brand colors (from behmn.com) and the light theme. |
| `src/data/` | **Generated** from the artifact. Do not edit by hand. |
| `content-source/health-super-list.html` | The Health Super List artifact this app is built from. |
| `scripts/import-artifact.mjs` | Regenerates `src/data/` from the artifact. |

## Updating the content

The app's content and list-building rules come straight from the Health Super List artifact, so both stay in step:

1. Save the latest artifact over `content-source/health-super-list.html`.
2. Run `npm run import-artifact`.
3. Check with `npx tsc --noEmit` and `npx expo lint`.

## Builds (EAS)

The Expo project ID is in `app.json`. Build profiles are in `eas.json`:

- `simulator`: an iOS Simulator / Android APK build for testing
- `preview`: internal distribution
- `production`: App Store / TestFlight and Google Play

```bash
npx eas-cli@latest build --profile simulator --platform ios
```

The app ID is `com.drlee.superhealth` on both platforms.

## Phase 2 (planned)

Phone sensors and on-device AI (Gemma 4 E2B/E4B via LiteRT-LM): lab-report, pill-bottle and food-label scanning, voice input, Apple Health / Health Connect, Bluetooth cuffs and glucose meters, motion, location, and Face ID. These need a development build instead of Expo Go.
