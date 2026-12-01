package app.aether.android.ui.vm

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.aether.android.data.AetherRepository
import app.aether.android.data.Laptop
import app.aether.android.net.ConnectionState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class SettingsState(
    val laptop: Laptop? = null,
    val connection: ConnectionState = ConnectionState.Connecting,
    val keepAlive: Boolean = false,
    val error: String? = null,
    /** The laptop is being asked to forget this phone. */
    val unpairing: Boolean = false,
)

/** Fingerprint for people: the first and last 8 hex digits in groups of four ("5F5F 5F5F … 5F5F 5F5F"). */
fun shortFingerprint(hex: String): String {
    val h = hex.uppercase()
    if (h.length <= 16) return h.chunked(4).joinToString(" ")
    return h.take(8).chunked(4).joinToString(" ") + " … " + h.takeLast(8).chunked(4).joinToString(" ")
}

class SettingsViewModel(private val repo: AetherRepository) : ViewModel() {
    private val _state = MutableStateFlow(SettingsState())
    val state: StateFlow<SettingsState> = _state.asStateFlow()

    init {
        viewModelScope.launch { repo.laptop.collect { l -> _state.update { it.copy(laptop = l) } } }
        viewModelScope.launch { repo.connection.collect { c -> _state.update { it.copy(connection = c) } } }
        viewModelScope.launch { repo.keepAlive.collect { k -> _state.update { it.copy(keepAlive = k) } } }
    }

    fun setKeepAlive(on: Boolean) {
        viewModelScope.launch {
            try {
                repo.setKeepAlive(on)
            } catch (e: Exception) {
                _state.update { it.copy(error = "Das ließ sich nicht speichern.") }
            }
        }
    }

    /**
     * Signs off at the laptop and forgets it here (also when the laptop cannot be asked); the app then shows pairing,
     * with a note whether the laptop removed the phone from its device list.
     */
    fun unpair() {
        if (_state.value.unpairing) return
        _state.update { it.copy(unpairing = true, error = null) }
        viewModelScope.launch {
            try {
                repo.unpair()
            } finally {
                _state.update { it.copy(unpairing = false) }
            }
        }
    }
}
