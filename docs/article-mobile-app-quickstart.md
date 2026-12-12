# From Empty Folder to Your iPhone: Build Any AI-Native Mobile App With Claude, Expo, and Google Gemma 4

## The step-by-step quick start I now use for every app: on-device AI, every phone sensor, gamification, and TestFlight on your own device, without writing code or owning a Mac.

[Photorealistic split-scene editorial photograph, 16:9, shot on a full-frame camera with a 35mm lens at f/2.8, natural late-afternoon Miami light through floor-to-ceiling windows overlooking Biscayne Bay and palm trees. LEFT HALF (Before): a tired Afro-Latina woman in her 40s sits at a cluttered kitchen table at night under cool, harsh overhead light, surrounded by sticky notes, a paper notebook full of crossed-out app sketches and a laptop showing a confusing wall of red error text; her shoulders are slumped. RIGHT HALF (After): the same woman, now relaxed and smiling, stands in a bright, warm Miami co-working space beside a young South Asian man who uses a wheelchair; she holds up an iPhone showing a clean, colorful mobile app home screen with a glowing microphone button and a small progress bar labeled "Level 2", while he points at a MacBook screen showing a simple chat window. On the MacBook dock, real, official, clearly recognizable app icons: Apple TestFlight (blue propeller icon), Expo (black icon with the white chevron logo), Claude (orange starburst icon) and Google Gemma (blue-purple spark). A laptop sticker reads exactly "Built with Gemma 4". Shallow depth of field, natural skin tones, realistic screen reflections, crisp readable screen content, warm teal and coral color grade, dignified and authentic representation of both people. A clean lower-third caption in white sans-serif reads exactly "Dr. Ernesto Lee".]

> "Life is what we make it, always has been, always will be."
> Grandma Moses, who started painting seriously in her late seventies

For years I believed shipping an iPhone app required three things I did not have: a development team, a Mac full of Xcode, and six months of patience.

Then my family and I decided to build Super Health, a free app that helps uninsured and underinsured families understand their health, lower their medical bills, and talk to their doctors in their own language. I opened the Claude desktop app, pointed it at an empty folder, and started describing what I wanted.

The code came fast. Shockingly fast. The wall I hit was somewhere else entirely.

It was the night my first TestFlight build finally landed, I opened the TestFlight app on my iPhone, and it asked me to "Redeem" an "Invitation Code" I had never received. It was Apple rejecting a build because one permission sentence was missing. It was not knowing which Apple screen hides the API key, or which order the steps go in.

That was the aha moment. **The hard part of a mobile app is no longer the code. It is the dozen clicks between your laptop and your phone, and once you know them in the right order, you can ship anything.**

This article is that order. It is the getting started document I now use for every mobile app I build, and it is yours.

## The Concept: A Phone Is a Flashlight With Ten Batteries

I talk a lot about Flashlight Theory. An AI model is a flashlight. Its value comes from where you point it, the access and context you give it, not from raw intelligence alone.

A phone is the best place to point that flashlight. It has a camera, a microphone, GPS, a step counter, a compass, motion sensors, a heart-rate feed from Apple Health, and Face ID. A web chatbot has none of that context. A phone app has all of it.

Here is the second half of the idea. Google's [Gemma 4](https://developers.google.com/edge/litert-lm/models/gemma-4) now runs entirely on the phone, and it can call functions on its own. You write tiny functions like get location or get steps, and Gemma decides when to call them before it answers. It is like an assistant that checks the room before it speaks.

That is digital sovereignty in your pocket. The model is free, it works offline, and nothing your users say ever has to leave their device.

## The Architecture

Four pieces do all the work:

- [Claude desktop](https://claude.ai/download) writes and runs everything, inside its Code tab.
- [Expo](https://docs.expo.dev) turns one project into a real iPhone and Android app.
- [EAS Build and Submit](https://docs.expo.dev/eas/) builds the app in the cloud and sends it to Apple, so you never need a Mac.
- [TestFlight](https://developer.apple.com/testflight/) puts the app on your phone, and later on your family's phones.

```mermaid
graph TD
classDef default fill:#FFF8E1,stroke:#333,stroke-width:2px,color:#333;
classDef primary fill:#00BFA5,stroke:#00897B,stroke-width:2px,color:#fff;
classDef secondary fill:#FF7043,stroke:#E64A19,stroke-width:2px,color:#fff;
classDef action fill:#FFC107,stroke:#FFA000,stroke-width:2px,color:#333;
A["You describe the app"]:::primary --> B["Claude desktop, Code tab"]:::action
B --> C["Expo project in a folder"]:::default
C --> D["Gemma 4 on device"]:::secondary
C --> E["Phone sensors"]:::secondary
C --> F["Gamification"]:::secondary
D --> G["EAS cloud build"]:::action
E --> G
F --> G
G --> H["App Store Connect"]:::action
H --> I["TestFlight on your iPhone"]:::primary
```

## Every Sensor You Can Use

This is the list I hand Claude at the start of every project. Each line names the official Expo module, so Claude installs the right thing.

- Camera: photos, video, barcode and QR scanning ([expo-camera](https://docs.expo.dev/versions/latest/sdk/camera/), [expo-image-picker](https://docs.expo.dev/versions/latest/sdk/imagepicker/)).
- Microphone and speech to text: voice input and live transcription ([expo-speech-recognition](https://github.com/jamsch/expo-speech-recognition), [expo-audio](https://docs.expo.dev/versions/latest/sdk/audio/)).
- Speaker and text to speech: read answers out loud in many languages ([expo-speech](https://docs.expo.dev/versions/latest/sdk/speech/)).
- GPS location: nearby clinics, local weather, heat alerts ([expo-location](https://docs.expo.dev/versions/latest/sdk/location/)).
- Accelerometer, gyroscope, magnetometer (compass), barometer, and fused device motion ([expo-sensors](https://docs.expo.dev/versions/latest/sdk/sensors/)).
- Pedometer: steps today and for past days, also in expo-sensors.
- Light sensor: ambient brightness, Android only, also in expo-sensors.
- Apple Health: steps, heart rate, sleep, blood pressure, glucose, weight, read and write ([HealthKit](https://developer.apple.com/documentation/healthkit) through a config plugin; on Android the equivalent is [Health Connect](https://developer.android.com/health-and-fitness/guides/health-connect)).
- Face ID and Touch ID: lock private screens ([expo-local-authentication](https://docs.expo.dev/versions/latest/sdk/local-authentication/)).
- Haptics: taps and success buzzes for celebrations ([expo-haptics](https://docs.expo.dev/versions/latest/sdk/haptics/)).
- Notifications: reminders and proactive morning nudges ([expo-notifications](https://docs.expo.dev/versions/latest/sdk/notifications/)).
- Battery, network, calendar, contacts, clipboard and screen brightness: each has its own Expo module.
- Bluetooth and NFC: possible through community libraries, and they need a development build.

The rule of thumb: every sensor needs a plain-English permission sentence in the app's settings, or Apple rejects the build. More on that in Step 13.

## Gamification That Respects People

Gamification is not decoration. It is the reason people come back on day eight. But done badly, it is manipulative. These are the rules I give Claude:

- Reward real actions only, such as saving money, finishing a walk test, or keeping a follow-up, never tapping around.
- Streaks forgive one missed day per week. Nobody should feel punished for living.
- Levels rise only with badges, and every locked badge says exactly how to earn it.
- Confetti plus a haptic buzz for real wins. That small moment matters more than points.
- No public leaderboards with private data. Progress stays on the phone.
- A shareable "Wrapped" for the year, because people love telling their story.

## Your Questions, Answered First

- Do I need a Mac? No. EAS builds the iPhone app in Expo's cloud and submits it to Apple from any computer. A Mac only adds the iPhone simulator.
- What does it cost? The [Apple Developer Program](https://developer.apple.com/programs/) is 99 dollars a year. Expo's [free plan](https://expo.dev/pricing) includes 15 iOS and 15 Android builds a month in a slower queue; the Starter plan (19 dollars a month) builds faster. Gemma 4 is free. You need a paid Claude plan to use the Code tab.
- Which Gemma should I pick? Gemma 4 E2B is the default: about a 2.6 GB one-time download, fast on recent iPhones. Gemma 4 E4B gives better quality but needs about 3.7 GB and more memory. For best speed, target an iPhone 15 Pro or newer.
- What if a user's phone is too old? Offer a fallback. Let them paste a free [Google AI Studio](https://aistudio.google.com) key and use Gemini in the cloud with the same functions. Be honest in the app that their words then go to Google.
- Can I preview on my phone right away? Yes, with the free Expo Go app, for the screens. On-device Gemma and some sensors need a real build, which is why we get to TestFlight quickly.
- Does this work for Android? Yes. The same project builds for Android, and Google Play has its own internal testing track. This article covers iPhone first.
- How long does a build take? Usually 15 to 30 minutes in the cloud, then 5 to 15 minutes for Apple to process it.

## The Step-by-Step: Empty Folder to Your iPhone

### Step 1: Set Up Your Accounts (Start Apple Today)

- Enroll in the [Apple Developer Program](https://developer.apple.com/programs/enroll/) with your Apple ID. Choose Individual unless you have a registered company.
- Create a free account at [expo.dev](https://expo.dev/signup).
- Install the free [TestFlight app](https://apps.apple.com/app/testflight/id899247664) on your iPhone.

Micro-Why: Apple's approval can take a day or two. Starting now means it is ready when your first build is.

### Step 2: Open Your Project in Claude Desktop

- Download and install the [Claude desktop app](https://claude.ai/download), then sign in.
- In Finder or File Explorer, create an empty folder named after your app, for example MyApp.
- In Claude, open the Code tab, choose Local, click Select folder, and pick MyApp.

Micro-Why: Claude now works inside that folder. It creates files and runs every command for you; you just click Allow.

### Step 3: Create the Expo App

Paste this into Claude:

```
Create a new Expo app in this folder using the latest Expo SDK, Expo Router and TypeScript.
Before writing code, read https://docs.expo.dev/llms.txt and the versioned docs for the SDK you install.
Use npx expo install for every package so versions match the SDK.
Add an AGENTS.md that says: routes live in src/app, never hand-edit ios or android folders, and run typecheck and lint before calling any task done.
```

Micro-Why: Expo changes fast. Telling Claude to read the current docs first prevents most broken code before it is written.

### Step 4: Describe Your App, AI-First

Paste a description in your own words. Here is the shape of mine:

```
Build [app name] for [who it helps]. It is AI-first: the home screen is a big microphone and one question box, not a menu.
Onboarding: choose language, connect Apple Health, then a short get-to-know-you interview that fills a private memory about the person.
Keep every feature on one Features page where each card has a Try this button, so nothing is hidden.
Use a calm, high-contrast design with large text. Everything stays on the phone unless the person chooses otherwise.
```

Micro-Why: The memory and the interview are the context. They point the flashlight, so every answer fits the person.

### Step 5: Add Gemma 4 On the Phone

```
Add on-device AI with react-native-litert-lm and Google's Gemma 4 E2B model.
Download the model on first launch with a progress bar and a Wi-Fi warning, and let people switch to Gemma 4 E4B in settings.
Add a fallback: people can paste their own Google AI Studio key, saved in the iPhone Keychain, to use Gemini instead.
Hide the model's thinking, and render answers as clean cards with headings, bullets and simple charts.
```

Micro-Why: [LiteRT-LM](https://ai.google.dev/edge/litert-lm/overview) is Google's on-device runtime. The key fallback keeps older phones included.

### Step 6: Give Gemma Its Senses (Tool Calling)

```
Write small functions the AI can call on its own: get_location, get_weather, get_steps, get_motion, get_health_data and get_reminders, plus any that fit this app.
Register them as Gemma 4 tools, run each call with a 15 second timeout, and send the results back so Gemma can finish its answer.
Show "Checking location, weather..." while it works. For Gemini keys use native function calling with the same functions.
Add every permission sentence to app.json in plain English.
```

Micro-Why: This is the magic. Ask "Should I go for a walk today?" and Gemma checks the weather and your steps before it answers.

### Step 7: Add Gamification

```
Add gentle gamification built on real actions only: badges for meaningful steps, two streaks that forgive one missed day per week, five levels that rise only with badges, confetti with a success haptic for real wins, a progress strip on Home and a shareable year-end Wrapped screen. No leaderboards, and all progress stays on the phone.
```

Micro-Why: Rewards for real progress build habits. Rewards for taps build guilt.

### Step 8: Preview on Your Phone

- Install [Expo Go](https://expo.dev/go) on your iPhone.
- Paste into Claude: Start the Expo dev server and show me the QR code.
- Point your iPhone camera at the QR code and open it in Expo Go.

Micro-Why: You see your screens in minutes. Gemma will show its "needs the full app" message here; that is expected.

### Step 9: Connect Claude to Your Expo Account

- On expo.dev, open your account settings, then Access tokens, and create a token.
- Paste into Claude: Save this Expo token in a local .env file that git ignores, link this project to EAS, and create an eas.json with development, preview and production profiles, with production build numbers that increase automatically. Then paste the token.

Micro-Why: The token lets Claude run cloud builds for you without typing passwords into a terminal.

### Step 10: Create Your App Store Connect API Key

This step depends on Step 1 being approved.

- Go to [App Store Connect](https://appstoreconnect.apple.com), click Users and Access, then the Integrations tab.
- Under App Store Connect API, choose Team Keys and click the plus button.
- Name it EAS, set Access to Admin, and click Generate.
- Click Download API Key. Apple lets you download it only once.
- Copy the Key ID from the list and the Issuer ID shown above it.
- In Finder, make a folder named .secrets inside your project and drag the downloaded .p8 file into it.

Micro-Why: With this key, Apple never stops a build to ask for your password or a two-factor code. Never paste the key's contents into a chat; the file stays on your computer.

### Step 11: Run Your First Cloud Build

```
Set the iOS bundle identifier to com.[yourname].[appname]. Add .secrets and *.p8 to .gitignore.
Using my App Store Connect API key in .secrets (Key ID: [paste], Issuer ID: [paste], team type Individual), let EAS create the iOS credentials and run a production iOS build in the cloud. Tell me the build number and the build page link.
```

Micro-Why: EAS registers your app's ID with Apple, creates the signing certificate, and builds the app on Expo's Macs.

### Step 12: Create the App Record in App Store Connect

- In App Store Connect, click Apps, then the plus button, then New App.
- Choose iOS, type the name people will see, pick a language, and choose the bundle ID from Step 11 in the dropdown.
- Type any SKU, for example myapp, choose Full Access, and click Create.
- Open App Information and copy the Apple ID number.
- Paste into Claude: Add this Apple ID as the ascAppId for the production submit profile in eas.json.

Micro-Why: App names are unique across the whole App Store. If yours is taken, add a word; the name under the icon can stay short.

### Step 13: Send the Build to TestFlight

```
Submit the latest iOS build to TestFlight with EAS Submit using my API key. From now on, when I say "ship it", run a production build with auto-submit.
Before submitting, check that app.json has a usage description for every permission the app uses, and set usesNonExemptEncryption to false if the app only uses standard encryption.
```

Micro-Why: Apple rejects a build if any permission sentence is missing. Mine was rejected once for the microphone sentence alone.

### Step 14: Install It on Your iPhone

- In App Store Connect, open your app, then the TestFlight tab.
- Under Internal Testing, open the group EAS created (or create one), click plus next to Testers, and add yourself.
- Check that your build shows Ready to Test and is in the group.
- Open Apple's invite email on your iPhone and tap View in TestFlight, then Install.

Micro-Why: If TestFlight asks you to Redeem an invitation code, you are not in the tester group yet, or your iPhone uses a different Apple ID. Fix the group; do not hunt for a code.

### Step 15: Invite Family, Then Everyone

- For up to 100 people with no review: in Users and Access, invite each person with the Marketing role, wait for them to accept, then add them to your internal tester group.
- For up to 10,000 people with one public link: in the TestFlight tab, create an External group, fill in Test Information, add a build, and submit it for Beta App Review (often about a day). Then turn on the public link and share it.

Micro-Why: Internal testers get every build instantly. The public link is how strangers try your app before it is in the App Store.

### Step 16: Ship Updates in One Sentence

- Ask Claude for a change, then say ship it.
- Watch for Apple's email, then tap Update in TestFlight.

Micro-Why: Every TestFlight build lasts 90 days, so ship at least once a quarter.

[Clean, modern isometric illustration on a warm cream background with teal, coral and golden accents. In the center, a large iPhone floats slightly tilted. Inside the phone, a small glowing chip labeled "Gemma 4" sits like a brain. Around the phone, ten small rounded icons orbit on dotted lines, each connected to the chip by a thin glowing line: a camera, a microphone, a GPS pin, a footprint for steps, a compass, a gyroscope, a heart with a pulse line, a notification bell, a face-scan frame and a vibration wave. Beside the phone, a tiny trophy, a flame and a star badge float upward like confetti, representing gamification. A small cloud in the top corner is crossed out with a soft line, showing everything runs on the phone. Flat shading, soft shadows, high contrast; the only text is "Gemma 4" on the chip.]

## How Gemma Checks the Room

This is the loop running inside your app every time someone asks a question.

```mermaid
graph TD
classDef default fill:#FFF8E1,stroke:#333,stroke-width:2px,color:#333;
classDef primary fill:#00BFA5,stroke:#00897B,stroke-width:2px,color:#fff;
classDef secondary fill:#FF7043,stroke:#E64A19,stroke-width:2px,color:#fff;
classDef action fill:#FFC107,stroke:#FFA000,stroke-width:2px,color:#333;
A["Person asks a question"]:::primary --> B["Gemma 4 reads memory"]:::action
B --> C{"Needs a sensor?"}:::secondary
C -->|Yes| D["Calls get location, get steps"]:::action
D --> E["Results go back to Gemma"]:::default
E --> C
C -->|No| F["Answer made for this person"]:::primary
F --> G["Real win? Badge and confetti"]:::default
```

## Why This Matters

You started with an empty folder and a belief that apps are for big teams. You now have the exact path: Claude writes the app, Expo turns it into an iPhone app, Gemma 4 gives it a private brain that uses every sensor, gamification brings people back, and EAS plus TestFlight put it on your phone and your family's phones.

The code is the easy part now. The path was the secret, and now you have it.

Your next step is simple. Create the empty folder, open the Code tab, and paste the prompt from Step 3 tonight.

## Quick Resources

- [Miami Dade College](https://www.mdc.edu)
- [University of Miami](https://www.miami.edu)
- [Florida International University](https://www.fiu.edu)
- [drlee.io](https://drlee.io)
- [drlee.ai](https://drlee.ai)
- [Claude desktop download](https://claude.ai/download)
- [Expo documentation](https://docs.expo.dev)
- [Expo docs index for AI tools](https://docs.expo.dev/llms.txt)
- [EAS Build](https://docs.expo.dev/build/introduction/)
- [EAS Submit to the App Store](https://docs.expo.dev/submit/ios/)
- [Expo pricing](https://expo.dev/pricing)
- [Expo Sensors](https://docs.expo.dev/versions/latest/sdk/sensors/)
- [Gemma 4 on Google AI Edge](https://developers.google.com/edge/litert-lm/models/gemma-4)
- [LiteRT-LM overview](https://ai.google.dev/edge/litert-lm/overview)
- [Gemma 4 E2B model files on Hugging Face](https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm)
- [Apple Developer Program enrollment](https://developer.apple.com/programs/enroll/)
- [App Store Connect](https://appstoreconnect.apple.com)
- [TestFlight overview](https://developer.apple.com/testflight/)
- [TestFlight app for iPhone](https://apps.apple.com/app/testflight/id899247664)

---

If this article sparked an "aha" moment for you, consider sharing a few claps. It is a great way to
let me know this was valuable, and it helps other builders on Medium discover the guide. (Did you
know you can clap up to 50 times?)

I would love to hear your thoughts in the comments. What is the first agentic system you are
planning to build with this method?

Dr. Ernesto Lee (drlee.io)

A note on my process: I proudly use AI as a co-creator and accelerator in my writing. All core
ideas, strategies, and the final voice are my own. If you have a philosophical opposition to using
the best tools available for creation, my content might not be the right fit for you.
