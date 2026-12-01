package app.aether.android.ui.screens

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.aether.android.ui.components.AetherField
import app.aether.android.ui.components.AetherIcons
import app.aether.android.ui.components.EmptyState
import app.aether.android.ui.components.GlassCard
import app.aether.android.ui.components.GlassLevel
import app.aether.android.ui.components.ScreenHeader
import app.aether.android.ui.components.StatusLine
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace

/** Chat: history, composer. Placeholder: empty history, composer without sending. */
@Composable
fun ChatScreen(onBack: () -> Unit, modifier: Modifier = Modifier) {
    val p = Aether.palette
    var draft by rememberSaveable { mutableStateOf("") }
    ScreenFrame(
        header = { ScreenHeader("Neuer Chat", onBack = onBack, subtitle = { StatusLine("Nicht verbunden", p.warn) }) },
        modifier = modifier,
        scroll = false,
        bottomBar = {
            Row(horizontalArrangement = Arrangement.spacedBy(AetherSpace.s2), verticalAlignment = Alignment.CenterVertically) {
                AetherField(draft, { draft = it }, "Nachricht", Modifier.weight(1f), singleLine = false)
                Box(
                    Modifier.size(48.dp).clip(AetherShapes.sm).background(p.accent)
                        .clickable(role = Role.Button) {}
                        .semantics { contentDescription = "Senden" },
                    contentAlignment = Alignment.Center,
                ) { Icon(AetherIcons.Send, null, Modifier.size(20.dp), tint = p.accentInk) }
            }
        },
    ) {
        GlassCard(Modifier.fillMaxSize(), GlassLevel.Sheet, AetherShapes.lg) {
            EmptyState(
                AetherIcons.Chat, "Noch keine Nachricht",
                "Schreib etwas. Die Antwort läuft hier live mit, sobald dein Laptop verbunden ist.",
                Modifier.align(Alignment.Center),
            )
        }
    }
}
