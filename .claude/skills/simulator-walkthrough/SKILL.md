---
name: simulator-walkthrough
description: How to run and drive the Super Health iPhone app in the iOS Simulator to test journeys, take screenshots and verify fixes, including which simulator to use, how to get a build, deep links, big text and language switching. Use whenever an agent needs to see the real app.
---

# Simulator walkthrough

## Get the app running

1. **Open the panel first** with the iOS Simulator tool (`attach`), before building, so the user can watch. Use **iPhone 17 Pro Max (iOS 26)**. An older iOS 18.6 simulator ignored taps; if taps don't register, switch simulators before calling it an app bug.
2. **Get a build**, using the first option that works:
   - **Local**: `npx expo run:ios`. This needs Xcode 27 or later, on macOS Tahoe 26.6 or later. Check with `xcodebuild -version`.
   - **A recent cloud simulator build**: `npx eas-cli@latest build:list --platform ios --profile simulator --limit 3`, then download the `.app` and `launch` it. This doesn't use a new build.
   - **A new cloud simulator build**: `npx eas-cli@latest build --platform ios --profile simulator`. **Ask the user first.** It uses the Expo build limit.
   - **The web preview** (`npx expo start --web`) is a last resort for checking words and layout. Say so when you use it: native features, sign-in and deep links differ on the web.
3. **Launch** the `.app` with the simulator tool (`launch`). Take a screenshot before your first tap.

## Drive it

- Tap and swipe using the latest screenshot's coordinates. Take a screenshot after each meaningful step.
- First run shows onboarding. Go through it once, and note what it feels like, since that's part of the journey.
- **Deep links**: `open_url` with `superhealth://auth?...` (sign-in) or other routes.
- **Big text**: Settings → Accessibility → Display & Text Size → Larger Text.
- **Dark mode**: the simulator tool's `set_appearance`.
- **Language**: switch inside the app (More → language), or set the device language.

## Report

- The simulator name and iOS version, plus the build id or "local".
- For each step: the screenshot, what you did, what you expected and what happened.
- Anything you couldn't test, and why.

## Don't

- Don't sign in with real accounts or send real email without the user's OK.
- Don't start EAS builds without the user's OK.
