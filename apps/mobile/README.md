# mobile

## Run on Android or iOS

```sh
flutter run --dart-define=SHELL_URL=https://ledger.example.com --dart-define=AUTH_ORIGIN=https://auth.example.com
```

Use the deployed Shell URL and the Keycloak origin for the same environment. Omit
`AUTH_ORIGIN` if Keycloak uses the Shell origin. The WebView uses the existing
Shell sign-in and sign-out flows and retains its website data across launches.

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
