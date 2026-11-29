# Teyza app update notices

This feature is a release-only in-app notice, not an app-store publication, push broadcast or forced update. It checks on opening and returning to the foreground, independently of login. Offline or malformed metadata never blocks shoppers, sellers, orders or checkout. The owner may postpone an update for 24 hours per platform/build; a newer build is not postponed by an earlier dismissal.

## Every public mobile release

1. Increment the app version and build in apps/teyza_shopper/pubspec.yaml before packaging. Existing GitHub mobile builds take version/build from this same file. Do not override build numbers in release commands without also updating the bundled pubspec metadata. Check both signed artifacts have the intended actual version/build.
2. Validate and sign the app, upload the Android AAB and iOS IPA through the normal approved process. GitHub success, TestFlight, internal testing and staged rollout alone do not mean a public release is available.
3. Confirm the new version is publicly available and installable in South Africa for the relevant platform (finish a staged rollout first). Do not activate the notice before that.
4. A project owner with authorised Firebase Console access may set the server-only Firestore document `teyzaAppRelease/public` for the platform actually published. The existing default-deny Firestore rules block client reads/writes. Use the exact verified version and build, publicAvailable=true, market="ZA", publishedAt as integer Unix milliseconds for a confirmed release time, and short plain-text notes. Do not set or copy a fake publishedAt or test version. Keep the other platform unchanged. The public function returns only these safe fields and does not expose a payment or arbitrary URL. Example data structure (disabled example only):

```json
{
  "android": {"publicAvailable": false, "market": "ZA", "build": 62, "version": "1.0.52", "publishedAt": 0, "notes": "Easier shopping and business tools"},
  "ios": {"publicAvailable": false, "market": "ZA", "build": 62, "version": "1.0.52", "publishedAt": 0, "notes": "Easier shopping and business tools"}
}
```

5. Verify GET teyzaMobile?appUpdate=android and ?appUpdate=ios return only the intended platform release. In a supported older store build verify the optional banner, official store button, Later and after-update disappearance. Confirm a new build immediately has no update banner for that same version.
6. To stop an alert (rollback, store withdrawal or bad metadata), set that platform's publicAvailable=false. Check the endpoint again.

The official destinations are the repo's existing Google Play and Apple App Store URLs. Direct APK QA, browser and debug builds do not show store updates. Existing installed builds that predate this feature need their usual store update before receiving the in-app notices. No push/email/WhatsApp campaigns are sent. The activation record is deliberately not created by a build or deployment script; only a human-confirmed public release may activate a notice.

## Validation

Node tests cover unavailable, malformed, future, platform-specific records and safe response fields. Flutter tests cover comparisons, official links, offline, version metadata, optional banner and dismissal. Review signed phone layout before publishing. The backend endpoint and mobile app need a controlled release; this draft does not set any production record. 
