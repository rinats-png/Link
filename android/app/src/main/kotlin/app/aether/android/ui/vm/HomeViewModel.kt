package app.aether.android.ui.vm

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.aether.android.data.ActivityItem
import app.aether.android.data.AetherRepository
import app.aether.android.data.AgentRequest
import app.aether.android.data.ServerEvent
import app.aether.android.data.WaitingFlow
import app.aether.android.net.ApiException
import app.aether.android.net.ConnectionState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** One entry of "Braucht dich": a chat that asks, or a flow that waits. [chatPath] / [canvasPath] is what a tap opens. */
data class NeedItem(val key: String, val title: String, val detail: String, val flow: Boolean, val chatPath: String?, val canvasPath: String? = null)

data class HomeState(
    val connection: ConnectionState = ConnectionState.Connecting,
    val laptopName: String? = null,
    val needs: List<NeedItem> = emptyList(),
    val recent: List<ActivityItem> = emptyList(),
    val loaded: Boolean = false,
    val error: String? = null,
    val creating: Boolean = false,
)

/** What a pending request asks, in one line. */
fun AgentRequest.summaryLine(): String = when (this) {
    is AgentRequest.Permission -> "Möchte: $summary"
    is AgentRequest.Question -> questions.firstOrNull()?.question ?: "Hat eine Frage"
}

fun needsOf(activity: List<ActivityItem>, flows: List<WaitingFlow>): List<NeedItem> =
    activity.filter { it.status == "waiting" }.map {
        NeedItem("chat:${it.path}", it.name, it.request?.summaryLine() ?: "Wartet auf dich", flow = false, chatPath = it.path)
    } + flows.flatMap { f ->
        f.items.map { NeedItem("flow:${f.canvas}#${f.groupId}#${it.id}", f.name, it.text, flow = true, chatPath = null, canvasPath = f.canvas) }
    }

class HomeViewModel(private val repo: AetherRepository) : ViewModel() {
    private val _state = MutableStateFlow(HomeState())
    val state: StateFlow<HomeState> = _state.asStateFlow()
    private var activity: List<ActivityItem> = emptyList()
    private var flows: List<WaitingFlow> = emptyList()

    init {
        viewModelScope.launch { repo.connection.collect { c -> _state.update { it.copy(connection = c) } } }
        viewModelScope.launch { repo.laptop.collect { l -> _state.update { it.copy(laptopName = l?.name) } } }
        viewModelScope.launch {
            repo.events.collect { e ->
                when (e) {
                    is ServerEvent.Hello -> refresh()
                    is ServerEvent.Activity -> { activity = e.items; publish() }
                    is ServerEvent.FlowWaiting -> reloadFlows()
                    else -> Unit
                }
            }
        }
        refresh()
    }

    private fun publish() = _state.update {
        it.copy(needs = needsOf(activity, flows), recent = activity.sortedByDescending { a -> a.since }.take(8), loaded = true)
    }

    fun refresh() {
        viewModelScope.launch {
            try {
                activity = repo.activity()
                flows = repo.waitingFlows()
                _state.update { it.copy(error = null) }
                publish()
            } catch (e: ApiException) {
                // Unreachable shows in the connection card; only other errors need their own line.
                if (e.status != 0) _state.update { it.copy(error = e.message) }
            }
        }
    }

    private fun reloadFlows() {
        viewModelScope.launch {
            runCatching { repo.waitingFlows() }.onSuccess { flows = it; publish() }
        }
    }

    fun retry() {
        viewModelScope.launch {
            repo.reconnect()
            refresh()
        }
    }

    /** Creates a chat at the vault root with the laptop's defaults and hands its path on. */
    fun newChat(open: (String) -> Unit) = createAtRoot("chat", open)

    fun newNote(open: (String) -> Unit) = createAtRoot("note", open)

    private fun createAtRoot(kind: String, open: (String) -> Unit) {
        if (_state.value.creating) return
        _state.update { it.copy(creating = true, error = null) }
        viewModelScope.launch {
            try {
                open(repo.create("", kind).path)
            } catch (e: ApiException) {
                _state.update { it.copy(error = e.message) }
            } finally {
                _state.update { it.copy(creating = false) }
            }
        }
    }
}
