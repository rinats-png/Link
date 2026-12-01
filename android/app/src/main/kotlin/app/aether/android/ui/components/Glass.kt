package app.aether.android.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.unit.dp
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherPalette
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.Ground
import app.aether.android.ui.theme.LightField

/** Glass levels from DESIGN.md: 1 frame (bars), 2 content, Sheet large content, 3 floating. */
enum class GlassLevel { Frame, Content, Sheet, Floating }

private fun AetherPalette.fill(level: GlassLevel): Color = when (level) {
    GlassLevel.Frame -> glass1
    GlassLevel.Content -> glass2
    GlassLevel.Sheet -> glassSheet
    GlassLevel.Floating -> glass3
}

/**
 * A floating glass card: tinted fill, 1 dp border, lit top edge. Android has no backdrop blur, so the fill stands in
 * for it; contrast is checked against the brightest spot of the ground (ContrastTest).
 */
@Composable
fun GlassCard(
    modifier: Modifier = Modifier,
    level: GlassLevel = GlassLevel.Content,
    shape: Shape = AetherShapes.md,
    content: @Composable BoxScope.() -> Unit,
) {
    val p = Aether.palette
    Box(
        modifier
            .clip(shape)
            .background(p.fill(level))
            .drawBehind {
                // lit top edge
                drawRect(
                    Brush.verticalGradient(listOf(p.glassHighlight.copy(alpha = p.glassHighlight.alpha * 0.5f), Color.Transparent), endY = 36.dp.toPx()),
                    size = Size(size.width, 36.dp.toPx()),
                )
            }
            .border(1.dp, p.glassBorder, shape),
        content = content,
    )
}

private fun DrawScope.drawGround(ground: Ground) {
    val base = ground.base
    if (base.size == 1) drawRect(base[0].first) else {
        drawRect(Brush.verticalGradient(colorStops = base.map { it.second / 100f to it.first }.toTypedArray()))
    }
    for (f in ground.fields.asReversed()) drawField(f)
}

private fun DrawScope.drawField(f: LightField) {
    val rx = f.sizeX * size.width
    val ry = f.sizeY * size.height
    val stops = (f.stops.map { it.pos / f.fade to it.color.copy(alpha = it.alpha) } + (1f to f.stops.last().color.copy(alpha = 0f)))
        .map { (pos, c) -> pos.coerceIn(0f, 1f) to c }
    // Draw in a unit space scaled to the ellipse, so a circular gradient becomes the elliptical field.
    withTransform({
        translate(f.atX * size.width, f.atY * size.height)
        scale(rx, ry, pivot = Offset.Zero)
    }) {
        drawRect(
            Brush.radialGradient(colorStops = stops.toTypedArray(), center = Offset.Zero, radius = 1f),
            topLeft = Offset(-1.2f, -1.2f),
            size = Size(2.4f, 2.4f),
        )
    }
}

/** The glowing ground of the world, fixed behind everything; content stays inside the safe area. */
@Composable
fun AetherBackground(modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    val p = Aether.palette
    Box(
        modifier
            .fillMaxSize()
            .background(p.bg)
            .drawBehind { drawGround(p.ground) }
            .windowInsetsPadding(WindowInsets.safeDrawing),
        content = content,
    )
}
