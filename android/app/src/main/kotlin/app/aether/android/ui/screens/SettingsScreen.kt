package app.aether.android.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.aether.android.net.ConnectionState
import app.aether.android.net.Route
import app.aether.android.pair.isTailscale
import app.aether.android.ui.components.AetherButton
import app.aether.android.ui.components.AetherIcons
import app.aether.android.ui.components.AetherSwitch
import app.aether.android.ui.components.ButtonKind
import app.aether.android.ui.components.ConfirmDialog
import app.aether.android.ui.components.ConnectionStatus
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
import app.aether.android.ui.vm.SettingsState
import app.aether.android.ui.vm.shortFingerprint

class SettingsActions(
    val onTab: (Tab) -> Unit = {},
    val onPalette: (String) -> Unit = {},
    val onKeepAlive: (Boolean) -> Unit = {},
    val onUnpair: () -> Unit = {},
)

/** Settings: connection, keep-alive, colour world, unpair, help for Tailscale, version. */
@Composable
fun SettingsScreen(
    state: SettingsState,
    paletteId: String,
    version: String,
    actions: SettingsActions,
    modifier: Modifier = Modifier,
) {
    val p = Aether.palette
    var confirmUnpair by remember { mutableStateOf(false) }
    ScreenFrame(header = { ScreenHeader("Einstellungen") }, modifier = modifier, dock = Tab.Settings, onTab = actions.onTab) {
        state.error?.let { Message(it) }
        SectionTitle("Verbindung")
        GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
            Column(Modifier.padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
                val laptop = state.laptop
                if (laptop == null) {
                    Text("Kein Laptop gekoppelt", style = AetherType.name, color = p.text)
                    StatusLine("Nicht verbunden", p.warn)
                } else {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
                        Icon(AetherIcons.Laptop, null, Modifier.size(22.dp), tint = p.accent2)
                        Column(Modifier.weight(1f)) {
                            Text(laptop.name, style = AetherType.lg, color = p.text)
                            ConnectionStatus(state.connection)
                        }
                    }
                    val active = (state.connection as? ConnectionState.Online)?.host
                    Column(verticalArrangement = Arrangement.spacedBy(AetherSpace.s1)) {
                        Text("Adressen", style = AetherType.xs, color = p.text2)
                        for (host in laptop.hosts) AddressRow(host, laptop.port, host == active)
                    }
                    Column {
                        Text("Fingerabdruck des Zertifikats", style = AetherType.xs, color = p.text2)
                        Text(shortFingerprint(laptop.fingerprint), style = AetherType.mono, color = p.text)
                    }
                }
                AetherButton(
                    if (state.unpairing) "Melde ab …" else "Entkoppeln", { confirmUnpair = true }, Modifier.fillMaxWidth(), ButtonKind.Danger,
                    enabled = laptop != null && !state.unpairing,
                )
            }
        }
        SectionTitle("Benachrichtigungen")
        GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
            Column(Modifier.padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Verbunden bleiben", style = AetherType.name, color = p.text)
                        Text("Meldet Rückfragen und fertige Antworten, auch wenn die App zu ist.", style = AetherType.sm, color = p.text2)
                    }
                    AetherSwitch(state.keepAlive, actions.onKeepAlive, "Verbunden bleiben", Modifier.padding(start = AetherSpace.s3))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(AetherSpace.s2)) {
                    Icon(AetherIcons.Battery, null, Modifier.size(16.dp), tint = p.text3)
                    Text(
                        "Das hält die Verbindung ständig offen und braucht etwas mehr Akku. Android zeigt dafür eine dauerhafte, stille Benachrichtigung.",
                        style = AetherType.sm, color = p.text2, modifier = Modifier.weight(1f),
                    )
                }
            }
        }
        SectionTitle("Farbwelt")
        GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
            Column(Modifier.padding(AetherSpace.s3), verticalArrangement = Arrangement.spacedBy(AetherSpace.s2)) {
                for (world in AetherPalettes) WorldRow(world, world.id == paletteId) { actions.onPalette(world.id) }
            }
        }
        SectionTitle("Unterwegs per Tailscale")
        GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
            Column(Modifier.padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
                HelpStep(1, "Tailscale installieren", "Auf dem Laptop und auf diesem Handy, beide mit demselben Konto angemeldet.")
                HelpStep(2, "Tailscale einschalten", "Auf beiden Geräten, und Aether läuft auf dem Laptop. Es braucht keine Portfreigabe im Router.")
                HelpStep(3, "Einmal verbinden, solange Tailscale an ist", "Dann übernimmt die App die Tailscale-Adresse (100.x.y.z) vom Laptop. Ist das WLAN weg, nimmt sie sie automatisch.")
            }
        }
        Text("Aether für Android $version", style = AetherType.sm, color = p.text3, modifier = Modifier.padding(horizontal = AetherSpace.s1))
    }
    if (confirmUnpair) ConfirmDialog(
        "Vom Laptop entkoppeln?",
        "Das Handy meldet sich beim Laptop ab und vergisst ihn samt Schlüssel. Ist der Laptop gerade nicht erreichbar, wird hier trotzdem alles gelöscht; dann entfernst du das Handy am Laptop unter Fernzugriff → Geräte. Zum Wiederverbinden brauchst du einen neuen QR-Code.",
        "Entkoppeln", { confirmUnpair = false; actions.onUnpair() }, { confirmUnpair = false }, danger = true,
    )
}

@Composable
private fun AddressRow(host: String, port: Int, active: Boolean) {
    val p = Aether.palette
    val tailscale = isTailscale(host)
    Row(
        Modifier.fillMaxWidth().defaultMinSize(minHeight = 28.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(AetherSpace.s2),
    ) {
        Icon(if (tailscale) AetherIcons.Globe else AetherIcons.Wifi, if (tailscale) Route.Tailscale.label else Route.Wlan.label, Modifier.size(18.dp), tint = if (active) p.accent2 else p.text2)
        Text("$host:$port", style = AetherType.mono, color = p.text, modifier = Modifier.weight(1f))
        Text(if (active) "${if (tailscale) "Tailscale" else "WLAN"} · aktiv" else if (tailscale) "Tailscale" else "WLAN", style = AetherType.xs, color = if (active) p.text else p.text2)
    }
}

@Composable
private fun HelpStep(n: Int, title: String, text: String) {
    val p = Aether.palette
    Row(horizontalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
        Box(Modifier.size(28.dp).clip(CircleShape).background(p.surface3), contentAlignment = Alignment.Center) {
            Text(n.toString(), style = AetherType.xs, color = p.text)
        }
        Column(Modifier.weight(1f)) {
            Text(title, style = AetherType.name, color = p.text)
            Text(text, style = AetherType.sm, color = p.text2)
        }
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
