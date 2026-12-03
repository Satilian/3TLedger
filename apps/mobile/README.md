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
