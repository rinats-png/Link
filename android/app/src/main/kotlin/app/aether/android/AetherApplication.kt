package app.aether.android

import android.app.Application
import android.content.Context
import androidx.datastore.preferences.preferencesDataStore
import app.aether.android.data.AetherRepository
import app.aether.android.data.KeystoreCipher
import app.aether.android.data.PairingStore
import app.aether.android.data.RemoteRepository
import app.aether.android.net.Connection
import app.aether.android.net.EventSocket
import app.aether.android.pair.Pairer
import app.aether.android.pair.PairingService
import app.aether.android.data.ServerEvent
import app.aether.android.service.KeepAliveService
import app.aether.android.service.Notifier
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient

private val Context.pairingData by preferencesDataStore(name = "pairing")

/** The app's single instances, wired by hand. */
class AppGraph(private val context: Context) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val http = OkHttpClient()
    val store = PairingStore(context.pairingData, KeystoreCipher())
    val connection = Connection(store, scope, http)
    val socket = EventSocket(connection, scope)
    val repo: AetherRepository = RemoteRepository(store, connection, socket)
    val pairer: PairingService = Pairer(store, http)
    val notifier = Notifier(context)

    init {
        scope.launch {
            socket.events.collect { e ->
                notifier.onEvent(e)
                if (e is ServerEvent.Hello) launch { runCatching { repo.activity() }.onSuccess(notifier::onActivity) }
            }
        }
        // Unpaired (here or by the laptop): no notification of the old laptop stays, the background service ends.
        scope.launch {
            store.pairing.map { it != null }.distinctUntilChanged().drop(1).collect { paired ->
                if (!paired) {
                    notifier.clear()
                    KeepAliveService.stop(context)
                }
            }
        }
    }
}

class AetherApplication : Application() {
    val graph by lazy { AppGraph(this) }

    override fun onCreate() {
        super.onCreate()
        // Keeps the last crash on the phone (never sent anywhere) so the next start can show it.
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            runCatching { crashFile(this).writeText(error.stackTraceToString().take(8_000)) }
            previous?.uncaughtException(thread, error)
        }
    }
}

fun crashFile(context: Context) = java.io.File(context.filesDir, "last-crash.txt")

val Context.aetherGraph: AppGraph get() = (applicationContext as AetherApplication).graph
