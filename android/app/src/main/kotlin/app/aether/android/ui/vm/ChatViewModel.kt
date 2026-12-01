package app.aether.android.ui.vm

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.aether.android.data.AetherRepository
import app.aether.android.data.AgentAnswer
import app.aether.android.data.AgentRequest
import app.aether.android.data.ChatFile
import app.aether.android.data.ChatMessage
import app.aether.android.data.ServerEvent
import app.aether.android.data.displayName
import app.aether.android.data.isGone
import app.aether.android.data.movedPath
import app.aether.android.net.ApiException
import app.aether.android.net.ConnectionState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class ChatState(
    val path: String,
    val chat: ChatFile? = null,
    val connection: ConnectionState = ConnectionState.Connecting,
    val loading: Boolean = true,
    val sending: Boolean = false,
    val answering: Boolean = false,
    val error: String? = null,
    /** A short note, e.g. that a message was queued behind the running answer. */
    val notice: String? = null,
    /** The chat file is gone on the laptop; the history stays readable, nothing can be sent. */
    val deleted: Boolean = false,
    /** No screen lock to confirm with: the app's own question before allowing. */
    val confirm: PendingApproval? = null,
) {
    val title: String get() = displayName(path)
    val running: Boolean get() = chat?.messages?.lastOrNull()?.status.let { it == "working" || it == "waiting" }
    val pending: AgentRequest? get() = chat?.pending?.firstOrNull()
}

const val MsgQueued = "Eingereiht: läuft, sobald die aktuelle Antwort fertig ist."

/** An "allow" waiting for the in-app confirmation; [hint] once per run: a screen lock would make it safer. */
data class PendingApproval(val requestId: String, val decision: String, val hint: Boolean)

/** How the phone's owner confirms an "allow": biometrics or the device PIN ([BiometricGuard]). */
enum class Approval { Confirmed, Cancelled, NoLock }

fun interface ApprovalGuard {
    suspend fun confirm(reason: String): Approval
}

/** Chats whose agent may change files or run commands: an "allow" there needs the owner, not just an unlocked phone. */
private val GuardedPermissions = setOf("edits", "full")

/**
 * One chat: history, live answer from the WebSocket, send, stop, answer requests. Follows a rename on the laptop
 * (`vault.moved`) and says so when the chat was deleted there.
 */
class ChatViewModel(
    private val repo: AetherRepository,
    initialPath: String,
    private val guard: ApprovalGuard = ApprovalGuard { Approval.NoLock },
) : ViewModel() {
    private val _state = MutableStateFlow(ChatState(initialPath))
    val state: StateFlow<ChatState> = _state.asStateFlow()

    /** The chat's current path; changes when it is renamed or moved on the laptop. */
    var path: String = initialPath
        private set

    init {
        viewModelScope.launch { repo.connection.collect { c -> _state.update { it.copy(connection = c) } } }
        viewModelScope.launch { repo.events.collect(::onEvent) }
        load()
    }

    fun load() {
        viewModelScope.launch {
            try {
                val chat = repo.chat(path)
                _state.update { it.copy(chat = chat, loading = false, error = null, deleted = false) }
            } catch (e: ApiException) {
                if (e.status == 404) markDeleted() else _state.update { it.copy(loading = false, error = e.message) }
            }
        }
    }

    private fun markDeleted() = _state.update { it.copy(loading = false, deleted = true, error = null, notice = null, confirm = null) }

    /** The file changed on the laptop: only its existence matters here, the content comes with `chat.updated`. */
    private fun checkExists() {
        viewModelScope.launch {
            try {
                repo.chat(path)
            } catch (e: ApiException) {
                if (e.status == 404) markDeleted()
            }
        }
    }

    private fun updateMessage(id: String, change: (ChatMessage) -> ChatMessage) = _state.update { s ->
        val chat = s.chat ?: return@update s
        if (chat.messages.none { it.id == id }) return@update s
        s.copy(chat = chat.copy(messages = chat.messages.map { if (it.id == id) change(it) else it }))
    }

    internal fun onEvent(e: ServerEvent) {
        when (e) {
            is ServerEvent.Hello -> load()
            is ServerEvent.ChatUpdated -> if (e.path == path) _state.update { it.copy(chat = e.chat, loading = false) }
            is ServerEvent.ChatDelta -> if (e.path == path) {
                if (_state.value.chat?.messages?.any { it.id == e.messageId } == true) updateMessage(e.messageId) { it.copy(text = it.text + e.text) }
                else load()
            }
            is ServerEvent.ChatStepAdded -> if (e.path == path) updateMessage(e.messageId) { it.copy(steps = it.steps.orEmpty() + e.step) }
            is ServerEvent.ChatStepUpdated -> if (e.path == path) updateMessage(e.messageId) { m ->
                m.copy(steps = m.steps.orEmpty().map { if (it.id == e.step.id) e.step else it })
            }
            is ServerEvent.ChatStatus -> if (e.path == path) {
                e.messageId?.let { id -> updateMessage(id) { it.copy(status = e.status, error = e.error ?: it.error) } }
                // A request or the final state may not be in the local copy yet; the full chat is never wrong.
                if (e.status == "waiting" && _state.value.pending == null) load()
                if (e.status == "done" || e.status == "error" || e.status == "stopped") _state.update { it.copy(notice = null) }
            }
            is ServerEvent.VaultMoved -> movedPath(path, e.from, e.to)?.let { to ->
                path = to
                _state.update { it.copy(path = to) }
                load()
            }
            is ServerEvent.VaultDeleted -> if (isGone(path, e.path)) markDeleted()
            is ServerEvent.VaultChanged -> if (path in e.paths) checkExists()
            else -> Unit
        }
    }

    fun send(text: String, onSent: () -> Unit = {}) {
        val t = text.trim()
        if (t.isEmpty() || _state.value.sending || _state.value.deleted) return
        _state.update { it.copy(sending = true, error = null) }
        viewModelScope.launch {
            try {
                val r = repo.send(path, t)
                _state.update { it.copy(notice = if (r.queued == true) MsgQueued else null) }
                onSent()
            } catch (e: ApiException) {
                _state.update { it.copy(error = e.message) }
            } finally {
                _state.update { it.copy(sending = false) }
            }
        }
    }

    fun stop() {
        if (_state.value.deleted) return
        viewModelScope.launch {
            try {
                repo.stop(path)
            } catch (e: ApiException) {
                _state.update { it.copy(error = e.message) }
            }
        }
    }

    /**
     * `decision`: allow, always (only offered when the request names what it would allow), deny. Allowing in a chat
     * with the rights `edits` or `full` asks for biometrics or the device PIN first; denying never does.
     */
    fun answerPermission(requestId: String, decision: String) {
        val s = _state.value
        if (decision == "deny" || s.chat?.permission !in GuardedPermissions) return answer(requestId, AgentAnswer.Permission(decision))
        if (s.answering || s.confirm != null) return
        viewModelScope.launch {
            val reason = (s.pending as? AgentRequest.Permission)?.summary ?: s.title
            when (guard.confirm(reason)) {
                Approval.Confirmed -> answer(requestId, AgentAnswer.Permission(decision))
                Approval.Cancelled -> Unit
                Approval.NoLock -> {
                    _state.update { it.copy(confirm = PendingApproval(requestId, decision, hint = !lockHintShown)) }
                    lockHintShown = true
                }
            }
        }
    }

    /** The in-app confirmation (no screen lock set up) said yes. */
    fun confirmApproval() {
        val c = _state.value.confirm ?: return
        _state.update { it.copy(confirm = null) }
        answer(c.requestId, AgentAnswer.Permission(c.decision))
    }

    fun cancelApproval() = _state.update { it.copy(confirm = null) }

    fun answerQuestion(requestId: String, answers: List<List<String>>) = answer(requestId, AgentAnswer.Question(answers))

    private fun answer(requestId: String, answer: AgentAnswer) {
        if (_state.value.answering) return
        _state.update { it.copy(answering = true, error = null) }
        viewModelScope.launch {
            try {
                repo.answer(path, requestId, answer)
                _state.update { s -> s.copy(chat = s.chat?.let { c -> c.copy(pending = c.pending?.filter { it.id != requestId }) }) }
            } catch (e: ApiException) {
                _state.update { it.copy(error = e.message) }
                load()
            } finally {
                _state.update { it.copy(answering = false) }
            }
        }
    }
}

/** The hint about a screen lock shows once per app run. */
internal var lockHintShown = false
