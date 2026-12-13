---
name: release-checklist
description: Step-by-step checklist for shipping a Super Health iOS build to TestFlight or the App Store with EAS, including pre-flight checks, the three-promise smoke test, build limits, approval gates and post-build verification. Use for every release.
---

# Release checklist

## Before asking to build

- [ ] On the right branch. All intended changes are committed and pushed. The user's own uncommitted edits are left alone.
- [ ] `npx tsc --noEmit` passes, and `npx expo lint` shows 0 errors.
- [ ] `npx expo-doctor` shows no new problems.
- [ ] The `qa-tester` smoke test passes for **Doctor**, **Medicine** and **Labs**, in the simulator.
- [ ] Anything touching health content has had `clinical-safety-reviewer` sign off.
- [ ] Privacy: no new data collection without updating `docs/privacy.html` and the App Store label.
- [ ] Release notes are written in plain words and grouped by the three promises.

## Choose how to build

- **Cloud** (`eas build`): check the Expo plan's monthly iOS build limit first. If it's used up, say so, and offer a local build or waiting.
- **Local** (`eas build --local`): needs Xcode 27 or later on macOS Tahoe 26.6 or later. It doesn't use the cloud limit. Afterwards, upload with `eas submit`.

## Ask the user (required)

Name the exact command and what's in the build. For example:

```bash
npx eas-cli@latest build --platform ios --profile production --non-interactive --auto-submit --no-wait
```

Approval covers that one run only.

## After starting

- [ ] Share the build link.
- [ ] If it fails, read the logs (`build_logs` or `eas build:view`), find the root cause, and tell the user plainly that nothing reached TestFlight.
- [ ] Only say "it's on TestFlight" once the submission has finished. Apple's processing takes 5–30 minutes more.
- [ ] Note the build number and its contents in `docs/` or the commit message.

## Never

- Commit or print anything from `.secrets/`.
- Start a build or submission without the user's OK.
