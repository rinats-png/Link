package app.aether.android.ui.vm

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.aether.android.data.AetherRepository
import app.aether.android.data.CanvasItem
import app.aether.android.data.CanvasOverview
import app.aether.android.data.KindsOnPhone
import app.aether.android.data.ServerEvent
import app.aether.android.data.canvasOverview
import app.aether.android.data.desktopOnlyNotice
import app.aether.android.data.MsgDeletedOnLaptop
import app.aether.android.data.displayName
import app.aether.android.data.isGone
import app.aether.android.data.movedPath
import app.aether.android.data.parseCanvas
import app.aether.android.net.ApiException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class CanvasState(
    val path: String,
    val overview: CanvasOverview? = null,
    /** Flow group id → what waits for the user there. */
    val waiting: Map<String, List<String>> = emptyMap(),
    val loading: Boolean = true,
    val error: String? = null,
    val notice: String? = null,
) {
    val title: String get() = displayName(path)
}

/**
 * A canvas as a list of its elements. Waiting flows of this canvas (from "Braucht dich") show at their frame.
 * Follows a rename on the laptop; a canvas deleted there says so.
 */
class CanvasViewModel(private val repo: AetherRepository, initialPath: String) : ViewModel() {
    private val _state = MutableStateFlow(CanvasState(initialPath))
    val state: StateFlow<CanvasState> = _state.asStateFlow()

    /** The canvas's current path; changes when it is renamed or moved on the laptop. */
    var path: String = initialPath
        private set

    init {
        viewModelScope.launch {
            repo.events.collect { e ->
                when (e) {
                    is ServerEvent.VaultChanged -> if (path in e.paths) load(quiet = true)
                    is ServerEvent.FlowWaiting -> if (e.canvas == path) load(quiet = true)
                    is ServerEvent.Hello -> load(quiet = true)
                    is ServerEvent.VaultMoved -> movedPath(path, e.from, e.to)?.let { to ->
                        path = to
                        _state.update { it.copy(path = to) }
                        load(quiet = true)
                    }
                    is ServerEvent.VaultDeleted -> if (isGone(path, e.path)) _state.update { it.copy(overview = null, error = MsgDeletedOnLaptop, loading = false) }
                    else -> Unit
                }
            }
        }
        load()
    }

    fun load(quiet: Boolean = false) {
        if (!quiet) _state.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            try {
                val overview = canvasOverview(parseCanvas(repo.readFile(path).content))
                val waiting = runCatching { repo.waitingFlows() }.getOrDefault(emptyList())
                    .filter { it.canvas == path }.associate { f -> f.groupId to f.items.map { it.text } }
                _state.update { it.copy(overview = overview, waiting = waiting, loading = false, error = null) }
            } catch (e: ApiException) {
                if (e.status == 404) _state.update { it.copy(overview = null, loading = false, error = MsgDeletedOnLaptop) }
                else if (!quiet) _state.update { it.copy(loading = false, error = e.message) }
            } catch (e: kotlinx.serialization.SerializationException) {
                if (!quiet) _state.update { it.copy(loading = false, error = "Die Canvas-Datei lässt sich nicht lesen.") }
            }
        }
    }

    fun open(item: CanvasItem, go: (String, String) -> Unit) {
        val p = item.path ?: return
        if (item.kind in KindsOnPhone) go(p, item.kind)
        else _state.update { it.copy(notice = desktopOnlyNotice(item.title, item.kind)) }
    }
}
