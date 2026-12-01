package app.aether.android

import app.aether.android.data.ActivityItem
import app.aether.android.data.AgentRequest
import app.aether.android.data.ApiError
import app.aether.android.data.ChatFile
import app.aether.android.data.EmptyResult
import app.aether.android.data.FileContent
import app.aether.android.data.MtimeResult
import app.aether.android.data.PathResult
import app.aether.android.data.ProviderInfo
import app.aether.android.data.RemoteInfo
import app.aether.android.data.RemotePairResult
import app.aether.android.data.SearchHit
import app.aether.android.data.SendResult
import app.aether.android.data.ServerEvent
import app.aether.android.data.Settings
import app.aether.android.data.VaultEntry
import app.aether.android.data.WaitingFlow
import app.aether.android.data.parseEvent
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Decodes every example the server wrote (tests/android-contract.test.ts) with a strict Json: an unknown field, a
 * missing required one or a wrong type fails here. A new example file without a decoder fails too.
 */
class ContractTest {
    private val decoders: Map<String, KSerializer<*>> = mapOf(
        "activity" to ListSerializer(ActivityItem.serializer()),
        "activity-waiting" to ListSerializer(ActivityItem.serializer()),
        "chats-answer" to EmptyResult.serializer(),
        "chats-get" to ChatFile.serializer(),
        "chats-get-waiting" to ChatFile.serializer(),
        "chats-send" to SendResult.serializer(),
        "chats-stop" to EmptyResult.serializer(),
        "error-bearer-over-http" to ApiError.serializer(),
        "error-forbidden" to ApiError.serializer(),
        "error-unpaired" to ApiError.serializer(),
        "flows-waiting-all" to ListSerializer(WaitingFlow.serializer()),
        "providers" to ListSerializer(ProviderInfo.serializer()),
        "remote-info" to RemoteInfo.serializer(),
        "remote-pair" to RemotePairResult.serializer(),
        "search" to ListSerializer(SearchHit.serializer()),
        "settings" to Settings.serializer(),
        "settings-put" to Settings.serializer(),
        "vault-create" to VaultEntry.serializer(),
        "vault-file" to FileContent.serializer(),
        "vault-file-canvas" to FileContent.serializer(),
        "vault-file-put" to MtimeResult.serializer(),
        "vault-move" to PathResult.serializer(),
        "vault-tree" to VaultEntry.serializer(),
    )

    private fun files(): List<String> {
        val dir = File(requireNotNull(javaClass.getResource("/contract")).toURI())
        return dir.listFiles { f -> f.name.endsWith(".json") }!!.map { it.name.removeSuffix(".json") }.sorted()
    }

    @Test
    fun everyExampleDecodesStrictly() {
        val failures = mutableListOf<String>()
        for (name in files()) {
            val text = contractText(name)
            try {
                if (name.startsWith("event-")) StrictJson.decodeFromString(ServerEvent.serializer(), text)
                else StrictJson.decodeFromString(decoders[name] ?: error("kein Decoder für $name.json"), text)
            } catch (e: Exception) {
                failures += "$name.json: ${e.message?.lineSequence()?.first()}"
            }
        }
        assertTrue("Vertrag passt nicht:\n" + failures.joinToString("\n"), failures.isEmpty())
    }

    @Test
    fun theExamplesCoverWhatTheAppReads() {
        assertTrue(files().size >= 34)
        val waiting = StrictJson.decodeFromString(ChatFile.serializer(), contractText("chats-get-waiting"))
        val q = waiting.pending!!.single() as AgentRequest.Question
        assertEquals(listOf("Schlicht", "Verspielt"), q.questions.single().options.map { it.label })
        val tree = StrictJson.decodeFromString(VaultEntry.serializer(), contractText("vault-tree"))
        assertTrue(tree.children!!.any { it.kind == "folder" && it.children!!.isNotEmpty() })
        val unpaired = StrictJson.decodeFromString(ApiError.serializer(), contractText("error-unpaired"))
        assertEquals(true, unpaired.pair)
        val pair = StrictJson.decodeFromString(RemotePairResult.serializer(), contractText("remote-pair"))
        assertEquals(64, pair.key!!.length)
    }

    @Test
    fun theAppParsesEveryEventExampleAndIgnoresUnknownTypes() {
        for (name in files().filter { it.startsWith("event-") }) assertNotNull(name, parseEvent(contractText(name)))
        val delta = parseEvent(contractText("event-chat-delta")) as ServerEvent.ChatDelta
        assertEquals("Hallo, ", delta.text)
        assertEquals(null, parseEvent("""{"type":"flow.hop","canvas":"a","groupId":"b","edgeId":"c","runId":"d"}"""))
        assertEquals(null, parseEvent("kein json"))
        // A newer server may add fields; the app keeps reading.
        assertNotNull(parseEvent("""{"type":"hello","version":"9","neu":true}"""))
    }
}
