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
import app.aether.android.data.displayName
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

/** A canvas as a list of its elements. Waiting flows of this canvas (from "Braucht dich") show at their frame. */
class CanvasViewModel(private val repo: AetherRepository, val path: String) : ViewModel() {
    private val _state = MutableStateFlow(CanvasState(path))
    val state: StateFlow<CanvasState> = _state.asStateFlow()

    init {
        viewModelScope.launch {
            repo.events.collect { e ->
                when (e) {
                    is ServerEvent.VaultChanged -> if (path in e.paths) load(quiet = true)
                    is ServerEvent.FlowWaiting -> if (e.canvas == path) load(quiet = true)
                    is ServerEvent.Hello -> load(quiet = true)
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
                if (!quiet) _state.update { it.copy(loading = false, error = e.message) }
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
