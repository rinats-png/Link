@file:OptIn(ExperimentalSerializationApi::class)

package app.aether.android.data

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.contentOrNull

/*
 * Mirrors of shared/types.ts as far as the app reads them (docs/ANDROID-API.md). Field names and optionality follow the
 * TypeScript types; the contract test decodes every example the server writes with a strict Json, so a renamed or new
 * field fails there. At run time the app is lenient ([AetherJson]) so a newer server does not break it.
 */

/** Lenient: unknown fields are ignored, defaults are not sent. */
val AetherJson = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = false
}

// ───────────── Vault ─────────────

@Serializable
data class VaultEntry(
    val path: String,
    val name: String,
    val kind: String,
    /** Milliseconds, with a fraction (the file system's mtimeMs); send it back unchanged as `ifMtime`. */
    val mtime: Double,
    val size: Long,
    val children: List<VaultEntry>? = null,
    val project: ProjectLink? = null,
)

@Serializable
data class ProjectLink(val folder: String, val workdir: String, val color: String? = null)

@Serializable
data class FileContent(val path: String, val content: String, val mtime: Double)

@Serializable
data class MtimeResult(val mtime: Double)

@Serializable
data class PathResult(val path: String)

@Serializable
data class TrashResult(val trashId: String)

@Serializable
data class SearchHit(
    val path: String,
    val kind: String,
    val folder: String? = null,
    val messageId: String? = null,
    val line: Int? = null,
    val snippet: String,
)

// ───────────── Chats ─────────────

@Serializable
data class ChatStep(
    val id: String,
    val kind: String,
    val label: String,
    val detail: String? = null,
    val output: String? = null,
    val ok: Boolean? = null,
    val at: Long,
    val endedAt: Long? = null,
)

@Serializable
data class TurnUsage(
    val inputTokens: Long,
    val outputTokens: Long,
    val cacheReadTokens: Long? = null,
    val costUsd: Double? = null,
    val model: String? = null,
)

@Serializable
data class FileChange(val path: String, val status: String, val added: Int, val removed: Int)

@Serializable
data class TurnChanges(
    val checkpoint: String? = null,
    val files: List<FileChange>,
    val undone: Boolean? = null,
    val skipped: String? = null,
)

@Serializable
data class Attachment(val path: String, val name: String, val kind: String, val vault: Boolean? = null)

@Serializable
data class Via(val kind: String, val from: String)

@Serializable
data class ChatMessage(
    val id: String,
    val role: String,
    val text: String,
    val steps: List<ChatStep>? = null,
    val status: String? = null,
    val startedAt: Long? = null,
    val endedAt: Long? = null,
    val error: String? = null,
    val via: Via? = null,
    val attachments: List<Attachment>? = null,
    val usage: TurnUsage? = null,
    val changes: TurnChanges? = null,
)

@Serializable
data class Worktree(val path: String, val branch: String, val repo: String)

@Serializable
data class QueuedMessage(val id: String, val text: String, val at: Long)

@Serializable
data class ChatFile(
    val version: Int,
    val id: String,
    val provider: String,
    val model: String? = null,
    val permission: String,
    val sessionId: String? = null,
    val assistant: Boolean? = null,
    val icon: String? = null,
    val instructions: String? = null,
    val effort: String? = null,
    val worktree: Worktree? = null,
    val pending: List<AgentRequest>? = null,
    val queue: List<QueuedMessage>? = null,
    val clearedAt: Long? = null,
    val messages: List<ChatMessage>,
    val createdAt: Long,
    val updatedAt: Long,
)

@Serializable
data class QuestionOption(val label: String, val description: String? = null)

@Serializable
data class AgentQuestion(
    val question: String,
    val header: String? = null,
    val options: List<QuestionOption>,
    val multiSelect: Boolean? = null,
)

/** What an agent waits for. */
@Serializable
@JsonClassDiscriminator("kind")
sealed interface AgentRequest {
    val id: String
    val at: Long

    /** `always` says what "Immer erlauben" would allow for good; without it the server offers no "always". */
    @Serializable
    @SerialName("permission")
    data class Permission(
        override val id: String,
        val tool: String,
        val summary: String,
        val detail: String? = null,
        val always: String? = null,
        override val at: Long,
    ) : AgentRequest

    @Serializable
    @SerialName("question")
    data class Question(override val id: String, val questions: List<AgentQuestion>, override val at: Long) : AgentRequest
}

@Serializable
@JsonClassDiscriminator("kind")
sealed interface AgentAnswer {
    @Serializable
    @SerialName("permission")
    data class Permission(val decision: String, val note: String? = null) : AgentAnswer

    /** Per question the chosen labels. */
    @Serializable
    @SerialName("question")
    data class Question(val answers: List<List<String>>) : AgentAnswer
}

/** `POST /api/chats/send`: `{ messageId }`, or (409) `{ queued: true, id }` when the chat is already working. */
@Serializable
data class SendResult(val messageId: String? = null, val queued: Boolean? = null, val id: String? = null)

@Serializable
class EmptyResult

@Serializable
data class ProviderModel(val id: String, val label: String)

@Serializable
data class ProviderInfo(
    val id: String,
    val name: String,
    val available: Boolean,
    val hint: String? = null,
    val models: List<ProviderModel>,
    val defaultModel: String? = null,
    val efforts: List<String>? = null,
)

@Serializable
data class ActivityItem(
    val path: String,
    val name: String,
    val provider: String,
    val status: String,
    val since: Long,
    val line: String? = null,
    val request: AgentRequest? = null,
)

// ───────────── Flows ─────────────

@Serializable
data class Position(val name: String, val text: String)

@Serializable
data class FlowWaitingItem(
    val id: String,
    val kind: String,
    val text: String,
    val preview: String? = null,
    val edgeId: String? = null,
    val nodeId: String? = null,
    val runId: String? = null,
    val options: List<String>? = null,
    val positions: List<Position>? = null,
    val accept: String? = null,
    val at: Long,
)

@Serializable
data class WaitingFlow(val canvas: String, val groupId: String, val name: String, val items: List<FlowWaitingItem>)

// ───────────── Settings, remote ─────────────

@Serializable
data class ModelRouting(val heavy: String, val medium: String, val light: String, val planner: String)

@Serializable
data class PaletteChoice(val id: String, val hue: Double? = null, val chroma: Double? = null)

@Serializable
data class Settings(
    val theme: String,
    val accent: String,
    val defaultProvider: String,
    val defaultModel: String? = null,
    val defaultPermission: String,
    val maxConcurrentAgents: Int,
    val routing: ModelRouting,
    val notifications: Boolean,
    val editor: String? = null,
    val palette: PaletteChoice? = null,
)

@Serializable
data class RemoteAddress(val ip: String, val tailscale: Boolean)

@Serializable
data class RemoteHttps(val port: Int, val urls: List<String>, val fingerprint: String)

@Serializable
data class RemoteDevice(val id: String, val name: String, val created: Long, val lastSeen: Long)

@Serializable
data class RemoteInfo(
    val enabled: Boolean,
    val urls: List<String>,
    val code: String? = null,
    val codeExpiresAt: Long? = null,
    val devices: List<RemoteDevice>? = null,
    val problems: List<String>? = null,
    val addresses: List<RemoteAddress>? = null,
    val https: RemoteHttps? = null,
    val appPairUrl: String? = null,
)

@Serializable
data class PairRequest(val code: String, val client: String)

@Serializable
data class RemotePairResult(val ok: Boolean, val key: String? = null)

/** Every error answer: `{ error, … }`. `pair: true` means "this device is not paired (any more)". */
@Serializable
data class ApiError(val error: String, val pair: Boolean? = null, val mtime: Double? = null)

@Serializable
data class CreateRequest(val folder: String, val kind: String, val name: String? = null)

@Serializable
data class WriteRequest(val path: String, val content: String, val ifMtime: Double? = null)

@Serializable
data class MoveRequest(val from: String, val to: String)

@Serializable
data class SendRequest(val path: String, val text: String, val model: String? = null)

@Serializable
data class PathRequest(val path: String)

@Serializable
data class AnswerRequest(val path: String, val requestId: String, val answer: AgentAnswer)

// ───────────── WebSocket ─────────────

/** `ServerEvent` as far as the app uses it. Other types ([parseEvent] returns null) are ignored. */
@Serializable
@JsonClassDiscriminator("type")
sealed interface ServerEvent {
    @Serializable @SerialName("hello")
    data class Hello(val version: String) : ServerEvent

    @Serializable @SerialName("vault.changed")
    data class VaultChanged(val paths: List<String>) : ServerEvent

    @Serializable @SerialName("vault.moved")
    data class VaultMoved(val from: String, val to: String) : ServerEvent

    /** Not sent by every server version; a 404 after `vault.changed` means the same. */
    @Serializable @SerialName("vault.deleted")
    data class VaultDeleted(val path: String) : ServerEvent

    @Serializable @SerialName("chat.updated")
    data class ChatUpdated(val path: String, val chat: ChatFile) : ServerEvent

    @Serializable @SerialName("chat.delta")
    data class ChatDelta(val path: String, val messageId: String, val text: String) : ServerEvent

    @Serializable @SerialName("chat.step")
    data class ChatStepAdded(val path: String, val messageId: String, val step: ChatStep) : ServerEvent

    @Serializable @SerialName("chat.step.update")
    data class ChatStepUpdated(val path: String, val messageId: String, val step: ChatStep) : ServerEvent

    @Serializable @SerialName("chat.status")
    data class ChatStatus(val path: String, val status: String, val messageId: String? = null, val error: String? = null) : ServerEvent

    @Serializable @SerialName("activity")
    data class Activity(val items: List<ActivityItem>) : ServerEvent

    @Serializable @SerialName("settings.changed")
    data class SettingsChanged(val settings: Settings) : ServerEvent

    @Serializable @SerialName("flow.waiting")
    data class FlowWaiting(val canvas: String, val groupId: String, val items: List<FlowWaitingItem>) : ServerEvent
}

private val knownEvents = setOf(
    "hello", "vault.changed", "vault.moved", "vault.deleted", "chat.updated", "chat.delta", "chat.step", "chat.step.update",
    "chat.status", "activity", "settings.changed", "flow.waiting",
)

/** One WebSocket message; null for types the app does not use or for anything unreadable. */
fun parseEvent(text: String, json: Json = AetherJson): ServerEvent? = runCatching {
    val obj = json.parseToJsonElement(text) as? JsonObject ?: return null
    val type = obj["type"]?.jsonPrimitive?.contentOrNull
    if (type !in knownEvents) return null
    json.decodeFromJsonElement(ServerEvent.serializer(), obj as JsonElement)
}.getOrNull()

/** Where [path] is after `vault.moved` [from] → [to] (the file itself or a folder above it); null when untouched. */
fun movedPath(path: String, from: String, to: String): String? = when {
    path == from -> to
    path.startsWith("$from/") -> to + path.substring(from.length)
    else -> null
}

/** True when `vault.deleted` of [deleted] takes [path] with it. */
fun isGone(path: String, deleted: String) = path == deleted || path.startsWith("$deleted/")

const val MsgDeletedOnLaptop = "Wurde am Laptop gelöscht."

/** Display name of a vault path: last segment without extension. */
fun displayName(path: String): String = path.substringAfterLast('/').substringBeforeLast('.')

// ───────────── Kinds on the phone ─────────────

private val kindByExt = mapOf(
    "chat" to "chat", "md" to "note", "canvas" to "canvas", "html" to "card", "focus" to "focus", "url" to "web",
    "png" to "image", "jpg" to "image", "jpeg" to "image", "gif" to "image", "webp" to "image", "svg" to "image",
)

/** `EntryKind` of a vault path by its extension (mirror of KIND_BY_EXT in shared/types.ts). */
fun kindOfPath(path: String): String {
    val name = path.substringAfterLast('/')
    val dot = name.lastIndexOf('.')
    if (dot <= 0) return "other"
    return kindByExt[name.substring(dot + 1).lowercase()] ?: "other"
}

/** What the phone opens itself; everything else is for the laptop. */
val KindsOnPhone = setOf("chat", "note", "canvas")

fun kindLabel(kind: String): String = when (kind) {
    "folder" -> "Ordner"
    "chat" -> "Chat"
    "note" -> "Notiz"
    "canvas" -> "Canvas"
    "card" -> "Karte"
    "focus" -> "Fokus"
    "web" -> "Web-Seite"
    "image" -> "Bild"
    "text" -> "Text"
    "link" -> "Link"
    else -> "Datei"
}

fun desktopOnlyNotice(name: String, kind: String) = "„$name“ (${kindLabel(kind)}) lässt sich nur am Rechner öffnen."
