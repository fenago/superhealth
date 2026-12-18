# Maestro tap tests

Automated tap tests for Super Health on the iOS Simulator and the Android emulator, using
[Maestro](https://docs.maestro.dev). Everything here uses **made-up data only**: the person in the
first-run flow and every file in `fixtures/` are synthetic.

## The flows

| Flow | What it checks |
| --- | --- |
| `01-first-run.yaml` | A brand-new install answers the 6 setup questions as a made-up person (no insurance, metformin 500 mg, high blood sugar and blood pressure, ZIP 33101) and lands on Home with the three doors. **Erases the app's data** (`clearState`). |
| `02-bulk-import.yaml` | Home > **+** > Pick a file > picks 3 files at once in the system picker > the Importing list shows progress and finishes. |
| `03-open-long-document.yaml` | Opens the long document (60 sections) from the Importing list and scrolls to its end. |
| `04-search-passage.yaml` | Searches `marigoldine` (a made-up word that appears once, in section 42), opens the hit and lands on that passage. |
| `05-ask-cited.yaml` | Asks about the notes and waits for an answer with citation chips. Needs an AI on the device (Gemma 4 downloaded, or your own Google key). |
| `06-open-record.yaml` | My Care > Everything > Medicines shows metformin; Documents opens the A1C report. |

Run them in order: 02 to 06 use what 01 and 02 created.
`subflows/` holds shared steps (cold start, the dev-client launcher, the two system file pickers).

## One-time setup

1. Java 17 or later, then the Maestro CLI from its official source:
   ```bash
   curl -fsSL "https://get.maestro.mobile.dev" | bash      # or: brew install mobile-dev-inc/tap/maestro
   export JAVA_HOME=/opt/homebrew/opt/openjdk@17            # wherever your Java 17+ is
   export PATH="$JAVA_HOME/bin:$HOME/.maestro/bin:$PATH"
   export MAESTRO_CLI_NO_ANALYTICS=1                        # optional: turn off Maestro's usage analytics
   ```
2. The app installed on the device (a development build with Metro running, or a release build).
3. Put the synthetic files where the system picker can see them:
   ```bash
   .maestro/scripts/seed-ios.sh <simulator-udid>   # Files app: On My iPhone > Maestro
   .maestro/scripts/seed-android.sh emulator-5554  # Downloads > Maestro
   ```
   On iOS, open the Files app once first if the script says so.

## Run

Pick the device with `--device` whenever more than one simulator or emulator is running.

```bash
# iOS Simulator
xcrun simctl list devices booted
maestro --device <simulator-udid> test .maestro/01-first-run.yaml
maestro --device <simulator-udid> test .maestro/02-bulk-import.yaml .maestro/03-open-long-document.yaml \
  .maestro/04-search-passage.yaml .maestro/05-ask-cited.yaml .maestro/06-open-record.yaml

# Android emulator
adb devices
maestro --device emulator-5554 test .maestro/01-first-run.yaml
maestro --device emulator-5554 test .maestro/02-bulk-import.yaml .maestro/03-open-long-document.yaml \
  .maestro/04-search-passage.yaml .maestro/05-ask-cited.yaml .maestro/06-open-record.yaml

# Everything except the flow that erases data, with screenshots and a JUnit report
maestro --device <id> test .maestro --exclude-tags destructive \
  --test-output-dir /tmp/maestro-out --format JUNIT --output /tmp/maestro-out/report.xml

# Skip the AI flow on a device without an AI set up
maestro --device <id> test .maestro --exclude-tags destructive,ai
```

Screenshots from `takeScreenshot` land in the `--test-output-dir` folder (by default
`~/.maestro/tests/<date>/<flow>/takeScreenshot/`).

Environment variables (pass with `-e NAME=value`):
- `DEV_SERVER`: the Metro address the dev client opens after `clearState`, URL-encoded. Default
  `http%3A%2F%2Flocalhost%3A8081`. On the Android emulator use `http%3A%2F%2F10.0.2.2%3A8081`.
- `SETTLE_MS`: how long to wait after Home first shows, in case the dev build reloads. Default 8000.

## Things to know

- **Development builds reload.** With Fast Refresh on, a save by anyone on the same Metro reloads the
  app, which closes the file picker and the sheet mid-test. Turn **Fast refresh off** in the dev menu
  (blue gear) on the test device, or test a release build. `clearState` turns it back on.
- **Run each flow in one Maestro session.** Ending a session can reload a dev build, so a picker or
  sheet opened in one `maestro test` run is gone in the next.
- **iOS file picker.** Inside a folder, the iOS 26 Files picker isn't readable by Maestro, so
  `subflows/pick-files-ios.yaml` taps by screen position (checked on iPhone 17 Pro Max, iOS 26.1).
  Keep only the 3 fixture files in the `Maestro` folder. If the layout changes, update the percentages.
- **Android file picker.** `subflows/pick-files-android.yaml` uses the visible text of the
  Android picker (DocumentsUI, checked on Android 16): long-press the first file, tap the others,
  then **Select**. The fixtures show up under Recent files right after seeding.
- **Tabs.** The four tabs have testIDs (`tab-home`, `tab-care`, `tab-ask`, `tab-more`), which iOS
  exposes to Maestro in any language. Android's tab bar only exposes the label, so
  `subflows/open-tab.yaml` falls back to the English label there.
- **Long documents.** The long-document viewer shows text in parts; on iOS those text blocks are not
  in the accessibility tree, so flow 03 checks the viewer, its title and that nothing failed rather
  than the words. Short documents (flow 06) expose their text.
- **No AI, no flow 05.** Without Gemma downloaded (2.6 GB) or your own key, the Ask tab shows
  "Turn on your AI helper" and flow 05 stops there on purpose.
- **Speed.** The animated scene backgrounds never sit still, so Maestro waits a few seconds after
  each tap for the screen to settle. Turning on Reduce Motion on the test device makes runs faster.
- **The sheet slides.** After tapping **+**, wait for the animation before tapping a row, or the tap
  lands on the backdrop and closes the sheet (the flows already do this).
