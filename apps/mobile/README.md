# mobile

## Run on Android or iOS

```sh
flutter run --dart-define=SHELL_URL=https://ledger.example.com --dart-define=AUTH_ORIGIN=https://auth.example.com
```

Use the deployed Shell URL and the Keycloak origin for the same environment. Omit
`AUTH_ORIGIN` if Keycloak uses the Shell origin. The WebView uses the existing
Shell sign-in and sign-out flows and retains its website data across launches.

## Shell bridge

Bridge v1 exposes `getCapabilities` with no parameters. The Shell adapter at
`apps/shell/src/mobile-bridge.ts` returns the protocol version and supported
method names, or `null` when the bridge is unavailable. Flutter accepts requests
from the configured Shell origin using a token issued to its top-level page.

## App Links and Universal Links

Use URLs under `https://3tledger.root.sx/open/`, for example
`/open/transactions`. The app opens the corresponding Shell screen after local
unlock and sign-in. A browser redirects the link to the ordinary Shell route.

Set `MOBILE_ANDROID_CERT_SHA256` and `MOBILE_IOS_TEAM_ID` in Shell's Helm config
to publish the `.well-known` association files. Use the certificate of the
installed Android APK and the Team ID of the iOS provisioning profile. The iOS
profile must support Associated Domains. The Android application ID is
`sx.root.threetledger` and the iOS bundle ID is `com.example.mobile`.

A new Flutter project.

## Getting Started

This project is a starting point for a Flutter application.

A few resources to get you started if this is your first Flutter project:

- [Learn Flutter](https://docs.flutter.dev/get-started/learn-flutter)
- [Write your first Flutter app](https://docs.flutter.dev/get-started/codelab)
- [Flutter learning resources](https://docs.flutter.dev/reference/learning-resources)

For help getting started with Flutter development, view the
[online documentation](https://docs.flutter.dev/), which offers tutorials,
samples, guidance on mobile development, and a full API reference.

## Trusted Android sign-in

Deploy the identity-api database migration 00002 before starting the updated
identity-api. Existing WebView sessions do not have a refresh grant. Sign out
and sign in through Keycloak to get the five-minute enrollment offer. Android
11+ requires a strong biometric enrolled in system settings. Other devices use
the existing local lock. No refresh token goes to Flutter or JavaScript.

- Accept the offer and authenticate. Force-stop the app and reopen it. One
  system prompt should restore the account without showing the login form.
- Repeat after the 12-hour web session has expired. Keep the expired session
  row while its trusted_devices row is valid. Deleting it revokes trust.
- Cancel the prompt. The application must stay locked. The password fallback
  forgets the local device key and clears WebView cookies including SSO.
- Test with the network offline and retry when connectivity returns. A lost
  response after rotation can require a new login. Sign out to revoke the
  current device on the server. Revoke the Keycloak session and verify that
  the next restore returns to sign-in.
- Check that the ingress forwards Origin, Cookie, X-CSRF-Token, X-Device-Secret
  and all Set-Cookie headers for /api/v1/session/device/*. Never log their values.

Device trust expires after 90 days at the latest. Keycloak enforces its own
idle and maximum lifetimes. No background refresh is performed.
