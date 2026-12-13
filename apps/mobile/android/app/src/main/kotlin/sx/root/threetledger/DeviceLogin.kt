package sx.root.threetledger

import android.app.Activity
import android.app.AlertDialog
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.CookieManager
import androidx.annotation.RequiresApi
import io.flutter.plugin.common.MethodChannel.Result
import org.json.JSONObject
import java.net.URL
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.spec.MGF1ParameterSpec
import javax.crypto.Cipher
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.net.ssl.HttpsURLConnection

@RequiresApi(30)
class DeviceLogin(private val activity: Activity) {
    @Volatile private var activeSession: String? = null
    @Volatile private var activeUntil = 0L
    private val cookies = CookieManager.getInstance()
    private val prefs = activity.getSharedPreferences("trusted-device", Activity.MODE_PRIVATE)
    private val keys = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private val strong = BiometricManager.Authenticators.BIOMETRIC_STRONG
    private val padding = OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT)

    private fun cipher() = Cipher.getInstance("RSA/ECB/OAEPPadding")

    private fun encrypt(alias: String, data: ByteArray): ByteArray = cipher().run {
        init(Cipher.ENCRYPT_MODE, keys.getCertificate(alias).publicKey, padding)
        doFinal(data)
    }

    private fun generate(alias: String) {
        val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_DECRYPT)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
            .setDigests(KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA1)
            .setUserAuthenticationRequired(true)
            .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
            .setInvalidatedByBiometricEnrollment(true)
            .build()
        KeyPairGenerator.getInstance("RSA", "AndroidKeyStore").apply {
            initialize(spec)
            generateKeyPair()
        }
    }

    private fun forget(origin: String) {
        activeSession = null
        prefs.edit().remove(origin).commit()
        keys.deleteEntry(origin)
    }

    // Only the compiled Shell origin from Flutter reaches this channel.
    // Neither the device credential nor the session cookies cross the JS bridge.
    fun handle(method: String, origin: String, result: Result) {
        try {
            require(URL(origin).protocol == "https")
            val header = cookies.getCookie("$origin/").orEmpty()
            val fields = header.split(';').associate {
                it.trim().substringBefore('=') to it.substringAfter('=')
            }
            val saved = prefs.getString(origin, null)
            if (method == "forget") {
                forget(origin)
                cookies.removeAllCookies {
                    cookies.flush()
                    result.success("forgotten")
                }
                return
            }
            val enroll = method == "enroll" || method == "confirmed"
            if (enroll) {
                if (fields["__Host-ledger-enroll"] != "1" ||
                    activity.getSystemService(BiometricManager::class.java)?.canAuthenticate(strong) != 0
                ) {
                    result.success("none")
                    return
                }
                if (method == "enroll") {
                    forget(origin)
                    AlertDialog.Builder(activity)
                        .setTitle("Включить вход по биометрии?")
                        .setMessage("При следующем входе можно будет использовать биометрию вместо пароля.")
                        .setPositiveButton("Включить") { _, _ -> handle("confirmed", origin, result) }
                        .setNegativeButton("Позже") { _, _ ->
                            cookies.setCookie(origin, "__Host-ledger-enroll=; Secure; HttpOnly; Path=/; Max-Age=0")
                            result.success("cancel")
                        }
                        .setCancelable(false)
                        .show()
                    return
                }
                cookies.setCookie(origin, "__Host-ledger-enroll=; Secure; HttpOnly; Path=/; Max-Age=0")
                generate(origin)
            } else if (saved == null || fields["__Host-ledger-enroll"] == "1") {
                result.success("none")
                return
            }
            val encrypted = if (enroll) encrypt(origin, byteArrayOf(1))
                else Base64.decode(saved, Base64.NO_WRAP)
            val decrypt = cipher().apply {
                init(Cipher.DECRYPT_MODE, keys.getKey(origin, null), padding)
            }
            val prompt = BiometricPrompt.Builder(activity)
                .setTitle(if (enroll) "Включить вход по биометрии?" else "Войти в 3TLedger")
                .setDescription(if (enroll) "Подтвердите, чтобы сохранить вход на этом устройстве."
                    else "Подтвердите вход в приложение.")
                .setAllowedAuthenticators(strong)
                .setNegativeButton(if (enroll) "Позже" else "Отмена", activity.mainExecutor) { _, _ ->
                    result.success("cancel")
                }.build()
            prompt.authenticate(BiometricPrompt.CryptoObject(decrypt), CancellationSignal(),
                activity.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationError(code: Int, message: CharSequence) {
                        result.success("cancel")
                    }
                    override fun onAuthenticationSucceeded(auth: BiometricPrompt.AuthenticationResult) {
                        Thread {
                            try {
                                val plain = auth.cryptoObject!!.cipher!!.doFinal(encrypted)
                                val secret = if (enroll) null else String(plain, Charsets.UTF_8)
                                // Preserve an open form on a short background lock. A cold
                                // launch always validates the grant against Keycloak.
                                val status = if (method == "resume" &&
                                    SystemClock.elapsedRealtime() < activeUntil &&
                                    activeSession != null && activeSession == fields["__Host-ledger-session"] &&
                                    fields.containsKey("__Host-ledger-csrf")
                                ) "active" else exchange(origin, header, fields["__Host-ledger-csrf"], secret)
                                activity.runOnUiThread { result.success(status) }
                            } catch (_: Exception) {
                                activity.runOnUiThread { result.success("error") }
                            }
                        }.start()
                    }
                })
        } catch (_: Exception) {
            result.success("error")
        }
    }

    private fun clearSession(origin: String) {
        for (name in listOf("session", "csrf", "enroll")) {
            cookies.setCookie(origin, "__Host-ledger-$name=; Secure; HttpOnly; Path=/; Max-Age=0")
        }
        cookies.flush()
    }

    private fun exchange(origin: String, header: String, csrf: String?, secret: String?): String {
        val action = if (secret == null) "enroll" else "restore"
        val conn = URL("$origin/api/v1/session/device/$action").openConnection() as HttpsURLConnection
        try {
            conn.instanceFollowRedirects = false
            conn.connectTimeout = 8000
            conn.readTimeout = 16000
            conn.requestMethod = "POST"
            conn.setRequestProperty("Origin", origin)
            conn.setRequestProperty("Cookie", header)
            if (secret != null) conn.setRequestProperty("X-Device-Secret", secret)
            else conn.setRequestProperty("X-CSRF-Token", requireNotNull(csrf))
            if (conn.responseCode == 401) {
                forget(origin)
                if (secret != null) clearSession(origin)
                return "expired"
            }
            check(conn.responseCode == 200)
            val next = JSONObject(conn.inputStream.bufferedReader().use { it.readText() }).getString("secret")
            val sealed = Base64.encodeToString(encrypt(origin, next.toByteArray()), Base64.NO_WRAP)
            check(prefs.edit().putString(origin, sealed).commit())
            conn.headerFields.forEach { (name, values) ->
                if ("Set-Cookie".equals(name, true)) values.forEach { cookies.setCookie(origin, it) }
            }
            cookies.flush()
            activeSession = cookies.getCookie("$origin/").orEmpty().split(';')
                .map { it.trim() }.firstOrNull { it.startsWith("__Host-ledger-session=") }
                ?.substringAfter('=')
            activeUntil = SystemClock.elapsedRealtime() + 11 * 60 * 60 * 1000L
            return "ok"
        } finally {
            conn.disconnect()
        }
    }
}
