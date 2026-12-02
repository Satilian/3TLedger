import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:webview_flutter/webview_flutter.dart';

class ShellBridge {
  ShellBridge(this._controller, this._origin);

  static const _channel = 'LedgerNativeBridge';
  static const _version = 1;

  final WebViewController _controller;
  final String _origin;
  String? _token;

  Future<void> register() => _controller.addJavaScriptChannel(
    _channel,
    onMessageReceived: (message) => unawaited(_receive(message.message)),
  );

  void reset() => _token = null;

  Future<void> connect() async {
    try {
      if (!_isShell(await _controller.currentUrl())) return;
    } on Exception catch (error) {
      debugPrint('Could not read mobile bridge origin: ${error.runtimeType}');
      return;
    }

    final random = Random.secure();
    final token = base64UrlEncode(
      List.generate(24, (_) => random.nextInt(256)),
    );
    _token = token;
    await _runScript('''
      if (window === window.top && location.origin === ${jsonEncode(_origin)}) {
        window.ledgerMobileBridge = Object.freeze({
          token: ${jsonEncode(token)},
          send: (request) => window.$_channel.postMessage(JSON.stringify(request)),
        });
        window.dispatchEvent(new Event('ledger:mobile-bridge-ready'));
      }
    ''');
  }

  bool _isShell(String? url) {
    final uri = url == null ? null : Uri.tryParse(url);
    return uri != null &&
        uri.scheme == 'https' &&
        uri.host.isNotEmpty &&
        uri.origin == _origin;
  }

  Future<void> _receive(String raw) async {
    if (raw.length > 2048) return;

    final Object? request;
    try {
      request = jsonDecode(raw);
    } on FormatException {
      return;
    }
    final token = _token;
    if (token == null ||
        request is! Map<String, dynamic> ||
        request['token'] != token) {
      return;
    }
    final id = request['id'];
    if (id is! String || !RegExp(r'^[0-9]{1,10}$').hasMatch(id)) return;

    final Map<String, Object> response = {'id': id, 'version': _version};
    if (request['version'] is! int || request['version'] != _version) {
      response['error'] = 'unsupported_version';
    } else if (request['method'] != 'getCapabilities') {
      response['error'] = 'unknown_method';
    } else if (request['params'] != null) {
      response['error'] = 'invalid_params';
    } else {
      response['result'] = {
        'methods': ['getCapabilities'],
      };
    }

    try {
      if (!_isShell(await _controller.currentUrl()) || token != _token) return;
      await _controller.runJavaScript('''
        if (window === window.top && location.origin === ${jsonEncode(_origin)} &&
            window.ledgerMobileBridge?.token === ${jsonEncode(token)}) {
          window.dispatchEvent(new CustomEvent('ledger:mobile-bridge-response', {
            detail: ${jsonEncode(response)},
          }));
        }
      ''');
    } on Exception catch (error) {
      debugPrint(
        'Could not deliver mobile bridge response: ${error.runtimeType}',
      );
    }
  }

  Future<void> _runScript(String script) async {
    try {
      await _controller.runJavaScript(script);
    } on Exception catch (error) {
      debugPrint(
        'Could not evaluate mobile bridge script: ${error.runtimeType}',
      );
    }
  }
}
