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
) {
    val title: String get() = displayName(path)
    val running: Boolean get() = chat?.messages?.lastOrNull()?.status.let { it == "working" || it == "waiting" }
    val pending: AgentRequest? get() = chat?.pending?.firstOrNull()
}

const val MsgQueued = "Eingereiht: läuft, sobald die aktuelle Antwort fertig ist."

/** One chat: history, live answer from the WebSocket, send, stop, answer requests. */
class ChatViewModel(private val repo: AetherRepository, val path: String) : ViewModel() {
    private val _state = MutableStateFlow(ChatState(path))
    val state: StateFlow<ChatState> = _state.asStateFlow()

    init {
        viewModelScope.launch { repo.connection.collect { c -> _state.update { it.copy(connection = c) } } }
        viewModelScope.launch { repo.events.collect(::onEvent) }
        load()
    }

    fun load() {
        viewModelScope.launch {
            try {
                val chat = repo.chat(path)
                _state.update { it.copy(chat = chat, loading = false, error = null) }
            } catch (e: ApiException) {
                _state.update { it.copy(loading = false, error = e.message) }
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
            is ServerEvent.VaultMoved -> Unit
            else -> Unit
        }
    }

    fun send(text: String, onSent: () -> Unit = {}) {
        val t = text.trim()
        if (t.isEmpty() || _state.value.sending) return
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
        viewModelScope.launch {
            try {
                repo.stop(path)
            } catch (e: ApiException) {
                _state.update { it.copy(error = e.message) }
            }
        }
    }

    /** `decision`: allow, always (only offered when the request names what it would allow), deny. */
    fun answerPermission(requestId: String, decision: String) = answer(requestId, AgentAnswer.Permission(decision))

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
