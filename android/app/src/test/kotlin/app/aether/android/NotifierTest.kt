package app.aether.android

import android.Manifest
import android.app.Notification
import android.app.NotificationManager
import org.robolectric.RuntimeEnvironment
import app.aether.android.data.ActivityItem
import app.aether.android.data.ServerEvent
import app.aether.android.service.Notifier
import kotlinx.serialization.builtins.ListSerializer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Notifications: catching up after a reconnect, and nothing private on the lock screen. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class NotifierTest {
    private val app = RuntimeEnvironment.getApplication()
    private val nm get() = app.getSystemService(NotificationManager::class.java)

    @Before
    fun allow() = shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)

    private val waiting = StrictJson.decodeFromString(ListSerializer(ActivityItem.serializer()), contractText("activity-waiting"))

    @Test
    fun requestsThatCameWhileAwayAreShownAfterReconnecting() {
        val notifier = Notifier(app)
        val path = waiting.single { it.status == "waiting" }.path
        notifier.onActivity(waiting)
        assertEquals(1, shadowOf(nm).allNotifications.size)
        // Again (another hello): no second one; answered on the laptop: it goes.
        notifier.onActivity(waiting)
        assertEquals(1, shadowOf(nm).allNotifications.size)
        notifier.onActivity(waiting.map { if (it.path == path) it.copy(status = "done", request = null) else it })
        assertEquals(0, shadowOf(nm).allNotifications.size)
    }

    @Test
    fun theLockScreenOnlySeesANeutralVersion() {
        val notifier = Notifier(app)
        notifier.onEvent(ServerEvent.ChatStatus("Geheim/Gehalt.chat", "error", error = "Datei Gehalt.xlsx fehlt"))
        val n = shadowOf(nm).allNotifications.single()
        assertEquals(Notification.VISIBILITY_PRIVATE, n.visibility)
        val public = n.publicVersion!!
        val text = "${public.extras.getCharSequence(Notification.EXTRA_TITLE)} ${public.extras.getCharSequence(Notification.EXTRA_TEXT)}"
        assertFalse(text.contains("Gehalt"))
        assertTrue(text.contains("Aether"))
        notifier.clear()
        assertTrue(shadowOf(nm).allNotifications.isEmpty())
    }
}
