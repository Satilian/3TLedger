package sx.root.threetledger

import android.os.Build
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterFragmentActivity() {
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val devices = if (Build.VERSION.SDK_INT >= 30) DeviceLogin(this) else null
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "ledger/device")
            .setMethodCallHandler { call, result ->
                if (devices == null) result.success("none")
                else devices.handle(call.method, call.arguments as String, result)
            }
    }
}
