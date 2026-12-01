package app.aether.android.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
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
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.aether.android.ui.components.AetherButton
import app.aether.android.ui.components.AetherSwitch
import app.aether.android.ui.components.ButtonKind
import app.aether.android.ui.components.GlassCard
import app.aether.android.ui.components.GlassLevel
import app.aether.android.ui.components.ScreenHeader
import app.aether.android.ui.components.SectionTitle
import app.aether.android.ui.components.StatusLine
import app.aether.android.ui.components.Tab
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherPalette
import app.aether.android.ui.theme.AetherPalettes
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace
import app.aether.android.ui.theme.AetherType

/** Settings: connection, colour world (works and is stored), keep-alive switch (placeholder), version. */
@Composable
fun SettingsScreen(
    paletteId: String,
    onPalette: (String) -> Unit,
    onTab: (Tab) -> Unit,
    modifier: Modifier = Modifier,
) {
    val p = Aether.palette
    var keepAlive by rememberSaveable { mutableStateOf(false) }
    ScreenFrame(header = { ScreenHeader("Einstellungen") }, modifier = modifier, dock = Tab.Settings, onTab = onTab) {
        SectionTitle("Verbindung")
        GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
            Column(Modifier.padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
                Text("Kein Laptop gekoppelt", style = AetherType.name, color = p.text)
                StatusLine("Nicht verbunden", p.warn)
                AetherButton("Entkoppeln", {}, Modifier.fillMaxWidth(), ButtonKind.Danger, enabled = false)
            }
        }
        SectionTitle("Farbwelt")
        GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
            Column(Modifier.padding(AetherSpace.s3), verticalArrangement = Arrangement.spacedBy(AetherSpace.s2)) {
                for (world in AetherPalettes) WorldRow(world, world.id == paletteId) { onPalette(world.id) }
            }
        }
        SectionTitle("Benachrichtigungen")
        GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
            Row(Modifier.padding(AetherSpace.s4), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Verbunden bleiben", style = AetherType.name, color = p.text)
                    Text("Meldet Rückfragen und fertige Antworten, auch wenn die App zu ist.", style = AetherType.sm, color = p.text2)
                }
                AetherSwitch(keepAlive, { keepAlive = it }, "Verbunden bleiben", Modifier.padding(start = AetherSpace.s3))
            }
        }
        Text("Aether für Android 0.1.0", style = AetherType.sm, color = p.text3, modifier = Modifier.padding(horizontal = AetherSpace.s1))
    }
}

@Composable
private fun WorldRow(world: AetherPalette, selected: Boolean, onClick: () -> Unit) {
    val p = Aether.palette
    Row(
        Modifier.fillMaxWidth().height(64.dp).clip(AetherShapes.sm)
            .then(if (selected) Modifier.border(1.dp, p.accent, AetherShapes.sm) else Modifier)
            .clickable(role = Role.RadioButton, onClick = onClick)
            .semantics { this.selected = selected }
            .padding(AetherSpace.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(AetherSpace.s3),
    ) {
        Box(Modifier.size(44.dp).clip(AetherShapes.sm).background(world.bg).border(1.dp, p.line, AetherShapes.sm), contentAlignment = Alignment.Center) {
            Box(Modifier.size(18.dp).clip(CircleShape).background(world.accent))
        }
        Column(Modifier.weight(1f)) {
            Text(world.name, style = AetherType.name, color = p.text)
            Text(world.sub, style = AetherType.sm, color = p.text2)
        }
    }
}
