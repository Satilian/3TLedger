import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/main.dart';

void main() {
  testWidgets('No device sign-in without a configured Shell origin', (
    tester,
  ) async {
    await tester.pumpWidget(const MyApp());
    expect(
      find.text('Set SHELL_URL to the HTTPS address of 3TLedger.'),
      findsOneWidget,
    );
    expect(find.text('Unlock'), findsNothing);
  });
}
