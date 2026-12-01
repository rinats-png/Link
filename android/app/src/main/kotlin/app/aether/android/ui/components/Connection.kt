package app.aether.android.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import app.aether.android.net.ConnectionState
import app.aether.android.ui.theme.Aether

/** The connection in a few words, with the dot colour. */
@Composable
fun connectionLabel(c: ConnectionState): Pair<String, Color> {
    val p = Aether.palette
    return when (c) {
        ConnectionState.NotPaired -> "Nicht gekoppelt" to p.warn
        ConnectionState.Connecting -> "Verbinde …" to p.text3
        is ConnectionState.Online -> "Verbunden über ${c.route.label}" to p.ok
        is ConnectionState.Offline -> c.message to p.warn
    }
}

@Composable
fun ConnectionStatus(c: ConnectionState, modifier: Modifier = Modifier) {
    val (text, dot) = connectionLabel(c)
    StatusLine(text, dot, modifier)
}
