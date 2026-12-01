package app.aether.android.service

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import app.aether.android.R
import app.aether.android.aetherGraph
import app.aether.android.net.ConnectionState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

/**
 * "Verbunden bleiben": keeps the event socket open while the app is closed, so requests and finished answers arrive as
 * notifications. Foreground service of type remoteMessaging (it relays the laptop's messages), with a silent,
 * permanent notification that shows the connection.
 */
class KeepAliveService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    override fun onCreate() {
        super.onCreate()
        val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING else 0
        ServiceCompat.startForeground(this, IdOngoing, notification("Verbinde …"), type)
        val graph = aetherGraph
        graph.socket.acquire()
        scope.launch {
            graph.connection.state.collect { c ->
                val text = when (c) {
                    is ConnectionState.Online -> "Verbunden über ${c.route.label}"
                    is ConnectionState.Offline -> c.message
                    ConnectionState.NotPaired -> "Nicht gekoppelt"
                    ConnectionState.Connecting -> "Verbinde …"
                }
                getSystemService(android.app.NotificationManager::class.java).notify(IdOngoing, notification(text))
            }
        }
        // The laptop dropped this phone, or it was unpaired here: nothing left to stay connected to.
        scope.launch { graph.store.pairing.first { it == null }; stopSelf() }
    }

    private fun notification(text: String) = NotificationCompat.Builder(this, Notifier.ChannelConnection)
        .setSmallIcon(R.drawable.ic_launcher_monochrome)
        .setContentTitle("Aether bleibt verbunden")
        .setContentText(text)
        .setOngoing(true)
        .setSilent(true)
        .setPriority(NotificationCompat.PRIORITY_MIN)
        .setContentIntent(Notifier.openChat(this, null))
        .build()

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onDestroy() {
        aetherGraph.socket.release()
        scope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val IdOngoing = 1

        fun start(context: Context) = androidx.core.content.ContextCompat.startForegroundService(context, Intent(context, KeepAliveService::class.java))
        fun stop(context: Context) = context.stopService(Intent(context, KeepAliveService::class.java))
    }
}
