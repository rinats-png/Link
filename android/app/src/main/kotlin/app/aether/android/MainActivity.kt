package app.aether.android

import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.fragment.app.FragmentActivity
import app.aether.android.service.KeepAliveService
import app.aether.android.ui.components.BiometricGuard
import app.aether.android.service.Notifier
import app.aether.android.ui.theme.AetherTheme
import app.aether.android.ui.theme.DefaultPaletteId
import app.aether.android.ui.theme.paletteById
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch

/** A FragmentActivity because the biometric prompt for confirming permissions needs one. */
class MainActivity : FragmentActivity() {
    /** Chat to open, from a tapped notification. */
    private val openChat = MutableStateFlow<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val graph = aetherGraph
        val store = ThemeStore(applicationContext)
        val guard = BiometricGuard(this)
        if (savedInstanceState == null) openChat.value = intent.getStringExtra(Notifier.ExtraChat)
        if (savedInstanceState == null) showLastCrash()
        setContent {
            val id by store.paletteId.collectAsStateWithLifecycle(DefaultPaletteId)
            val chat by openChat.collectAsStateWithLifecycle()
            val scope = rememberCoroutineScope()
            AetherTheme(paletteById(id)) {
                AetherApp(
                    paletteId = id,
                    onPalette = { scope.launch { store.setPalette(it) } },
                    repo = graph.repo,
                    pairer = graph.pairer,
                    notifier = graph.notifier,
                    takeNotice = { graph.connection.notice.value.also { graph.connection.notice.value = null } },
                    openChat = chat,
                    onChatOpened = { openChat.value = null },
                    guard = guard,
                )
            }
        }
        // "Verbunden bleiben" follows the stored switch (started from here, while the app is in the foreground).
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                combine(graph.store.keepAlive, graph.store.pairing) { on, p -> on && p != null }.distinctUntilChanged().collect { on ->
                    if (on) KeepAliveService.start(this@MainActivity) else KeepAliveService.stop(this@MainActivity)
                }
            }
        }
    }

    private fun showLastCrash() {
        val file = crashFile(this)
        val text = runCatching { file.readText() }.getOrNull() ?: return
        file.delete()
        AlertDialog.Builder(this)
            .setTitle("Aether ist abgestürzt")
            .setMessage("Kopiere den Bericht und schick ihn an den Entwickler.\n\n" + text.take(1_500))
            .setPositiveButton("Bericht kopieren") { _, _ ->
                getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Aether-Absturz", text))
            }
            .setNegativeButton("Schließen", null)
            .show()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.getStringExtra(Notifier.ExtraChat)?.let { openChat.value = it }
    }

    override fun onStart() {
        super.onStart()
        aetherGraph.socket.acquire()
        aetherGraph.notifier.foreground = true
    }

    override fun onStop() {
        aetherGraph.notifier.foreground = false
        aetherGraph.socket.release()
        super.onStop()
    }
}
