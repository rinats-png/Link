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

    private fun check() = failWith?.let { throw it }

    override suspend fun reconnect() = Unit
    override suspend fun tree(): VaultEntry = VaultEntry("", "Vault", "folder", 0.0, 0, emptyList())
    override suspend fun readFile(path: String) = FileContent(path, "", 0.0)
    override suspend fun writeFile(path: String, content: String, ifMtime: Double?) = 1.0
    override suspend fun create(folder: String, kind: String, name: String?): VaultEntry {
        check()
        created++
        return VaultEntry("Neuer Chat.chat", "Neuer Chat", kind, 0.0, 0)
    }
    override suspend fun move(from: String, to: String) = to
    override suspend fun delete(path: String) = "t"
    override suspend fun search(query: String, limit: Int) = emptyList<SearchHit>()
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
    override suspend fun unpair() { laptop.value = null }
    override suspend fun setKeepAlive(on: Boolean) { keepAlive.value = on }
}
