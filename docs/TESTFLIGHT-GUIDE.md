# Super Health on TestFlight: A Step-by-Step Guide

This guide is for Dr. Lee and family helpers. You do not need to be a developer to follow it.

**App facts (handy to keep nearby)**

| Item | Value |
|---|---|
| App Store name | Super Health Family |
| Name under the icon on the iPhone | Super Health |
| Bundle ID (the app's internal ID) | com.drlee.superhealth |
| Apple app ID | 6846208011 |
| SKU (an internal label) | superhealth |
| Apple Developer account | Individual (team ID 949QZBXNL9) |
| Website for all of this | https://appstoreconnect.apple.com |

---

## The 5-minute version

1. On your iPhone, install the free **TestFlight** app: https://apps.apple.com/app/testflight/id899247664
2. On a computer, go to https://appstoreconnect.apple.com and sign in.
3. Click **Apps**, then **Super Health Family**, then the **TestFlight** tab.
4. In the left menu, click the internal group **Team (Expo)**. Add yourself under **Testers**. Check that the latest build is listed under **Builds**.
5. On your iPhone, open the invite email from Apple and tap **View in TestFlight**, then **Install**.

Family by email? See Part B. A public link anyone can use? See Part C.

---

## 1. What TestFlight is

TestFlight is Apple's free way to share an app before it is in the App Store.
People install the **TestFlight** app on their iPhone, then install Super Health from inside it.
Test versions ("builds") last 90 days. After that, we send a new one.

**Three ways to get the app to people**

| Who | How | Apple review? | Limit |
|---|---|---|---|
| You | Internal tester (Part A) | No | — |
| Family, by email | Internal tester. They must first be added as App Store Connect users with the role **Marketing** (Part B) | No | Up to 100 people |
| Anyone, by a link | External tester with a public link (Part C) | Yes, once. Usually about 24 hours | Up to 10,000 people |

---

## Part A — Get the app on your own iPhone

### Step 1: Install TestFlight on your iPhone

1. On your iPhone, open this link: https://apps.apple.com/app/testflight/id899247664
2. Tap **Get** (or the cloud icon). Wait for it to install.

### Step 2: Check which Apple ID your iPhone uses

TestFlight uses the Apple ID your iPhone uses for the App Store. It must be the same email you add as a tester.

1. Open **Settings** on the iPhone.
2. Tap **your name** at the top.
3. Tap **Media & Purchases**, then **View Account**.
4. Write down the email shown. This is the email that matters.

### Step 3: Add yourself to the internal group

1. On a computer, go to https://appstoreconnect.apple.com and sign in.
2. Click **Apps**. Click **Super Health Family**.
3. Click the **TestFlight** tab at the top of the app page.
4. In the left menu, under **Internal Testing**, click **Team (Expo)**.
5. Find the **Testers** section. Click the **+** button next to it.
6. Tick the box next to your name. Click **Add**.

Only people who are already App Store Connect users appear in this list. You are, because you own the account.

### Step 4: Make sure a build is in the group

1. Stay on the **Team (Expo)** page.
2. Look at the **Builds** section. You should see a build, for example "1.0.0 (6)".
3. If it is empty, click the **+** next to **Builds**, pick the newest build, and click **Add**.
4. Tip: if you see a setting called **Automatic Distribution**, turn it on. New builds will then reach this group by themselves.

### Step 5: Install the app

1. Apple sends an email titled something like "Super Health Family is now available to test."
2. Open that email **on your iPhone**.
3. Tap **View in TestFlight**. The TestFlight app opens.
4. Tap **Accept** (if asked), then **Install**.
5. The **Super Health** icon appears on your home screen.

### If TestFlight shows "Redeem" or asks for an "Invitation Code"

This means one of two things:
- You are not added as a tester yet, **or**
- TestFlight is signed in with a different Apple ID than the one you added.

Fix:
1. Do Step 3 again. Make sure you are in **Team (Expo)**.
2. Check Step 2. The email must match.
3. Open the invite email **on the iPhone** and tap **View in TestFlight**. Do not type a code.

---

## Part B — Invite family by email (internal, no review)

Each family member needs two things: an App Store Connect account, and a spot in the tester group.

### Step 1: Add them as an App Store Connect user

1. Go to https://appstoreconnect.apple.com and sign in.
2. Click **Users and Access** at the top.
3. Make sure **People** is selected in the left menu.
4. Click the **+** button (near the top, next to "People").
5. Type their **First Name**, **Last Name**, and **Email**. Use the email they use for their iPhone's Apple ID.
6. Under **Roles**, tick **Marketing**. (This role can test, but cannot change the app or see money.)
7. Leave app access as is (or choose **Super Health Family** if asked).
8. Click **Invite**.

### Step 2: They accept

1. They get an email from Apple about joining the team.
2. They open it and click the accept button.
3. They sign in with their Apple ID. If asked to set up anything else, they follow the prompts.

They must finish this before you can add them as a tester.

### Step 3: Add them to the tester group

1. In App Store Connect, click **Apps**, then **Super Health Family**.
2. Click the **TestFlight** tab.
3. In the left menu, under **Internal Testing**, click **Team (Expo)**.
4. Click the **+** next to **Testers**.
5. Tick their name. Click **Add**.

### Step 4: They install

1. They install **TestFlight** on their iPhone: https://apps.apple.com/app/testflight/id899247664
2. They open Apple's invite email **on their iPhone**.
3. They tap **View in TestFlight**, then **Accept**, then **Install**.

Up to 100 internal testers in total.

---

## Part C — A public link anyone can use (external)

This needs Apple to review the app once. It usually takes about a day.

### Step 1: Fill in Test Information (one time)

1. Go to **Apps** > **Super Health Family** > **TestFlight** tab.
2. In the left menu, click **Test Information**.
3. Fill in:
   - **Beta App Description** (what the app does). Sample:
     > Super Health is a family health companion from Dr. Lee. It helps you keep track of everyday health habits and information for you and your family in one simple place.
   - **Feedback Email**: the email where you want tester feedback to go.
   - **Privacy Policy URL**:
     `https://htmlpreview.github.io/?https://github.com/fenago/superhealth/blob/claude/blissful-lamport-6gjmv2/docs/privacy.html`
     (This is temporary. We will swap it for a cleaner address before the public App Store launch.)
   - **Contact information** for Apple's reviewer: your first name, last name, phone, and email.
   - **Sign-in required**: leave this **off / unticked**. The app does not need a login for review.
4. Click **Save** (top right).

### Step 2: Create the external group

1. In the left menu, find **External Testing**. Click the **+** next to it.
2. Name the group **Family**. Click **Create**.

### Step 3: Add a build and submit for review

1. Open the **Family** group.
2. Click the **+** next to **Builds**. Pick the newest build. Click **Next**.
3. In **What to Test**, type something like:
   > Please try the main screens, add some sample information, and tell us anything that is confusing or broken. Use the Send Feedback option in TestFlight or take a screenshot.
4. Click **Submit for Review**.

### Step 4: Wait for approval

- Apple emails you when the build is approved. Usually within about 24 hours.
- The build status in the group changes to show it is approved / ready to test.

### Step 5: Turn on the public link

1. Open the **Family** group again.
2. Find **Public Link**. Click **Enable Public Link** (and confirm).
3. Optional: click to **set a tester limit** (for example 100). This caps how many people can join.
4. Click **Copy Link**.
5. Share it by text, email, or WhatsApp.

### How someone installs from the link

1. On their **iPhone**, they tap the link.
2. If they do not have TestFlight, the page tells them to install it. They tap to get **TestFlight**, then go back and tap the link again.
3. In TestFlight they tap **Accept**.
4. They tap **Install**. Done.

---

## Part D — Shipping a new version

Normally Mia (the assistant) or the main Claude session does this for you. This is here for reference.

**Where:** the Mac, in the project folder `~/ClaudeProjects/SuperHealth`.

1. Open **Terminal** on the Mac.
2. Type `cd ~/ClaudeProjects/SuperHealth` and press Return.
3. Type this one command and press Return:

   ```
   npx eas-cli@latest build -p ios --profile production --auto-submit
   ```

What this does, in plain words:
- Builds the app in the cloud with Expo EAS (project @fenago/superhealth). Expo is the toolkit the app is made with.
- Bumps the build number by one automatically.
- Uploads the result to TestFlight by itself, using the key in the `.secrets` folder on the Mac. That folder is private and never shared online. Do not copy, email, or paste anything from it.

**How long:** the cloud build takes about 10–40 minutes. Apple then processes it for another 10–30 minutes.

**When it's ready:** Apple emails "...has completed processing."

**Then:**
- **Internal group (Team (Expo))**: testers get it automatically if **Automatic Distribution** is on. If not, add the build to the group (Part A, Step 4).
- **External group (Family)**: open the group, click **+** next to **Builds**, add the new build, and submit. Later builds of the same version usually skip the full review.

**Encryption question:** the app's settings (app.json) already answer Apple's export-compliance question, so builds should not get stuck. See "Missing Compliance" below if it ever appears.

---

## Troubleshooting

| Problem | What it means | What to do |
|---|---|---|
| TestFlight shows **Redeem** or asks for an **Invitation Code** | You are not a tester yet, or TestFlight uses a different Apple ID | Add yourself to **Team (Expo)** (Part A, Step 3). Check the Apple ID (Part A, Step 2). Open the invite email on the iPhone and tap **View in TestFlight**. |
| The app is not in TestFlight | No build is in your group, or the build is still processing | Open the group and check **Builds**. Add the newest build. Wait for the "completed processing" email. |
| Build says **Missing Compliance** | Apple wants the encryption answer | Click the build, click **Manage** (or the warning), choose **None of the algorithms mentioned above**, and save. This should not happen, because app.json already answers it. |
| Build says **Expired** | TestFlight builds only last 90 days | Ship a new build (Part D). |
| Apple sends an email about **"issues"** (for example ITMS-90683) | Apple found a problem in a build | Forward the email to Mia. Example: build 6 was missing a microphone explanation (NSMicrophoneUsageDescription); that is now fixed in app.json. |
| A tester did not get the email | It went to spam, or the email was wrong | Ask them to check spam/junk. In the group's **Testers** list, select the person and choose **Resend Invitation**. Confirm the email matches their iPhone's Apple ID. |
| Public link says it is **full** or **not accepting testers** | The tester limit was reached, or the link was turned off | Open the **Family** group. Raise the tester limit, or turn the public link back on. |

---

**Questions?** Send a screenshot of what you see to Mia. A screenshot is the fastest way to get help.
