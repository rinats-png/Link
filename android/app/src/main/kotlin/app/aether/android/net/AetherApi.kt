package app.aether.android.net

import app.aether.android.data.AetherJson
import app.aether.android.data.ActivityItem
import app.aether.android.data.AgentAnswer
import app.aether.android.data.AnswerRequest
import app.aether.android.data.ApiError
import app.aether.android.data.ChatFile
import app.aether.android.data.CreateRequest
import app.aether.android.data.FileContent
import app.aether.android.data.MoveRequest
import app.aether.android.data.MtimeResult
import app.aether.android.data.PairRequest
import app.aether.android.data.PathRequest
import app.aether.android.data.PathResult
import app.aether.android.data.ProviderInfo
import app.aether.android.data.RemoteInfo
import app.aether.android.data.RemotePairResult
import app.aether.android.data.SearchHit
import app.aether.android.data.SendRequest
import app.aether.android.data.SendResult
import app.aether.android.data.Settings
import app.aether.android.data.TrashResult
import app.aether.android.data.VaultEntry
import app.aether.android.data.WaitingFlow
import app.aether.android.data.WriteRequest
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonObject
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** The server answered with an error status. [message] is the server's German text, meant to be shown. */
class ApiException(val status: Int, message: String, val unpaired: Boolean = false, val mtime: Double? = null) : Exception(message)

private val JsonType = "application/json".toMediaType()

/** Runs the call on OkHttp's dispatcher; cancelling the coroutine cancels the call. */
suspend fun Call.await(): Response = suspendCancellableCoroutine { cont ->
    enqueue(object : Callback {
        override fun onResponse(call: Call, response: Response) = cont.resume(response) { _, _, _ -> response.close() }
        override fun onFailure(call: Call, e: IOException) = cont.resumeWithException(e)
    })
    cont.invokeOnCancellation { runCatching { cancel() } }
}

/**
 * The REST routes of docs/ANDROID-API.md against one address. [key] is the device key (Bearer); null only for pairing.
 * Network failures surface as [IOException], error answers as [ApiException].
 */
class AetherApi(private val client: OkHttpClient, val baseUrl: String, private val key: String?) {
    private val json = AetherJson

    private fun url(path: String, vararg query: Pair<String, String>): HttpUrl =
        "$baseUrl$path".toHttpUrl().newBuilder().apply { for ((k, v) in query) addQueryParameter(k, v) }.build()

    private suspend fun <T> exchange(
        method: String,
        url: HttpUrl,
        body: String?,
        out: KSerializer<T>,
        accept: (Int) -> Boolean = { it == 200 },
    ): T {
        val request = Request.Builder().url(url).apply {
            if (key != null) header("Authorization", "Bearer $key")
            method(method, body?.toRequestBody(JsonType))
        }.build()
        client.newCall(request).await().use { res ->
            val text = res.body.string()
            if (!accept(res.code)) {
                val err = runCatching { json.decodeFromString(ApiError.serializer(), text) }.getOrNull()
                throw ApiException(res.code, err?.error ?: "Der Laptop antwortet mit Fehler ${res.code}.", err?.pair == true, err?.mtime)
            }
            return json.decodeFromString(out, text)
        }
    }

    private suspend fun <T> get(path: String, out: KSerializer<T>, vararg query: Pair<String, String>) =
        exchange("GET", url(path, *query), null, out)

    private suspend inline fun <reified B, T> request(method: String, path: String, body: B, out: KSerializer<T>, noinline accept: (Int) -> Boolean = { it == 200 }) =
        exchange(method, url(path), json.encodeToString(kotlinx.serialization.serializer<B>(), body), out, accept)

    suspend fun pair(code: String): RemotePairResult = request("POST", "/api/remote/pair", PairRequest(code, client = "android"), RemotePairResult.serializer())
    suspend fun remoteInfo(): RemoteInfo = get("/api/remote", RemoteInfo.serializer())

    /** `DELETE /api/remote/device/self`: the laptop forgets this device. Any 2xx counts, the body does not matter. */
    suspend fun unpairSelf() {
        val request = Request.Builder().url(url("/api/remote/device/self")).delete()
            .apply { if (key != null) header("Authorization", "Bearer $key") }.build()
        client.newCall(request).await().use { res ->
            if (!res.isSuccessful) {
                val err = runCatching { json.decodeFromString(ApiError.serializer(), res.body.string()) }.getOrNull()
                throw ApiException(res.code, err?.error ?: "Der Laptop antwortet mit Fehler ${res.code}.", err?.pair == true)
            }
        }
    }

    suspend fun tree(): VaultEntry = get("/api/vault/tree", VaultEntry.serializer())
    suspend fun readFile(path: String): FileContent = get("/api/vault/file", FileContent.serializer(), "path" to path)
    suspend fun writeFile(path: String, content: String, ifMtime: Double?): Double =
        request("PUT", "/api/vault/file", WriteRequest(path, content, ifMtime), MtimeResult.serializer()).mtime
    suspend fun create(folder: String, kind: String, name: String?): VaultEntry =
        request("POST", "/api/vault/create", CreateRequest(folder, kind, name), VaultEntry.serializer())
    suspend fun move(from: String, to: String): String = request("POST", "/api/vault/move", MoveRequest(from, to), PathResult.serializer()).path
    suspend fun delete(path: String): String = exchange("DELETE", url("/api/vault/file", "path" to path), null, TrashResult.serializer()).trashId
    suspend fun search(q: String, limit: Int): List<SearchHit> =
        get("/api/search", ListSerializer(SearchHit.serializer()), "q" to q, "limit" to limit.toString())

    suspend fun chat(path: String): ChatFile = get("/api/chats/get", ChatFile.serializer(), "path" to path)
    /** 409 with `{ queued: true, id }` is no error: the message waits until the running turn ends. */
    suspend fun send(path: String, text: String, model: String? = null): SendResult =
        request("POST", "/api/chats/send", SendRequest(path, text, model), SendResult.serializer()) { it == 200 || it == 409 }.also {
            if (it.messageId == null && it.queued != true) throw ApiException(409, "Der Chat ist beschäftigt.")
        }
    suspend fun stop(path: String) { request("POST", "/api/chats/stop", PathRequest(path), JsonObject.serializer()) }
    suspend fun answer(path: String, requestId: String, answer: AgentAnswer) {
        request("POST", "/api/chats/answer", AnswerRequest(path, requestId, answer), JsonObject.serializer())
    }

    suspend fun activity(): List<ActivityItem> = get("/api/activity", ListSerializer(ActivityItem.serializer()))
    suspend fun waitingFlows(): List<WaitingFlow> = get("/api/flows/waiting/all", ListSerializer(WaitingFlow.serializer()))
    suspend fun providers(): List<ProviderInfo> = get("/api/providers", ListSerializer(ProviderInfo.serializer()))
    suspend fun settings(): Settings = get("/api/settings", Settings.serializer())
    /** `patch` is a `Partial<Settings>`; fields a device may not change answer 403. */
    suspend fun putSettings(patch: JsonObject): Settings = request("PUT", "/api/settings", patch, Settings.serializer())
}
