package app.aether.android.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.aether.android.R
import app.aether.android.ui.components.AetherBackground
import app.aether.android.ui.components.AetherButton
import app.aether.android.ui.components.AetherField
import app.aether.android.ui.components.AetherIcons
import app.aether.android.ui.components.ButtonKind
import app.aether.android.ui.components.GlassCard
import app.aether.android.ui.components.GlassLevel
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace
import app.aether.android.ui.theme.AetherType
import app.aether.android.pair.PairInfo
import app.aether.android.ui.vm.PairState
import app.aether.android.ui.vm.shortFingerprint

/**
 * Pairing: scan the QR code from the laptop's settings, or paste its `aether://pair?…` address. Before the code goes
 * out, the screen shows which laptop the address names ([PairState.confirm]).
 */
@Composable
fun PairScreen(
    state: PairState,
    onAddress: (String) -> Unit,
    onSubmit: () -> Unit,
    onScan: () -> Unit,
    modifier: Modifier = Modifier,
    onConfirm: () -> Unit = {},
    onCancel: () -> Unit = {},
) {
    val p = Aether.palette
    AetherBackground(modifier) {
        Column(
            Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(AetherSpace.gap),
            verticalArrangement = Arrangement.spacedBy(AetherSpace.gap, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Image(
                painterResource(R.drawable.ic_launcher_foreground), null,
                Modifier.size(112.dp).clip(AetherShapes.lg).background(Color(0xFF07110F)),
            )
            Text("Aether koppeln", style = AetherType.title, color = p.text)
            val confirm = state.confirm
            if (confirm != null) ConfirmCard(confirm, onConfirm, onCancel)
            else GlassCard(Modifier.fillMaxWidth(), GlassLevel.Sheet, AetherShapes.lg) {
                Column(Modifier.padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
                    Text(
                        "Öffne am Laptop Einstellungen, dann Fernzugriff, dann „Android-App“, und scanne den QR-Code. Die App verbindet sich nur mit diesem einen Laptop.",
                        style = AetherType.body, color = p.text2,
                    )
                    AetherButton(
                        if (state.busy) "Kopple …" else "QR-Code scannen", onScan, Modifier.fillMaxWidth(),
                        ButtonKind.Primary, AetherIcons.Qr, enabled = !state.busy,
                    )
                    Text("oder", style = AetherType.sm, color = p.text3, modifier = Modifier.align(Alignment.CenterHorizontally))
                    AetherField(
                        state.address, onAddress, "aether://pair?…", Modifier.fillMaxWidth(), leading = AetherIcons.Link, style = AetherType.mono,
                        // The address carries the pairing code: no suggestions, no learning by the keyboard.
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false),
                    )
                    Text(
                        "Die Kopplungsadresse ist wie ein Passwort: Wer sie hat, kann sich 10 Minuten lang als dieses Handy koppeln. Nicht weiterleiten.",
                        style = AetherType.xs, color = p.text2,
                    )
                    AetherButton("Mit Adresse koppeln", onSubmit, Modifier.fillMaxWidth(), icon = AetherIcons.Check, enabled = !state.busy && state.address.isNotBlank())
                    if (state.message != null) Message(state.message)
                }
            }
            GlassCard(Modifier, GlassLevel.Frame, AetherShapes.pill) {
                Row(Modifier.padding(horizontal = AetherSpace.s4, vertical = AetherSpace.s2), verticalAlignment = Alignment.CenterVertically) {
                    Icon(AetherIcons.Shield, null, Modifier.size(18.dp), tint = p.accent2)
                    Spacer(Modifier.width(AetherSpace.s2))
                    Text("Verschlüsselt, ohne Cloud. Der Schlüssel bleibt hier.", style = AetherType.sm, color = p.text2)
                }
            }
            Spacer(Modifier.height(AetherSpace.s2))
        }
    }
}

/** What the address names, to check against the laptop's screen before the code is sent. */
@Composable
private fun ConfirmCard(info: PairInfo, onConfirm: () -> Unit, onCancel: () -> Unit) {
    val p = Aether.palette
    GlassCard(Modifier.fillMaxWidth().border(1.dp, p.accent, AetherShapes.lg), GlassLevel.Floating, AetherShapes.lg) {
        Column(Modifier.padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
            Text("Mit diesem Laptop koppeln?", style = AetherType.lg, color = p.text)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
                Icon(AetherIcons.Laptop, null, Modifier.size(22.dp), tint = p.accent2)
                Text(info.name, style = AetherType.name, color = p.text, modifier = Modifier.weight(1f))
            }
            Column {
                Text("Fingerabdruck des Zertifikats", style = AetherType.xs, color = p.text2)
                Text(shortFingerprint(info.fingerprint), style = AetherType.mono, color = p.text)
            }
            Column {
                Text("Adressen", style = AetherType.xs, color = p.text2)
                for (host in info.hosts) Text("$host:${info.port}", style = AetherType.mono, color = p.text)
            }
            Text(
                "Vergleiche Name und Fingerabdruck mit der Anzeige am Laptop. Stimmt etwas nicht, brich ab: Dann stammt der QR-Code nicht von deinem Laptop.",
                style = AetherType.sm, color = p.text2,
            )
            AetherButton("Koppeln", onConfirm, Modifier.fillMaxWidth(), ButtonKind.Primary, AetherIcons.Check)
            AetherButton("Abbrechen", onCancel, Modifier.fillMaxWidth())
        }
    }
}

/** A message on its own solid surface, so the warning tone keeps its contrast on glass. */
@Composable
fun Message(text: String, modifier: Modifier = Modifier) {
    val p = Aether.palette
    Row(
        modifier.fillMaxWidth().clip(AetherShapes.sm).background(p.surface2).padding(AetherSpace.s3)
            .semantics { liveRegion = LiveRegionMode.Polite },
        horizontalArrangement = Arrangement.spacedBy(AetherSpace.s2),
    ) {
        Icon(AetherIcons.Question, null, Modifier.size(18.dp), tint = p.warn)
        Text(text, style = AetherType.sm, color = p.text, modifier = Modifier.weight(1f))
    }
}
