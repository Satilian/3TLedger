import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';

import 'shell_bridge.dart';

void main() => runApp(const MyApp());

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
  late final WebViewController _controller;
  late final ShellBridge _bridge;
  bool _bridgeRegistered = false;
  bool _loading = true;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _controller = WebViewController();
    _bridge = ShellBridge(_controller, widget.url.origin);
    unawaited(_initialize());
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
          onPageFinished: (_) {
            if (mounted) {
              setState(() => _loading = false);
              unawaited(_bridge.connect());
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
            WebViewWidget(controller: _controller),
            if (_loading && !_failed)
              const Align(
                alignment: Alignment.topCenter,
                child: LinearProgressIndicator(),
              ),
            if (_failed)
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
          ],
        ),
      ),
    ),
  );
}
