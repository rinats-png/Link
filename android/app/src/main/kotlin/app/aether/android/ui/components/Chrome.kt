package app.aether.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace
import app.aether.android.ui.theme.AetherType

/** Floating glass bar at the top of a screen: optional back button, title, optional line below, actions at the end. */
@Composable
fun ScreenHeader(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: (@Composable () -> Unit)? = null,
    onBack: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
) {
    GlassCard(modifier.fillMaxWidth(), GlassLevel.Frame, AetherShapes.lg) {
        Row(Modifier.fillMaxWidth().padding(horizontal = AetherSpace.s2, vertical = AetherSpace.s2), verticalAlignment = Alignment.CenterVertically) {
            if (onBack != null) AetherIconButton(AetherIcons.Back, "Zurück", onBack)
            else Box(Modifier.size(AetherSpace.s2))
            Column(Modifier.weight(1f).padding(horizontal = AetherSpace.s2)) {
                Text(title, style = AetherType.lg, color = Aether.palette.text)
                if (subtitle != null) subtitle()
            }
            actions()
        }
    }
}

enum class Tab(val route: String, val label: String, val icon: ImageVector) {
    Home("home", "Start", AetherIcons.Home),
    Vault("vault", "Vault", AetherIcons.Folder),
    Settings("settings", "Einstellungen", AetherIcons.Sliders),
}

/** Floating dock with the three top-level places. The selected one gets the accent. */
@Composable
fun BottomDock(selected: Tab, onSelect: (Tab) -> Unit, modifier: Modifier = Modifier) {
    val p = Aether.palette
    GlassCard(modifier.fillMaxWidth(), GlassLevel.Frame, AetherShapes.xl) {
        Row(Modifier.fillMaxWidth().padding(AetherSpace.s2), horizontalArrangement = Arrangement.spacedBy(AetherSpace.s1)) {
            for (tab in Tab.entries) {
                val on = tab == selected
                Column(
                    Modifier.weight(1f).height(56.dp).clip(AetherShapes.lg)
                        .background(if (on) p.accent.copy(alpha = 0.16f) else androidx.compose.ui.graphics.Color.Transparent)
                        .clickable(role = Role.Tab) { onSelect(tab) },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    Icon(tab.icon, null, Modifier.size(22.dp), tint = if (on) p.accent else p.text2)
                    Text(tab.label, style = AetherType.xs, color = if (on) p.text else p.text2)
                }
            }
        }
    }
}

@Composable
fun StatusLine(text: String, dot: androidx.compose.ui.graphics.Color, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        StatusDot(dot)
        Box(Modifier.size(AetherSpace.s2))
        Text(text, style = AetherType.sm, color = Aether.palette.text2)
    }
}
