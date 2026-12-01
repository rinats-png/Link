package app.aether.android.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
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

/** Pairing. Placeholder: both actions just continue; scanning and the pairing request come in phase 3. */
@Composable
fun PairScreen(onContinue: () -> Unit, modifier: Modifier = Modifier) {
    val p = Aether.palette
    var address by rememberSaveable { mutableStateOf("") }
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
            GlassCard(Modifier.fillMaxWidth(), GlassLevel.Sheet, AetherShapes.lg) {
                Column(Modifier.padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
                    Text(
                        "Öffne am Laptop Einstellungen, dann Fernzugriff, und scanne den QR-Code. Die App verbindet sich nur mit diesem einen Laptop.",
                        style = AetherType.body, color = p.text2,
                    )
                    AetherButton("QR-Code scannen", onContinue, Modifier.fillMaxWidth(), ButtonKind.Primary, AetherIcons.Qr)
                    Text("oder", style = AetherType.sm, color = p.text3, modifier = Modifier.align(Alignment.CenterHorizontally))
                    AetherField(address, { address = it }, "aether://pair?…", Modifier.fillMaxWidth(), leading = AetherIcons.Link, style = AetherType.mono)
                    AetherButton("Mit Adresse koppeln", onContinue, Modifier.fillMaxWidth(), icon = AetherIcons.Check)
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
