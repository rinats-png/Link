package app.aether.android.ui.vm

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.aether.android.data.AetherRepository
import app.aether.android.data.ServerEvent
import app.aether.android.data.displayName
import app.aether.android.data.isGone
import app.aether.android.data.movedPath
import app.aether.android.net.ApiException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class NoteState(
    val path: String,
    /** What the laptop has (as last read or written). */
    val saved: String = "",
    val draft: String = "",
    val editing: Boolean = false,
    val loading: Boolean = true,
    val saving: Boolean = false,
    /** The file changed on the laptop since [NoteViewModel] read it: the choice "Neu laden" / "Trotzdem speichern". */
    val conflict: Boolean = false,
    /** Set when the laptop changed the file while there are unsaved edits (the save will meet a conflict). */
    val changedOnLaptop: Boolean = false,
    /** The leave question is showing. */
    val askLeave: Boolean = false,
    val error: String? = null,
    val justSaved: Boolean = false,
    /** The file is gone on the laptop. Saving does not silently create it again; only [NoteViewModel.recreate] does. */
    val deleted: Boolean = false,
) {
    val title: String get() = displayName(path)
    val dirty: Boolean get() = draft != saved
    val loaded: Boolean get() = !loading && error == null
}

const val MsgConflict = "Die Notiz wurde auf dem Laptop geändert, seit du sie geöffnet hast."

/**
 * Reads a note, edits it as text and saves with `ifMtime`, so a change made on the laptop is never overwritten silently.
 * Follows a rename on the laptop; a note deleted there is not brought back by saving.
 */
class NoteViewModel(private val repo: AetherRepository, initialPath: String) : ViewModel() {
    private val _state = MutableStateFlow(NoteState(initialPath))
    val state: StateFlow<NoteState> = _state.asStateFlow()

    /** The note's current path; changes when it is renamed or moved on the laptop. */
    var path: String = initialPath
        private set

    /** `mtime` as the laptop gave it; sent back unchanged. */
    private var mtime: Double? = null
    private var leave: (() -> Unit)? = null
    private var conflictMtime: Double? = null

    init {
        viewModelScope.launch {
            repo.events.collect { e ->
                val s = _state.value
                when (e) {
                    is ServerEvent.VaultChanged -> if (path in e.paths && !s.saving && !s.conflict) changed()
                    is ServerEvent.VaultMoved -> movedPath(path, e.from, e.to)?.let { to ->
                        path = to
                        // A `vault.changed` for the old name may have come first and read as "deleted".
                        _state.update { it.copy(path = to) }
                        changed()
                    }
                    is ServerEvent.VaultDeleted -> if (isGone(path, e.path)) _state.update { it.copy(deleted = true) }
                    else -> Unit
                }
            }
        }
        load()
    }

    /** The laptop changed the file: take it over, or only note it while there are edits; a 404 means it is gone. */
    private fun changed() {
        viewModelScope.launch {
            val f = try {
                repo.readFile(path)
            } catch (e: ApiException) {
                if (e.status == 404) _state.update { it.copy(deleted = true) }
                return@launch
            }
            if (_state.value.dirty) _state.update { it.copy(changedOnLaptop = true, deleted = false) }
            else {
                mtime = f.mtime
                _state.update { it.copy(saved = f.content, draft = f.content, error = null, conflict = false, changedOnLaptop = false, deleted = false) }
            }
        }
    }

    fun load(quiet: Boolean = false) {
        if (!quiet) _state.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            try {
                val f = repo.readFile(path)
                mtime = f.mtime
                _state.update { it.copy(saved = f.content, draft = f.content, loading = false, error = null, conflict = false, changedOnLaptop = false, deleted = false) }
            } catch (e: ApiException) {
                if (e.status == 404 && mtime != null) _state.update { it.copy(loading = false, deleted = true) }
                else if (!quiet) _state.update { it.copy(loading = false, error = e.message) }
            }
        }
    }

    fun edit(text: String) = _state.update { it.copy(draft = text, justSaved = false) }

    fun setEditing(on: Boolean) = _state.update { it.copy(editing = on) }

    /** Saves the draft. [then] runs after a successful save. */
    fun save(then: (() -> Unit)? = null) = write(mtime, then)

    /** After a conflict: "Trotzdem speichern" writes against the laptop's current mtime, so only a third change stops it. */
    fun overwrite(then: (() -> Unit)? = null) = write(conflictMtime ?: mtime, then)

    /** "Neu anlegen" for a note deleted on the laptop: writes the draft to its path again, on purpose. */
    fun recreate() {
        if (_state.value.deleted) write(null, null, recreate = true)
    }

    private fun write(ifMtime: Double?, then: (() -> Unit)?, recreate: Boolean = false) {
        val s = _state.value
        if (s.saving || !s.loaded || (s.deleted && !recreate)) return
        _state.update { it.copy(saving = true, error = null) }
        val text = s.draft
        viewModelScope.launch {
            try {
                // The server would create a missing file despite `ifMtime`: check first, so a note deleted on the laptop
                // comes back only by "Neu anlegen".
                if (!recreate && !exists()) {
                    _state.update { it.copy(saving = false, deleted = true) }
                    return@launch
                }
                mtime = repo.writeFile(path, text, ifMtime)
                conflictMtime = null
                _state.update { it.copy(saved = text, saving = false, conflict = false, changedOnLaptop = false, justSaved = true, deleted = false) }
                then?.invoke()
            } catch (e: ApiException) {
                if (e.status == 409) {
                    conflictMtime = e.mtime
                    _state.update { it.copy(saving = false, conflict = true, error = null) }
                } else {
                    _state.update { it.copy(saving = false, error = e.message) }
                }
            }
        }
    }

    private suspend fun exists(): Boolean = try {
        repo.readFile(path)
        true
    } catch (e: ApiException) {
        if (e.status == 404) false else throw e
    }

    /** "Neu laden" after a conflict: throws the edits away and takes the laptop's version. */
    fun reload() {
        conflictMtime = null
        load()
    }

    /** Back button: asks first when there are unsaved edits. */
    fun requestLeave(go: () -> Unit) {
        if (!_state.value.dirty) go()
        else {
            leave = go
            _state.update { it.copy(askLeave = true) }
        }
    }

    fun saveAndLeave() {
        val go = leave
        _state.update { it.copy(askLeave = false) }
        save { go?.invoke() }
        // On a conflict the edits stay and the conflict choice shows; the leave waits.
    }

    fun discardAndLeave() {
        val go = leave
        leave = null
        _state.update { it.copy(askLeave = false, draft = it.saved) }
        go?.invoke()
    }

    fun stay() {
        leave = null
        _state.update { it.copy(askLeave = false) }
    }
}
