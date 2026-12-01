package app.aether.android

import androidx.datastore.preferences.core.PreferenceDataStoreFactory
import app.aether.android.data.ActivityItem
import app.aether.android.data.AetherRepository
import app.aether.android.data.AgentAnswer
import app.aether.android.data.ChatFile
import app.aether.android.data.FileContent
import app.aether.android.data.KeyCipher
import app.aether.android.data.Laptop
import app.aether.android.data.PairingStore
import app.aether.android.data.ProviderInfo
import app.aether.android.data.RemoteInfo
import app.aether.android.data.SearchHit
import app.aether.android.data.SendResult
import app.aether.android.data.ServerEvent
import app.aether.android.data.Settings
import app.aether.android.data.VaultEntry
import app.aether.android.data.WaitingFlow
import app.aether.android.net.ApiException
import app.aether.android.net.ConnectionState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.nio.file.Files
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** AES-GCM like the Keystore cipher, with an in-memory key (the JVM has no Android Keystore). */
class TestCipher : KeyCipher {
    private var key: SecretKey? = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    var destroyed = false

    override fun encrypt(plain: ByteArray): ByteArray {
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key ?: error("destroyed")) }
        return c.iv + c.doFinal(plain)
    }

    override fun decrypt(sealed: ByteArray): ByteArray {
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key ?: error("destroyed"), GCMParameterSpec(128, sealed, 0, 12)) }
        return c.doFinal(sealed, 12, sealed.size - 12)
    }

    override fun destroy() {
        key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        destroyed = true
    }
}

fun tempDir(): File = Files.createTempDirectory("aether-test").toFile().apply { deleteOnExit() }

fun tempStore(scope: CoroutineScope, cipher: KeyCipher = TestCipher(), dir: File = tempDir()): PairingStore =
    PairingStore(PreferenceDataStoreFactory.create(scope = scope) { File(dir, "pairing.preferences_pb") }, cipher)

val StrictJson = Json { ignoreUnknownKeys = false; explicitNulls = false }

fun contractText(name: String): String =
    requireNotNull(object {}.javaClass.getResource("/contract/$name.json")) { "contract/$name.json fehlt" }.readText()

/** Everything in memory; tests set the answers and push events. */
open class FakeRepository : AetherRepository {
    override val connection = MutableStateFlow<ConnectionState>(ConnectionState.Online("192.168.1.20", app.aether.android.net.Route.Wlan))
    override val events = MutableSharedFlow<ServerEvent>(extraBufferCapacity = 64)
    override val laptop = MutableStateFlow<Laptop?>(Laptop("Studio", listOf("192.168.1.20"), 4518, "5f".repeat(32)))
    override val keepAlive = MutableStateFlow(false)

    var activityItems = emptyList<ActivityItem>()
    var flows = emptyList<WaitingFlow>()
    val chats = HashMap<String, ChatFile>()
    val sent = mutableListOf<Pair<String, String>>()
    val answers = mutableListOf<Triple<String, String, AgentAnswer>>()
    var stopped = mutableListOf<String>()
    var sendResult = SendResult(messageId = "m-new")
    var failWith: ApiException? = null
    var created = 0

    /** The vault as the laptop has it. [files] hold content and mtime; a write with a stale `ifMtime` answers 409 like the server. */
    var root = VaultEntry("", "Vault", "folder", 0.0, 0, emptyList())
    val files = HashMap<String, FileContent>()
    var hits = emptyList<SearchHit>()
    val writes = mutableListOf<Triple<String, String, Double?>>()
    val createdEntries = mutableListOf<Triple<String, String, String?>>()
    val moves = mutableListOf<Pair<String, String>>()
    val deleted = mutableListOf<String>()
    var failWrite: ApiException? = null

    private fun check() = failWith?.let { throw it }

    override suspend fun reconnect() = Unit
    override suspend fun tree(): VaultEntry { check(); return root }
    override suspend fun readFile(path: String): FileContent { check(); return files[path] ?: throw ApiException(404, "Nicht gefunden") }
    override suspend fun writeFile(path: String, content: String, ifMtime: Double?): Double {
        check()
        failWrite?.let { throw it }
        val current = files[path]
        if (ifMtime != null && current != null && ifMtime != current.mtime) throw ApiException(409, "Datei wurde inzwischen geändert", mtime = current.mtime)
        writes += Triple(path, content, ifMtime)
        val mtime = (current?.mtime ?: 0.0) + 1.5
        files[path] = FileContent(path, content, mtime)
        return mtime
    }
    override suspend fun create(folder: String, kind: String, name: String?): VaultEntry {
        check()
        created++
        createdEntries += Triple(folder, kind, name)
        val ext = mapOf("chat" to ".chat", "note" to ".md", "folder" to "")[kind] ?: ""
        val base = name ?: when (kind) { "chat" -> "Neuer Chat"; "note" -> "Neue Notiz"; else -> "Neuer Ordner" }
        val entry = VaultEntry((if (folder.isEmpty()) "" else "$folder/") + base + ext, base, kind, 0.0, 0, if (kind == "folder") emptyList() else null)
        fun walk(e: VaultEntry): VaultEntry = if (e.path == folder) e.copy(children = e.children.orEmpty() + entry) else e.copy(children = e.children?.map(::walk))
        root = walk(root)
        return entry
    }
    override suspend fun move(from: String, to: String): String {
        check()
        moves += from to to
        fun remap(p: String) = if (p == from || p.startsWith("$from/")) to + p.removePrefix(from) else p
        fun walk(e: VaultEntry): VaultEntry {
            val path = remap(e.path)
            val name = if (path == e.path) e.name else if (e.kind == "folder") path.substringAfterLast('/') else path.substringAfterLast('/').substringBeforeLast('.')
            return e.copy(path = path, name = name, children = e.children?.map(::walk))
        }
        root = walk(root)
        return to
    }
    override suspend fun delete(path: String): String {
        check()
        deleted += path
        fun walk(e: VaultEntry): VaultEntry = e.copy(children = e.children?.filter { it.path != path }?.map(::walk))
        root = walk(root)
        return "t"
    }
    override suspend fun search(query: String, limit: Int): List<SearchHit> { check(); return hits }
    override suspend fun chat(path: String): ChatFile { check(); return chats[path] ?: throw ApiException(404, "Nicht gefunden") }
    override suspend fun send(path: String, text: String, model: String?): SendResult { check(); sent += path to text; return sendResult }
    override suspend fun stop(path: String) { stopped += path }
    override suspend fun answer(path: String, requestId: String, answer: AgentAnswer) { check(); answers += Triple(path, requestId, answer) }
    override suspend fun activity(): List<ActivityItem> { check(); return activityItems }
    override suspend fun waitingFlows(): List<WaitingFlow> { check(); return flows }
    override suspend fun providers() = emptyList<ProviderInfo>()
    override suspend fun settings(): Settings = StrictJson.decodeFromString(Settings.serializer(), contractText("settings"))
    override suspend fun putSettings(patch: JsonObject) = settings()
    override suspend fun remoteInfo(): RemoteInfo = StrictJson.decodeFromString(RemoteInfo.serializer(), contractText("remote-info"))
    var unpairConfirmed = true
    override suspend fun unpair(): Boolean { laptop.value = null; return unpairConfirmed }
    override suspend fun setKeepAlive(on: Boolean) { keepAlive.value = on }
}

/**
 * Declares the Compose test host activity to Robolectric. The debug variant gets it from ui-test-manifest; the release
 * unit-test APK carries the app's own manifest only, so the release tests need it registered by hand.
 */
class ComposeHostActivity : org.junit.rules.ExternalResource() {
    override fun before() {
        val app = org.robolectric.RuntimeEnvironment.getApplication()
        val info = android.content.pm.ActivityInfo().apply {
            name = androidx.activity.ComponentActivity::class.java.name
            packageName = app.packageName
            applicationInfo = app.applicationInfo
            exported = true
        }
        org.robolectric.Shadows.shadowOf(app.packageManager).addOrUpdateActivity(info)
    }
}
