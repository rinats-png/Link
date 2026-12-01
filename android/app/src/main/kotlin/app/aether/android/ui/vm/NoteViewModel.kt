package app.aether.android.ui.vm

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.aether.android.data.AetherRepository
import app.aether.android.data.ServerEvent
import app.aether.android.data.displayName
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
) {
    val title: String get() = displayName(path)
    val dirty: Boolean get() = draft != saved
    val loaded: Boolean get() = !loading && error == null
}

const val MsgConflict = "Die Notiz wurde auf dem Laptop geändert, seit du sie geöffnet hast."

/** Reads a note, edits it as text and saves with `ifMtime`, so a change made on the laptop is never overwritten silently. */
class NoteViewModel(private val repo: AetherRepository, val path: String) : ViewModel() {
    private val _state = MutableStateFlow(NoteState(path))
    val state: StateFlow<NoteState> = _state.asStateFlow()

    /** `mtime` as the laptop gave it; sent back unchanged. */
    private var mtime: Double? = null
    private var leave: (() -> Unit)? = null
    private var conflictMtime: Double? = null

    init {
        viewModelScope.launch {
            repo.events.collect { e ->
                val s = _state.value
                if (e is ServerEvent.VaultChanged && path in e.paths && !s.saving && !s.conflict) {
                    if (s.dirty) _state.update { it.copy(changedOnLaptop = true) } else load(quiet = true)
                }
            }
        }
        load()
    }

    fun load(quiet: Boolean = false) {
        if (!quiet) _state.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            try {
                val f = repo.readFile(path)
                mtime = f.mtime
                _state.update { it.copy(saved = f.content, draft = f.content, loading = false, error = null, conflict = false, changedOnLaptop = false) }
            } catch (e: ApiException) {
                if (!quiet) _state.update { it.copy(loading = false, error = e.message) }
            }
        }
    }

    fun edit(text: String) = _state.update { it.copy(draft = text, justSaved = false) }

    fun setEditing(on: Boolean) = _state.update { it.copy(editing = on) }

    /** Saves the draft. [then] runs after a successful save. */
    fun save(then: (() -> Unit)? = null) = write(mtime, then)

    /** After a conflict: "Trotzdem speichern" writes against the laptop's current mtime, so only a third change stops it. */
    fun overwrite(then: (() -> Unit)? = null) = write(conflictMtime ?: mtime, then)

    private fun write(ifMtime: Double?, then: (() -> Unit)?) {
        val s = _state.value
        if (s.saving || !s.loaded) return
        _state.update { it.copy(saving = true, error = null) }
        val text = s.draft
        viewModelScope.launch {
            try {
                mtime = repo.writeFile(path, text, ifMtime)
                conflictMtime = null
                _state.update { it.copy(saved = text, saving = false, conflict = false, changedOnLaptop = false, justSaved = true) }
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
