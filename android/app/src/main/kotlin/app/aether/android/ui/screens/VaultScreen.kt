package app.aether.android.ui.screens

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import app.aether.android.ui.components.AetherField
import app.aether.android.ui.components.AetherIcons
import app.aether.android.ui.components.EmptyState
import app.aether.android.ui.components.GlassCard
import app.aether.android.ui.components.GlassLevel
import app.aether.android.ui.components.ScreenHeader
import app.aether.android.ui.components.Tab
import app.aether.android.ui.theme.AetherShapes

/** Vault: search and folder tree. Placeholder: empty tree. */
@Composable
fun VaultScreen(onTab: (Tab) -> Unit, modifier: Modifier = Modifier) {
    var query by rememberSaveable { mutableStateOf("") }
    ScreenFrame(header = { ScreenHeader("Vault") }, modifier = modifier, dock = Tab.Vault, onTab = onTab) {
        AetherField(query, { query = it }, "Vault durchsuchen", Modifier.fillMaxWidth(), leading = AetherIcons.Search)
        GlassCard(Modifier.fillMaxWidth(), GlassLevel.Sheet, AetherShapes.lg) {
            EmptyState(
                AetherIcons.Folder, "Vault noch nicht geladen",
                "Sobald dein Laptop verbunden ist, siehst du hier Ordner, Chats, Notizen und Canvases.",
            )
        }
    }
}
