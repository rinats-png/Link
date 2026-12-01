package app.aether.android.ui.vm

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.aether.android.data.AetherRepository
import app.aether.android.data.Laptop
import app.aether.android.net.ApiException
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

    /** Forgets the laptop on this phone; the app then shows pairing (the laptop's device list is only changed there). */
    fun unpair() {
        viewModelScope.launch {
            try {
                repo.unpair()
            } catch (e: ApiException) {
                _state.update { it.copy(error = e.message) }
            }
        }
    }
}
