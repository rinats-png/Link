package app.aether.android.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.border
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace
import app.aether.android.ui.theme.AetherType

enum class ButtonKind { Primary, Ghost, Danger }

/** Touch target 48 dp (the web's 30 px is for a mouse). One primary button per screen. */
@Composable
fun AetherButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    kind: ButtonKind = ButtonKind.Ghost,
    icon: ImageVector? = null,
    enabled: Boolean = true,
) {
    val p = Aether.palette
    val (fill, content, stroke) = when (kind) {
        ButtonKind.Primary -> Triple(p.accent, p.accentInk, Color.Transparent)
        ButtonKind.Ghost -> Triple(Color.Transparent, p.text, p.lineStrong)
        // Coloured text needs a solid ground: the danger button carries its own surface.
        ButtonKind.Danger -> Triple(p.surface2, p.danger, p.lineStrong)
    }
    Row(
        modifier
            .defaultMinSize(minHeight = 48.dp)
            .alpha(if (enabled) 1f else 0.5f)
            .clip(AetherShapes.sm)
            .background(fill)
            .then(if (kind == ButtonKind.Primary) Modifier else Modifier.border(BorderStroke(1.dp, stroke), AetherShapes.sm))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = AetherSpace.s4),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            Icon(icon, null, Modifier.size(18.dp), tint = content)
            Spacer(Modifier.width(AetherSpace.s2))
        }
        Text(text, style = AetherType.name, color = content)
    }
}

@Composable
fun AetherIconButton(icon: ImageVector, description: String, onClick: () -> Unit, modifier: Modifier = Modifier, tint: Color = Aether.palette.text) {
    Box(
        modifier
            .size(48.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) { Icon(icon, null, Modifier.size(22.dp), tint = tint) }
}

/** Text field on an inset surface (the web's `--glass-inset`). */
@Composable
fun AetherField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    leading: ImageVector? = null,
    style: TextStyle = AetherType.body,
    singleLine: Boolean = true,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
) {
    val p = Aether.palette
    Row(
        modifier
            .defaultMinSize(minHeight = 48.dp)
            .clip(AetherShapes.sm)
            .background(p.surface)
            .border(1.dp, p.line, AetherShapes.sm)
            .padding(horizontal = AetherSpace.s3, vertical = AetherSpace.s2),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (leading != null) {
            Icon(leading, null, Modifier.size(18.dp), tint = p.text3)
            Spacer(Modifier.width(AetherSpace.s2))
        }
        Box(Modifier.weight(1f)) {
            if (value.isEmpty()) Text(placeholder, style = style, color = p.text3)
            BasicTextField(
                value, onValueChange, Modifier.fillMaxWidth(),
                textStyle = style.copy(color = p.text), singleLine = singleLine,
                cursorBrush = SolidColor(p.accent), keyboardOptions = keyboardOptions,
            )
        }
    }
}

@Composable
fun StatusDot(color: Color, modifier: Modifier = Modifier) {
    Box(modifier.size(8.dp).clip(CircleShape).background(color))
}

/** Section heading with an optional count badge (the one small filled accent mark). */
@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier, count: Int? = null) {
    val p = Aether.palette
    Row(modifier.padding(horizontal = AetherSpace.s1), verticalAlignment = Alignment.CenterVertically) {
        Text(text, style = AetherType.lg, color = p.text)
        if (count != null && count > 0) {
            Spacer(Modifier.width(AetherSpace.s2))
            Box(Modifier.clip(AetherShapes.pill).background(p.accent).padding(horizontal = 8.dp, vertical = 1.dp)) {
                Text(count.toString(), style = AetherType.xs, color = p.accentInk)
            }
        }
    }
}

/** Empty state: what you can do here, in two lines, with the first action. */
@Composable
fun EmptyState(icon: ImageVector, title: String, text: String, modifier: Modifier = Modifier, action: (@Composable () -> Unit)? = null) {
    val p = Aether.palette
    Column(
        modifier.fillMaxWidth().padding(AetherSpace.s5),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(AetherSpace.s2),
    ) {
        Icon(icon, null, Modifier.size(28.dp), tint = p.text3)
        Text(title, style = AetherType.lg, color = p.text, textAlign = TextAlign.Center)
        Text(text, style = AetherType.body, color = p.text2, textAlign = TextAlign.Center)
        if (action != null) {
            Spacer(Modifier.height(AetherSpace.s2))
            action()
        }
    }
}

/** Two-way switch on a pill; accent when on. */
@Composable
fun AetherSwitch(checked: Boolean, onCheckedChange: (Boolean) -> Unit, label: String, modifier: Modifier = Modifier) {
    val p = Aether.palette
    Box(
        modifier
            .size(width = 52.dp, height = 32.dp)
            .clip(AetherShapes.pill)
            .background(if (checked) p.accent else p.surface3)
            .border(1.dp, if (checked) Color.Transparent else p.lineStrong, AetherShapes.pill)
            .clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, role = Role.Switch) { onCheckedChange(!checked) }
            .semantics { contentDescription = label },
        contentAlignment = if (checked) Alignment.CenterEnd else Alignment.CenterStart,
    ) {
        Box(Modifier.padding(4.dp).size(24.dp).clip(CircleShape).background(if (checked) p.accentInk else p.text2))
    }
}

/** Segmented control, e.g. edit | preview. */
@Composable
fun Segmented(options: List<String>, selected: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    val p = Aether.palette
    Row(
        modifier.clip(AetherShapes.sm).background(p.surface).border(1.dp, p.line, AetherShapes.sm).padding(3.dp),
    ) {
        options.forEachIndexed { i, label ->
            val on = i == selected
            Box(
                Modifier.weight(1f).defaultMinSize(minHeight = 48.dp).clip(RoundedCornerShapeInner)
                    .background(if (on) p.accent.copy(alpha = 0.18f) else Color.Transparent)
                    .clickable(role = Role.Tab) { onSelect(i) },
                contentAlignment = Alignment.Center,
            ) { Text(label, style = AetherType.name, color = if (on) p.text else p.text2) }
        }
    }
}

private val RoundedCornerShapeInner = androidx.compose.foundation.shape.RoundedCornerShape(8.dp)
