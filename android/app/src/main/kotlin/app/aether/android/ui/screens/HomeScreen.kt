package app.aether.android.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.aether.android.ui.components.AetherButton
import app.aether.android.ui.components.AetherIcons
import app.aether.android.ui.components.EmptyState
import app.aether.android.ui.components.GlassCard
import app.aether.android.ui.components.GlassLevel
import app.aether.android.ui.components.ScreenHeader
import app.aether.android.ui.components.SectionTitle
import app.aether.android.ui.components.StatusLine
import app.aether.android.ui.components.Tab
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace
import app.aether.android.ui.theme.AetherType

/** Start: what needs you, recently active chats, connection state. Placeholder: shows the not-connected state. */
@Composable
fun HomeScreen(onTab: (Tab) -> Unit, onNewChat: () -> Unit, onNewNote: () -> Unit, modifier: Modifier = Modifier) {
    val p = Aether.palette
    ScreenFrame(
        header = { ScreenHeader("Start", subtitle = { StatusLine("Laptop nicht erreichbar", p.warn) }) },
        modifier = modifier, dock = Tab.Home, onTab = onTab,
    ) {
        GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
            Column(Modifier.padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(AetherIcons.Laptop, null, Modifier.size(22.dp), tint = p.text2)
                    Spacer(Modifier.width(AetherSpace.s3))
                    Column(Modifier.weight(1f)) {
                        Text("Nicht verbunden", style = AetherType.name, color = p.text)
                        Text("Läuft dein Laptop, im WLAN oder in Tailscale?", style = AetherType.sm, color = p.text2)
                    }
                }
                AetherButton("Erneut versuchen", {}, Modifier.fillMaxWidth(), icon = AetherIcons.Refresh)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(AetherSpace.gap)) {
            StartTile("Neuer Chat", AetherIcons.Chat, onNewChat, Modifier.weight(1f))
            StartTile("Neue Notiz", AetherIcons.Note, onNewNote, Modifier.weight(1f))
        }
        SectionTitle("Braucht dich", count = 0)
        GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
            EmptyState(AetherIcons.Check, "Nichts offen", "Rückfragen und wartende Flows erscheinen hier.")
        }
        SectionTitle("Zuletzt aktiv")
        GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
            EmptyState(AetherIcons.Chat, "Noch keine Chats", "Starte einen Chat oder eine Notiz. Die letzten stehen dann hier.")
        }
    }
}

@Composable
private fun StartTile(label: String, icon: ImageVector, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val p = Aether.palette
    GlassCard(modifier.clickable(role = Role.Button, onClick = onClick), GlassLevel.Content, AetherShapes.md) {
        Column(Modifier.fillMaxWidth().padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
            Icon(icon, null, Modifier.size(24.dp), tint = p.accent)
            Text(label, style = AetherType.name, color = p.text)
        }
    }
}
