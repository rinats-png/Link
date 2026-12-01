package app.aether.android.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import app.aether.android.ui.components.AetherBackground
import app.aether.android.ui.components.BottomDock
import app.aether.android.ui.components.Tab
import app.aether.android.ui.theme.AetherSpace

/**
 * Shared screen layout: ground, floating header, scrolling content, optional dock or bottom bar. Floating cards keep
 * [AetherSpace.gap] to the edge and to each other, so the ground shows between them.
 */
@Composable
fun ScreenFrame(
    header: @Composable () -> Unit,
    modifier: Modifier = Modifier,
    dock: Tab? = null,
    onTab: (Tab) -> Unit = {},
    bottomBar: (@Composable () -> Unit)? = null,
    scroll: Boolean = true,
    content: @Composable ColumnScope.() -> Unit,
) {
    AetherBackground(modifier) {
        Column(Modifier.fillMaxSize().imePadding().padding(AetherSpace.gap), verticalArrangement = Arrangement.spacedBy(AetherSpace.gap)) {
            header()
            Column(
                Modifier.weight(1f).fillMaxWidth().then(if (scroll) Modifier.verticalScroll(rememberScrollState()) else Modifier),
                verticalArrangement = Arrangement.spacedBy(AetherSpace.gap),
                content = content,
            )
            if (bottomBar != null) bottomBar()
            if (dock != null) BottomDock(dock, onTab)
        }
    }
}
