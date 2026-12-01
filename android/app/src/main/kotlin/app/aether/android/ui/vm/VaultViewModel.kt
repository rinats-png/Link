package app.aether.android.ui.vm

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.aether.android.data.AetherRepository
import app.aether.android.data.KindsOnPhone
import app.aether.android.data.SearchHit
import app.aether.android.data.ServerEvent
import app.aether.android.data.VaultEntry
import app.aether.android.data.desktopOnlyNotice
import app.aether.android.data.displayName
import app.aether.android.net.ApiException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class VaultState(
    val tree: VaultEntry? = null,
    val expanded: Set<String> = emptySet(),
    /** Folder that "Neu" creates in; the vault root is "". */
    val current: String = "",
    val query: String = "",
    /** null: no search running or shown. */
    val hits: List<SearchHit>? = null,
    val searching: Boolean = false,
    val loading: Boolean = true,
    val error: String? = null,
    val notice: String? = null,
) {
    val currentName: String get() = if (current.isEmpty()) tree?.name ?: "Vault" else current.substringAfterLast('/')
}

/** One visible line of the tree. */
data class TreeRow(val entry: VaultEntry, val depth: Int, val expanded: Boolean)

fun treeRows(root: VaultEntry, expanded: Set<String>): List<TreeRow> {
    val out = mutableListOf<TreeRow>()
    fun walk(e: VaultEntry, depth: Int) {
        for (c in e.children.orEmpty()) {
            val open = c.kind == "folder" && c.path in expanded
            out += TreeRow(c, depth, open)
            if (open) walk(c, depth + 1)
        }
    }
    walk(root, 0)
    return out
}

const val MsgEmptyName = "Der Name darf nicht leer sein."
const val MsgBadName = "Der Name darf kein / oder \\ enthalten."

private fun parentOf(path: String) = path.substringBeforeLast('/', "")

/** The vault tree, search, and the changes of one entry (create, rename, delete). Errors are the server's German texts. */
class VaultViewModel(private val repo: AetherRepository, private val debounceMs: Long = 300) : ViewModel() {
    private val _state = MutableStateFlow(VaultState())
    val state: StateFlow<VaultState> = _state.asStateFlow()
    private var searchJob: Job? = null

    init {
        viewModelScope.launch {
            repo.events.collect { e ->
                when (e) {
                    is ServerEvent.Hello, is ServerEvent.VaultChanged, is ServerEvent.VaultMoved -> refresh()
                    else -> Unit
                }
            }
        }
        refresh()
    }

    fun refresh() {
        viewModelScope.launch {
            try {
                val tree = repo.tree()
                _state.update { s ->
                    // A folder that vanished (deleted or moved on the laptop) cannot stay the target.
                    val folders = folderPaths(tree)
                    s.copy(tree = tree, loading = false, error = null, current = if (s.current in folders) s.current else "", expanded = s.expanded.filter { it in folders }.toSet())
                }
            } catch (e: ApiException) {
                _state.update { it.copy(loading = false, error = e.message) }
            }
        }
    }

    private fun folderPaths(root: VaultEntry): Set<String> {
        val out = mutableSetOf("")
        fun walk(e: VaultEntry) {
            for (c in e.children.orEmpty()) if (c.kind == "folder") {
                out += c.path
                walk(c)
            }
        }
        walk(root)
        return out
    }

    /** Tapping a folder opens or closes it and makes it the target of "Neu". */
    fun toggle(folder: VaultEntry) {
        _state.update { s ->
            val expanded = if (folder.path in s.expanded) s.expanded - folder.path else s.expanded + folder.path
            s.copy(expanded = expanded, current = folder.path, notice = null)
        }
    }

    fun onQuery(q: String) {
        searchJob?.cancel()
        _state.update { it.copy(query = q, notice = null) }
        if (q.isBlank()) {
            _state.update { it.copy(hits = null, searching = false) }
            return
        }
        searchJob = viewModelScope.launch {
            delay(debounceMs)
            _state.update { it.copy(searching = true) }
            try {
                val hits = repo.search(q.trim())
                _state.update { it.copy(hits = hits, searching = false, error = null) }
            } catch (e: ApiException) {
                _state.update { it.copy(searching = false, error = e.message) }
            }
        }
    }

    /** Opens what the phone can open through [go] (path, kind); says so for the rest. */
    fun open(path: String, kind: String, go: (String, String) -> Unit) {
        if (kind in KindsOnPhone) go(path, kind)
        else _state.update { it.copy(notice = desktopOnlyNotice(displayName(path), kind)) }
    }

    /** [onCreated] gets the new entry (a note or chat is opened, a folder is opened in the tree). */
    fun create(kind: String, name: String, onCreated: (VaultEntry) -> Unit = {}) {
        val folder = _state.value.current
        viewModelScope.launch {
            try {
                val entry = repo.create(folder, kind, name.trim().ifEmpty { null })
                if (entry.kind == "folder") _state.update { it.copy(expanded = it.expanded + folder + entry.path, current = entry.path) }
                refresh()
                onCreated(entry)
            } catch (e: ApiException) {
                _state.update { it.copy(error = e.message) }
            }
        }
    }

    fun rename(entry: VaultEntry, newName: String) {
        val name = newName.trim()
        val error = when {
            name.isEmpty() -> MsgEmptyName
            name.contains('/') || name.contains('\\') -> MsgBadName
            else -> null
        }
        if (error != null) {
            _state.update { it.copy(error = error) }
            return
        }
        val ext = if (entry.kind == "folder") "" else entry.path.substringAfterLast('/').let { f -> f.lastIndexOf('.').takeIf { it > 0 }?.let { f.substring(it) } ?: "" }
        val base = if (ext.isNotEmpty() && name.endsWith(ext, ignoreCase = true)) name.dropLast(ext.length).trim() else name
        if (base.isEmpty()) {
            _state.update { it.copy(error = MsgEmptyName) }
            return
        }
        val parent = parentOf(entry.path)
        val to = (if (parent.isEmpty()) "" else "$parent/") + base + ext
        if (to == entry.path) return
        viewModelScope.launch {
            try {
                val moved = repo.move(entry.path, to)
                _state.update { s ->
                    fun remap(p: String) = if (p == entry.path || p.startsWith(entry.path + "/")) moved + p.removePrefix(entry.path) else p
                    s.copy(expanded = s.expanded.map(::remap).toSet(), current = remap(s.current), error = null)
                }
                refresh()
            } catch (e: ApiException) {
                _state.update { it.copy(error = e.message) }
            }
        }
    }

    fun delete(entry: VaultEntry) {
        viewModelScope.launch {
            try {
                repo.delete(entry.path)
                _state.update { s ->
                    val gone = { p: String -> p == entry.path || p.startsWith(entry.path + "/") }
                    s.copy(expanded = s.expanded.filterNot(gone).toSet(), current = if (gone(s.current)) parentOf(entry.path) else s.current, error = null)
                }
                refresh()
            } catch (e: ApiException) {
                _state.update { it.copy(error = e.message) }
            }
        }
    }

    fun dismissMessages() = _state.update { it.copy(error = null, notice = null) }
}
