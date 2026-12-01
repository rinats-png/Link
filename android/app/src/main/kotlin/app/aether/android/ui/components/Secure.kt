package app.aether.android.ui.components

import android.app.Activity
import android.os.Build
import android.view.WindowManager
import androidx.activity.compose.LocalActivity
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import app.aether.android.ui.vm.Approval
import app.aether.android.ui.vm.ApprovalGuard
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume

/**
 * Keeps chats, notes and pairing out of the recents thumbnail (Android 13+) and, before that, out of screenshots
 * altogether (FLAG_SECURE). Counted, so switching between two such screens never lets it go in between.
 */
@Composable
fun SecureScreen() {
    val activity = LocalActivity.current ?: return
    DisposableEffect(activity) {
        SecureWindow.acquire(activity)
        onDispose { SecureWindow.release(activity) }
    }
}

private object SecureWindow {
    private var users = 0

    fun acquire(activity: Activity) {
        if (users++ == 0) set(activity, true)
    }

    fun release(activity: Activity) {
        users = (users - 1).coerceAtLeast(0)
        if (users == 0) set(activity, false)
    }

    private fun set(activity: Activity, secure: Boolean) {
        if (Build.VERSION.SDK_INT >= 33) activity.setRecentsScreenshotEnabled(!secure)
        else if (secure) activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
}

/**
 * Confirms an "allow" with biometrics or the device PIN/pattern. Android 9 and 10 do not offer strong biometrics
 * together with the PIN, there the weak class stands in. Without a screen lock: [Approval.NoLock].
 */
class BiometricGuard(private val activity: FragmentActivity) : ApprovalGuard {
    private val authenticators =
        if (Build.VERSION.SDK_INT in 28..29) BIOMETRIC_WEAK or DEVICE_CREDENTIAL else BIOMETRIC_STRONG or DEVICE_CREDENTIAL

    override suspend fun confirm(reason: String): Approval = withContext(Dispatchers.Main) {
        if (BiometricManager.from(activity).canAuthenticate(authenticators) != BiometricManager.BIOMETRIC_SUCCESS) return@withContext Approval.NoLock
        suspendCancellableCoroutine { cont ->
            val prompt = BiometricPrompt(
                activity, ContextCompat.getMainExecutor(activity),
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        if (cont.isActive) cont.resume(Approval.Confirmed)
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        if (cont.isActive) cont.resume(Approval.Cancelled)
                    }
                },
            )
            prompt.authenticate(
                BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Freigabe bestätigen")
                    .setSubtitle(reason.take(120))
                    .setAllowedAuthenticators(authenticators)
                    .build(),
            )
            cont.invokeOnCancellation { prompt.cancelAuthentication() }
        }
    }
}
