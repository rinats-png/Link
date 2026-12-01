package app.aether.android.ui.vm

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.aether.android.pair.MsgNotReachable
import app.aether.android.pair.PairException
import app.aether.android.pair.PairUriException
import app.aether.android.pair.PairingService
import app.aether.android.pair.parsePairUri
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class PairState(
    val address: String = "",
    val busy: Boolean = false,
    /** Why the last attempt failed, or why pairing is needed again. */
    val message: String? = null,
    val done: Boolean = false,
)

class PairViewModel(private val service: PairingService, notice: String? = null) : ViewModel() {
    private val _state = MutableStateFlow(PairState(message = notice))
    val state: StateFlow<PairState> = _state.asStateFlow()

    fun onAddress(text: String) = _state.update { it.copy(address = text) }

    /** Pairs with the address in the field. */
    fun submit() = pair(_state.value.address)

    /** Pairs with a scanned QR code. */
    fun pair(text: String) {
        if (_state.value.busy) return
        val info = try {
            parsePairUri(text)
        } catch (e: PairUriException) {
            _state.update { it.copy(message = e.message) }
            return
        }
        _state.update { it.copy(busy = true, message = null) }
        viewModelScope.launch {
            val message = try {
                service.pair(info)
                null
            } catch (e: CancellationException) {
                throw e
            } catch (e: PairException) {
                e.message
            } catch (e: Exception) {
                MsgNotReachable
            }
            _state.update { it.copy(busy = false, message = message, done = message == null) }
        }
    }
}
