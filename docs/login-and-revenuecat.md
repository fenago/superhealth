# Login options and RevenueCat

## First, what login is for

Today Super Health keeps everything on the phone and needs no account. That is a real strength for a health app. A login is worth adding for:

- **Backup:** a new phone doesn't lose your list, medicines and history.
- **Family:** a daughter can help manage her mother's medicines from her own phone.
- **Paying:** a plan follows the person, not the phone.

So the shape we recommend is: **"Use without an account" stays**, and signing in turns on backup, family and Plus. Apple requires a way to **delete the account** inside the app once sign-up exists.

## The options

| Option | What it is | Good | Watch out for |
|---|---|---|---|
| **Supabase** | Sign-in plus a database, file storage and server functions in one | Email code, Apple, Google. One place for login **and** the backup/family data. Works with Expo today (official Expo guide). Open source, so you're not locked in. | We'd write the backup and family sharing ourselves. A HIPAA agreement (BAA) only comes on its higher paid plans. |
| **Clerk** | Login only, the most polished | Best-looking ready-made sign-in screens for Expo; email code, Apple, Google, **passkeys** and Face ID sign-in built in. Fastest to ship. | Login only. You still need somewhere to store backups (Supabase, Firebase or Convex). Costs rise with active users. |
| **Firebase** (Google) | Login plus a database | Free tier is generous; Google sign-in is smooth on Android. | Needs a development build (fine for us). Google-owned data. Apple and Google sign-in setup takes longer. |
| **Better Auth** | Open-source login you host yourself | Expo's own example uses it; no per-user fees; full control of the data. | We run and secure it ourselves. More work, more responsibility. |
| **AWS Cognito / Amplify** | Amazon's login | Can be HIPAA-eligible with a BAA; cheap at scale. | Most setup work; clunky screens unless we build our own. |
| **Convex + Clerk** | A live database with Clerk for login | Real-time family sharing is easy (mom marks a pill, daughter sees it). | Two services to manage. |

**Ways people sign in**, whichever service we pick:

- **Sign in with Apple**: one tap with Face ID. Apple requires it if we offer Google.
- **Google**: most Android users expect it.
- **Email link**: type your email, tap the sign-in link we send (opens the app on the same phone). No passwords to forget. A 6-digit code would need a custom email service (SMTP) in Supabase, so we use the link Supabase sends by default.
- **Passkeys and Face ID sign-in**: after the first sign-in, later sign-ins need no typing (Clerk has this built in).

### Our recommendation

**Supabase.** It covers login (Apple + Google + email code) and gives us the database we need for backup and family sharing, in one service.

If you'd rather have the slickest sign-in screens and passkeys first, choose **Clerk**, and add a database later.

Either way:

- Keep health data encrypted.
- Keep the on-phone AI on the phone.
- Only back up what the person turns on.

A health app that isn't a doctor's office usually isn't covered by HIPAA. But the FTC's Health Breach Notification Rule does apply, so leaks have to be reported. Privacy has to be solid either way.

## Where RevenueCat fits

RevenueCat is not a login and not a database. It sits on top of Apple's and Google's own payment systems and handles subscriptions for us:

- One setup for iPhone and Android purchases.
- Free trials, monthly and yearly plans, and Restore purchases.
- It checks receipts with Apple and Google, so we don't need our own server for that.
- **Paywalls you can change without a new build.** The Tide paywall (trial timeline, yearly vs monthly) can be built in RevenueCat's paywall editor and changed from their website.
- A dashboard with revenue, trials, cancellations and refunds.

**How it connects to login:** when someone signs in (with Supabase or Clerk), we give RevenueCat the same user ID. Their plan then follows them to a new phone or to Android. Without an account, RevenueCat still works through an anonymous ID plus **Restore purchases**.

**Cost:** RevenueCat is free until the app makes a set amount each month, then takes a small percentage. Apple and Google take 15% under their small-business programs.

**Tech:** the library is react-native-purchases. It needs a real build (not Expo Go), which we already use, plus products set up in App Store Connect and Google Play.

### What a "Super Health Plus" could include (keep the core free)

Free forever, because this is about families getting care:

- Every safety tool, bill and medicine savings tool, and the on-phone AI.
- Emergency card, reminders and the overnight check.

Plus (for example, monthly or yearly with a free week):

- Cloud backup and family sharing: manage a parent's medicines from your phone.
- The stronger cloud AI without bringing your own Google key.
- Doctor-ready monthly reports, and longer history and trends.

## Suggested order

1. Pick login (Supabase or Clerk).
2. Build the Tide-style sign-in sheet and email-code screens, and keep "Use without an account".
3. Add Account (with Delete account) under More.
4. Add RevenueCat and the Plus paywall, tied to the signed-in user.
5. Build backup and family sharing as the main Plus benefit.
