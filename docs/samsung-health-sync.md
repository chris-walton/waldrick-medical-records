# Syncing Samsung Health data: research notes

Research from 2026-11-30 on getting Samsung Health data (steps, sleep, sleep score, energy score, etc.) into a web app hosted on Cloudflare Workers. Nothing here has been built yet. These notes are meant to seed a new repo.

## Key finding

**Samsung Health has no cloud or web API.** A server can't pull the data from Samsung. It only leaves the phone, through an app installed on that phone that the user has granted permission to. So any automated sync needs:

1. A small Android companion app on the phone that reads the data and POSTs it over HTTPS.
2. A receiving endpoint plus storage on the server side.

## Options, best first

### 1. Samsung Health Data SDK (recommended if the scores matter)

The only route to Samsung's own computed scores.

- Data available: steps, exercise, heart rate, sleep sessions and stages, **sleep score**, skin temperature, blood oxygen and more.
- **Sleep score** is readable but can't be written. Apps can't insert a sleep score.
- **Energy score**: Samsung's data-types page lists it as read and read-changes only, and the release notes list it, but the overview page's list of readable types leaves it out. **Unconfirmed. Test it on a real device.**
- Reads require user consent, granted per data type.
- **Personal use:** turn on *Developer Mode* in Samsung Health. No approval from Samsung is needed.
- **Distribution to other users** requires a Samsung partnership request.
- Requirements: Samsung Health 6.30.2 or later, Android 10 (API 29) or later, a **real device** (the SDK doesn't run on emulators).
- Samsung states the data is for fitness and wellness only, not diagnosis or treatment.

### 2. Health Connect (Android's on-device health store)

- Samsung Health already syncs steps, exercise, heart rate and sleep sessions into Health Connect. To set it up: in Samsung Health, turn on sync with your Samsung account, then go to Settings → Health Connect → App permissions → Samsung Health.
- No Samsung approval is needed.
- **Doesn't appear to carry Samsung's sleep score or energy score.** It covers raw metrics only.
- On-device only, with no internet API. An app on the phone has to read it.
- By default an app can read only about **30 days of history**. To backfill, grant the "access past data" (history) permission.
- **Background reads** need their own permission, granted once on the same consent screen.
- Reliability: one developer-forum report says some data types are missing and step writes are inconsistent. This is anecdotal.

### 3. Manual CSV export

- Samsung Health → Settings → **Download personal data** gives CSV files.
- The app would need an import screen. No automation, but the least work.

## Distribution: no publishing needed for personal use

There's no separate "Health Store". The Google Play Store only matters if people outside the household need the app.

- **Sideload:** build the APK and install it over USB (`adb install`) or by opening the APK on the phone. No review step.
- **Play Store route:** requires Google's health-permissions declaration and review. Only worth it for wider distribution.

## How the companion app would work

1. Kotlin Android app using the Samsung Health Data SDK (for the scores) or Health Connect (raw metrics only).
2. First run: Android shows the consent screen, where the user ticks which data types to share.
3. A WorkManager periodic job runs a few times a day and reads records changed since the last sync.
4. The job POSTs them to the server over HTTPS, authenticated with a **Cloudflare Access service token** (`CF-Access-Client-Id` and `CF-Access-Client-Secret` headers) so it gets past Access.
5. A one-time backfill uses the history permission (Health Connect) or a wide time range (SDK).

## Server side (as sketched for the Waldrick Medical Records Worker)

- A new D1 migration adding a daily metrics table, for example `health_daily (member_id, date, steps, sleep_minutes, sleep_score, energy_score, resting_hr, source, updated_at)` with a unique key on `(member_id, date)` so re-syncs upsert.
- A write route under the `/api` Hono app (behind `sessionAuth`) that whitelists columns with `pick(body, FIELDS)`.
- A Cloudflare Access service token plus a policy allowing it on the API path.
- A UI view to chart the metrics per family member.
- Store dates as UTC `YYYY-MM-DD`, keyed to the day the user experienced. Sleep belongs to the wake-up date.

## Open questions

- Is the energy score actually readable through the Data SDK on current Samsung Health versions?
- Sleep score versus Health Connect: confirm on a device that it's absent there.
- Can sync frequency and battery use from background reads be tuned?

## Sources

- [Samsung Health Data SDK overview](https://developer.samsung.com/health/data/overview.html)
- [Data SDK data types](https://developer.samsung.com/health/data/guide/features/data-types.html)
- [Data SDK data access and Developer Mode](https://developer.samsung.com/health/data/guide/features/data-access.html)
- [Data SDK FAQ](https://developer.samsung.com/health/data/faq.html)
- [Data SDK release notes](https://developer.samsung.com/health/data/release-note.html)
- [Sleep data codelab](https://developer.samsung.com/codelab/health/sleep-data.html)
- [Health Connect FAQ for Samsung Health data](https://developer.samsung.com/health/health-connect-faq.html)
- [Accessing Samsung Health data through Health Connect](https://developer.samsung.com/health/blog/en/accessing-samsung-health-data-through-health-connect)
- [Managing sleep data with Samsung Health and Health Connect](https://developer.samsung.com/health/blog/en/managing-sleep-data-with-samsung-health-and-health-connect)
- [Forum thread: Samsung Health ↔ Health Connect sync unreliable](https://forum.developer.samsung.com/t/syncing-data-is-unreliable-between-samsung-health-and-health-connect/24850)
