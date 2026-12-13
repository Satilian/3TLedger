import 'dart:async';
import 'dart:convert';

import 'package:app_links/app_links.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:local_auth/local_auth.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';

import 'shell_bridge.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  AppLinks();
  runApp(const MyApp());
}

class MyApp extends StatelessWidget {
  const MyApp({super.key});

  @override
  Widget build(BuildContext context) {
    final shellUrl = _httpsUrl(const String.fromEnvironment('SHELL_URL'));
    const authOrigin = String.fromEnvironment('AUTH_ORIGIN');
    final authUrl = _httpsUrl(authOrigin);
    final platformSupported =
        !kIsWeb &&
        (defaultTargetPlatform == TargetPlatform.android ||
            defaultTargetPlatform == TargetPlatform.iOS);

    return MaterialApp(
      title: '3TLedger',
      home: switch ((platformSupported, shellUrl)) {
        (false, _) => const _MessageScreen(
          '3TLedger Mobile requires Android or iOS.',
        ),
        (_, null) => const _MessageScreen(
          'Set SHELL_URL to the HTTPS address of 3TLedger.',
        ),
        (_, _) when authOrigin.isNotEmpty && authUrl == null =>
          const _MessageScreen(
            'Set AUTH_ORIGIN to the HTTPS origin of Keycloak.',
          ),
        (_, final Uri url) => _ShellView(
          url: url,
          trustedOrigins: {url.origin, ?authUrl?.origin},
        ),
      },
    );
  }
}

Uri? _httpsUrl(String value) {
  final uri = Uri.tryParse(value);
  return uri != null &&
          uri.scheme == 'https' &&
          uri.host.isNotEmpty &&
          uri.userInfo.isEmpty
      ? uri
      : null;
}

class _MessageScreen extends StatelessWidget {
  const _MessageScreen(this.message);

  final String message;

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(child: Text(message, textAlign: TextAlign.center)),
    ),
  );
}

class _ShellView extends StatefulWidget {
  const _ShellView({required this.url, required this.trustedOrigins});

  final Uri url;
  final Set<String> trustedOrigins;

  @override
  State<_ShellView> createState() => _ShellViewState();
}

class _ShellViewState extends State<_ShellView> {
  static const _lockDelay = Duration(seconds: 30);

  late WebViewController _controller;
  late ShellBridge _bridge;
  late final AppLifecycleListener _lifecycle;
  late final StreamSubscription<Uri> _linkSubscription;
  StreamSubscription<RemoteMessage>? _pushSubscription;
  Future<FirebaseMessaging?>? _pushMessaging;
  bool _pushPermissionRequested = false;
  static const _devices = MethodChannel('ledger/device');
  bool _started = false;
  bool _offering = false;
  bool _manualLogin = false;

  Future<String> _device(String method) async {
    if (defaultTargetPlatform != TargetPlatform.android) return 'none';
    return await _devices.invokeMethod<String>(method, widget.url.origin) ??
        'none';
  }

  Future<void> _offerDevice(String url) async {
    if (_offering ||
        _locked ||
        !_foreground ||
        !url.startsWith('${widget.url.origin}/') ||
        defaultTargetPlatform != TargetPlatform.android) {
      return;
    }
    _offering = true;
    try {
      final ready = await _controller.runJavaScriptReturningResult(
        'location.origin === ${jsonEncode(widget.url.origin)} && window.__authenticated === true',
      );
      if (ready != true || !mounted || _locked || !_foreground) return;
      final status = await _device('enroll');
      if (mounted && (status == 'error' || status == 'expired')) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Не удалось сохранить вход по биометрии'),
          ),
        );
      }
    } on PlatformException {
      // The WebView may have navigated while checking the current page.
    } finally {
      _offering = false;
    }
  }

  final _localAuth = LocalAuthentication();
  final _backgroundTime = Stopwatch();
  bool _bridgeRegistered = false;
  bool _loading = true;
  bool _failed = false;
  bool _foreground = true;
  bool _locked = true;
  bool? _deviceSupported;
  bool _unlocking = false;
  String? _unlockError;
  Uri? _pendingLink;
  bool _openingLink = false;

  @override
  void initState() {
    super.initState();
    _controller = WebViewController();
    _bridge = ShellBridge(_controller, widget.url.origin);
    final state = WidgetsBinding.instance.lifecycleState;
    _foreground = state == null || state == AppLifecycleState.resumed;
    _lifecycle = AppLifecycleListener(onStateChange: _onLifecycleChange);
    _linkSubscription = AppLinks().uriLinkStream.listen(
      _queueLink,
      onError: (Object error) =>
          debugPrint('Could not receive app link: ${error.runtimeType}'),
    );
    if (defaultTargetPlatform == TargetPlatform.android) {
      _pushMessaging = _initializePush();
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _foreground) unawaited(_unlock());
    });
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    unawaited(_linkSubscription.cancel());
    unawaited(_pushSubscription?.cancel());
    super.dispose();
  }

  void _onLifecycleChange(AppLifecycleState state) {
    if (state == AppLifecycleState.hidden ||
        state == AppLifecycleState.paused) {
      _backgroundTime.start();
    }
    if (state != AppLifecycleState.resumed) {
      if (_foreground) setState(() => _foreground = false);
      return;
    }

    final relock =
        !_locked &&
        _deviceSupported == true &&
        _backgroundTime.elapsed >= _lockDelay;
    _backgroundTime
      ..stop()
      ..reset();
    setState(() {
      _foreground = true;
      if (relock) _locked = true;
    });
    if (relock || (_deviceSupported == null && _unlockError == null)) {
      unawaited(_unlock());
    }
    unawaited(_openPendingLink());
    unawaited(_requestPushPermission());
  }

  Future<void> _unlock({bool manual = false}) async {
    if (!_locked || _unlocking || !_foreground) return;
    setState(() {
      _unlocking = true;
      _unlockError = null;
    });
    var unlocked = false;
    String? errorMessage;
    try {
      final supported = _deviceSupported ??= await _localAuth
          .isDeviceSupported();
      if (!mounted) return;
      if (_foreground) {
        final status = await _device(
          manual ? 'forget' : (_started ? 'resume' : 'restore'),
        );
        if (!mounted) return;
        if (status == 'forgotten' || status == 'expired') {
          _controller = WebViewController();
          _bridge = ShellBridge(_controller, widget.url.origin);
          _bridgeRegistered = false;
          _started = false;
          _loading = true;
        }
        _manualLogin = status == 'cancel' || status == 'error';
        if (status == 'error') {
          errorMessage = 'Не удалось восстановить вход. Повторите попытку.';
        } else if (!_manualLogin) {
          unlocked =
              status != 'none' ||
              !supported ||
              await _localAuth.authenticate(localizedReason: 'Unlock 3TLedger');
          if (unlocked && mounted && !_backgroundTime.isRunning) {
            if (!_started) {
              _started = true;
              await _initialize();
            } else if (status != 'none' && status != 'active') {
              await _loadShell();
            }
          }
        }
      }
    } on Exception catch (error) {
      debugPrint('Could not unlock 3TLedger: ${error.runtimeType}');
      errorMessage = 'Could not unlock. Try again.';
    } finally {
      if (mounted) {
        setState(() {
          _unlocking = false;
          _unlockError = errorMessage;
          if (unlocked && !_backgroundTime.isRunning) _locked = false;
        });
        unawaited(_openPendingLink());
        unawaited(_requestPushPermission());
      }
    }
  }

  Future<FirebaseMessaging?> _initializePush() async {
    try {
      await Firebase.initializeApp();
      if (!mounted) return null;
      _pushSubscription = FirebaseMessaging.onMessageOpenedApp.listen(
        _handlePush,
        onError: (Object error) =>
            debugPrint('Could not receive FCM tap: ${error.runtimeType}'),
      );
      final messaging = FirebaseMessaging.instance;
      final initialMessage = await messaging.getInitialMessage();
      if (mounted && initialMessage != null) _handlePush(initialMessage);
      return messaging;
    } on Exception catch (error) {
      debugPrint('Could not initialize FCM: ${error.runtimeType}');
      return null;
    }
  }

  void _handlePush(RemoteMessage message) {
    final Object? value = message.data['url'];
    final uri = value is String ? Uri.tryParse(value) : null;
    if (uri != null) _queueLink(uri);
  }

  Future<void> _requestPushPermission() async {
    if (_pushMessaging == null ||
        _pushPermissionRequested ||
        _locked ||
        !_foreground) {
      return;
    }
    _pushPermissionRequested = true;
    try {
      final messaging = await _pushMessaging;
      if (messaging == null || !mounted) return;
      if (_locked || !_foreground) {
        _pushPermissionRequested = false;
        return;
      }
      final settings = await messaging.requestPermission();
      if (settings.authorizationStatus == AuthorizationStatus.authorized &&
          const bool.fromEnvironment('FCM_LOG_TEST_TOKEN')) {
        // Firebase Console test messages target the FCM registration token.
        // ignore: deprecated_member_use
        final token = await messaging.getToken();
        if (token != null) debugPrint('FCM test token: $token');
      }
    } on Exception catch (error) {
      debugPrint('Could not enable FCM notifications: ${error.runtimeType}');
    }
  }

  void _queueLink(Uri uri) {
    if (uri.scheme != 'https' ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty ||
        uri.origin != widget.url.origin ||
        !uri.path.startsWith('/open/')) {
      return;
    }
    final target = uri.path.substring('/open'.length);
    if (!RegExp(
      r'^/(?:(?:accounts|transactions|income|expenses|transfers|categories|statistics|budget-planning|profile(?:/[a-z-]+)?|about)/?)?$',
    ).hasMatch(target)) {
      return;
    }
    _pendingLink = uri.replace(path: target);
    unawaited(_openPendingLink());
  }

  Future<void> _openPendingLink() async {
    final link = _pendingLink;
    if (link == null ||
        _openingLink ||
        _loading ||
        _failed ||
        _locked ||
        !_foreground) {
      return;
    }

    _openingLink = true;
    var opened = false;
    try {
      final result = await _controller.runJavaScriptReturningResult('''
        (() => {
          if (location.origin !== ${jsonEncode(widget.url.origin)} || window.__authenticated !== true) return false;
          window.location.assign(${jsonEncode(link.toString())});
          return true;
        })()
      ''');
      opened = result == true || result == 'true';
    } on Exception catch (error) {
      debugPrint('Could not open Shell link: ${error.runtimeType}');
    } finally {
      _openingLink = false;
    }
    if (!mounted) return;
    if (opened && identical(link, _pendingLink)) _pendingLink = null;
    if (_pendingLink != null && !identical(link, _pendingLink)) {
      unawaited(_openPendingLink());
    }
  }

  Future<void> _initialize() async {
    try {
      await _controller.setJavaScriptMode(JavaScriptMode.unrestricted);
      if (!_bridgeRegistered) {
        await _bridge.register();
        _bridgeRegistered = true;
      }
      await _controller.setNavigationDelegate(
        NavigationDelegate(
          onNavigationRequest: _navigate,
          onPageStarted: (_) {
            _bridge.reset();
            if (mounted) setState(() => _loading = true);
          },
          onPageFinished: (url) {
            unawaited(_offerDevice(url));
            if (mounted) {
              setState(() => _loading = false);
              unawaited(_bridge.connect());
              unawaited(_openPendingLink());
            }
          },
          onWebResourceError: (error) {
            if (error.isForMainFrame == true) _showLoadError();
          },
        ),
      );
      if (mounted) await _loadShell();
    } on Exception {
      _showLoadError();
    }
  }

  Future<void> _loadShell() async {
    setState(() {
      _failed = false;
      _loading = true;
    });
    try {
      await _controller.loadRequest(widget.url);
    } on Exception {
      _showLoadError();
    }
  }

  void _showLoadError() {
    if (!mounted) return;
    setState(() {
      _failed = true;
      _loading = false;
    });
  }

  Future<NavigationDecision> _navigate(NavigationRequest request) async {
    if (!request.isMainFrame) return NavigationDecision.navigate;
    final url = Uri.tryParse(request.url);
    if (url == null || url.userInfo.isNotEmpty) {
      return NavigationDecision.prevent;
    }
    if (url.scheme == 'https' &&
        url.host.isNotEmpty &&
        widget.trustedOrigins.contains(url.origin)) {
      return NavigationDecision.navigate;
    }
    if ({'http', 'https', 'mailto', 'tel'}.contains(url.scheme)) {
      try {
        if (await launchUrl(url, mode: LaunchMode.externalApplication)) {
          return NavigationDecision.prevent;
        }
      } on Exception {
        // The platform may have no application registered for this link.
      }
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not open the external link.')),
        );
      }
    }
    return NavigationDecision.prevent;
  }

  Future<void> _goBack() async {
    if (_locked || !_foreground) {
      if (!_unlocking) await SystemNavigator.pop();
      return;
    }
    try {
      if (await _controller.canGoBack()) {
        await _controller.goBack();
      } else {
        await SystemNavigator.pop();
      }
    } on Exception {
      _showLoadError();
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: defaultTargetPlatform != TargetPlatform.android,
    onPopInvokedWithResult: (didPop, _) {
      if (!didPop && defaultTargetPlatform == TargetPlatform.android) {
        unawaited(_goBack());
      }
    },
    child: Scaffold(
      body: SafeArea(
        child: Stack(
          fit: StackFit.expand,
          children: [
            Visibility(
              visible: _foreground && !_locked,
              maintainState: true,
              child: WebViewWidget(
                key: ObjectKey(_controller),
                controller: _controller,
              ),
            ),
            if (_foreground && !_locked && _loading && !_failed)
              const Align(
                alignment: Alignment.topCenter,
                child: LinearProgressIndicator(),
              ),
            if (_foreground && !_locked && _failed)
              ColoredBox(
                color: Theme.of(context).colorScheme.surface,
                child: Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Text('Could not load 3TLedger.'),
                      TextButton(
                        onPressed: _initialize,
                        child: const Text('Retry'),
                      ),
                    ],
                  ),
                ),
              ),
            if (_foreground && _locked)
              Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Text('3TLedger is locked'),
                    if (_unlocking)
                      const CircularProgressIndicator()
                    else ...[
                      if (_unlockError case final String message) Text(message),
                      TextButton(
                        onPressed: _unlock,
                        child: const Text('Unlock'),
                      ),
                      if (_manualLogin)
                        TextButton(
                          onPressed: () => _unlock(manual: true),
                          child: const Text(
                            'Забыть устройство и войти по паролю',
                          ),
                        ),
                    ],
                  ],
                ),
              ),
          ],
        ),
      ),
    ),
  );
}
