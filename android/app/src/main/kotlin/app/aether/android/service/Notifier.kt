package app.aether.android.service

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.aether.android.MainActivity
import app.aether.android.R
import app.aether.android.data.ActivityItem
import app.aether.android.data.ServerEvent
import app.aether.android.data.displayName

/**
 * Turns WebSocket events into notifications: a request ("Rückfrage") and a finished answer. Events only arrive while
 * the socket runs, i.e. while the app is visible or the keep-alive service holds it – so without the service there
 * are notifications only with the app open. Nothing is shown for the chat that is on screen. After a (re)connect
 * [onActivity] catches up on requests that came while the socket was away. On the lock screen only a neutral
 * public version shows (no chat names, no error texts).
 */
class Notifier(private val context: Context) {
    /** The chat on screen while the app is in the foreground; it gets no notifications. */
    @Volatile var visibleChat: String? = null
    @Volatile var foreground = false

    /** Chats with a request notification, so catching up does not repeat one. */
    private val asking = java.util.Collections.synchronizedSet(HashSet<String>())

    init {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannels(
            listOf(
                NotificationChannel(ChannelRequests, "Rückfragen", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Ein Agent wartet auf deine Antwort."
                },
                NotificationChannel(ChannelAnswers, "Fertige Antworten", NotificationManager.IMPORTANCE_DEFAULT).apply {
                    description = "Ein Agent ist mit seiner Antwort fertig."
                },
                NotificationChannel(ChannelConnection, "Verbunden bleiben", NotificationManager.IMPORTANCE_MIN).apply {
                    description = "Hält die Verbindung zum Laptop im Hintergrund."
                    setShowBadge(false)
                },
            ),
        )
    }

    fun onEvent(e: ServerEvent) {
        if (e !is ServerEvent.ChatStatus || (foreground && e.path == visibleChat)) return
        when (e.status) {
            "waiting" -> request(e.path)
            "done" -> { asking -= e.path; post(e.path, ChannelAnswers, "Antwort fertig", displayName(e.path)) }
            "error" -> { asking -= e.path; post(e.path, ChannelAnswers, "Antwort mit Fehler", e.error ?: displayName(e.path)) }
        }
    }

    /** The laptop's activity after a (re)connect: requests not yet shown appear, answered ones disappear. */
    fun onActivity(items: List<ActivityItem>) {
        val waiting = items.filter { it.status == "waiting" }.map { it.path }.toSet()
        for (path in asking.toList() - waiting) {
            asking -= path
            NotificationManagerCompat.from(context).cancel(path, IdChat)
        }
        for (path in waiting) if (path !in asking && !(foreground && path == visibleChat)) request(path)
    }

    /** Unpaired: nothing from the old laptop stays on screen. */
    fun clear() {
        asking.clear()
        NotificationManagerCompat.from(context).cancelAll()
    }

    private fun request(path: String) {
        asking += path
        post(path, ChannelRequests, "Rückfrage in ${displayName(path)}", "Ein Agent wartet auf deine Antwort.")
    }

    private fun allowed() = Build.VERSION.SDK_INT < 33 ||
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun post(path: String, channel: String, title: String, text: String) {
        if (!allowed()) return
        val public = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_launcher_monochrome)
            .setContentTitle("Aether")
            .setContentText(if (channel == ChannelRequests) "Neue Rückfrage" else "Neue Antwort")
            .build()
        val n = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_launcher_monochrome)
            .setContentTitle(title)
            .setContentText(text)
            .setAutoCancel(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(public)
            .setContentIntent(openChat(context, path))
            .setCategory(if (channel == ChannelRequests) NotificationCompat.CATEGORY_MESSAGE else NotificationCompat.CATEGORY_STATUS)
            .build()
        try {
            // One notification per chat: a newer state replaces the older one.
            NotificationManagerCompat.from(context).notify(path, IdChat, n)
        } catch (_: SecurityException) {
        }
    }

    companion object {
        const val ChannelRequests = "requests"
        const val ChannelAnswers = "answers"
        const val ChannelConnection = "connection"
        const val ExtraChat = "app.aether.android.CHAT"
        private const val IdChat = 2

        fun openChat(context: Context, path: String?): PendingIntent {
            val intent = Intent(context, MainActivity::class.java)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .apply { if (path != null) putExtra(ExtraChat, path) }
            return PendingIntent.getActivity(context, path?.hashCode() ?: 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
    }
}
