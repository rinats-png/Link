package app.aether.android

import androidx.compose.ui.graphics.Color
import app.aether.android.ui.theme.AetherPalette
import app.aether.android.ui.theme.AetherPalettes
import app.aether.android.ui.theme.contrastRatio
import app.aether.android.ui.theme.colorAt
import app.aether.android.ui.theme.over
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.max
import kotlin.math.min

/** WCAG contrast of every text colour on every surface of every world, glass included. Floor is 4.5:1. */
class ContrastTest {
    private val floor = 4.5

    /** Window sizes the ground is sampled at (phone, small tablet, large phone landscape). */
    private val windows = listOf(360f to 800f, 412f to 915f, 800f to 360f)

    private fun AetherPalette.solidSurfaces(): Map<String, Color> =
        mapOf("bg" to bg, "surface" to surface, "surface2" to surface2, "surface3" to surface3)

    /** Every glass level laid over a grid of ground colours; the worst case is what has to hold. */
    private fun AetherPalette.glassOverGround(): List<Pair<String, Color>> {
        val levels = mapOf("glass1" to glass1, "glass2" to glass2, "glass3" to glass3, "sheet" to glassSheet)
        val out = mutableListOf<Pair<String, Color>>()
        for ((w, h) in windows) for (i in 0..12) for (j in 0..12) {
            val ground = ground.colorAt(i / 12f * w, j / 12f * h, w, h)
            for ((name, fill) in levels) out += "$name@${i}x$j" to fill.over(ground)
        }
        return out
    }

    private fun check(
        world: AetherPalette, label: String, fg: Color, backgrounds: Collection<Pair<String, Color>>, failures: MutableList<String>, floor: Double = this.floor,
    ) {
        var worst = Double.MAX_VALUE
        var where = ""
        for ((name, bg) in backgrounds) {
            val c = contrastRatio(fg, bg)
            if (c < worst) { worst = c; where = name }
        }
        if (worst < floor) failures += "${world.name}: $label on $where = ${"%.2f".format(worst)}"
    }

    @Test
    fun textHoldsOnEverySurface() {
        val failures = mutableListOf<String>()
        for (w in AetherPalettes) {
            val backgrounds = w.solidSurfaces().toList() + w.glassOverGround()
            check(w, "text", w.text, backgrounds, failures)
            check(w, "text2", w.text2, backgrounds, failures)
            check(w, "text3", w.text3, backgrounds, failures)
        }
        assertTrue("Text contrast below $floor:\n" + failures.joinToString("\n"), failures.isEmpty())
    }

    @Test
    fun stateAndAccentTonesHoldOnSurfacesAndGlass() {
        val failures = mutableListOf<String>()
        for (w in AetherPalettes) {
            val glass = w.glassOverGround()
            fun level(prefix: String) = glass.filter { it.first.startsWith(prefix) }
            val solid = w.solidSurfaces()
            // Message tones (warn, danger) are used as text: 4.5:1 on bg, surface, surface2 and floating glass. The danger
            // button carries its own solid surface for that reason. surface3 is only a track/hover fill, never under text.
            val messageGrounds = solid.filterKeys { it != "surface3" }.toList() + level("glass3")
            for ((label, tone) in listOf("warn" to w.warn, "danger" to w.danger)) check(w, label, tone, messageGrounds, failures)
            // Accent tones (ok, accent, accent2) are used as icons, dots and rings (3:1 on every surface and glass level,
            // WCAG non-text contrast) and as text only on surface2 (4.5:1). The light world's sky shows through its glass,
            // so coloured text must not sit on glass there.
            for ((label, tone) in listOf("ok" to w.ok, "accent" to w.accent, "accent2" to w.accent2)) {
                check(w, "$label (icon)", tone, solid.toList() + glass, failures, floor = 3.0)
                check(w, "$label (text)", tone, listOf("surface2" to w.surface2), failures)
            }
        }
        assertTrue("Tone contrast below $floor:\n" + failures.joinToString("\n"), failures.isEmpty())
    }

    @Test
    fun textOnAccentButtonHolds() {
        for (w in AetherPalettes) {
            val c = contrastRatio(w.accentInk, w.accent)
            assertTrue("${w.name}: accentInk on accent = $c", c >= floor)
        }
    }

    @Test
    fun noViolet() {
        val bad = mutableListOf<String>()
        for (w in AetherPalettes) {
            val colors = w.solidSurfaces() + mapOf(
                "text" to w.text, "text2" to w.text2, "text3" to w.text3, "accent" to w.accent, "accent2" to w.accent2,
                "ok" to w.ok, "warn" to w.warn, "danger" to w.danger,
            ) + w.ground.fields.flatMap { f -> f.stops.mapIndexed { i, s -> "field$i" to s.color } }
            for ((name, c) in colors) {
                val (h, s) = hueSaturation(c)
                if (s > 0.2f && h in 255f..320f) bad += "${w.name}.$name hue ${h.toInt()}"
            }
        }
        assertTrue("Violet found: $bad", bad.isEmpty())
    }

    @Test
    fun brightestSpotOfEachGroundIsCovered() {
        // Guards the sampler itself: the ground must actually be lighter than its base somewhere, otherwise the checks prove nothing.
        for (w in AetherPalettes) {
            val base = w.ground.base.first().first
            val peak = windows.flatMap { (ww, hh) -> (0..12).flatMap { i -> (0..12).map { j -> w.ground.colorAt(i / 12f * ww, j / 12f * hh, ww, hh) } } }
                .maxOf { it.red + it.green + it.blue }
            assertTrue("${w.name}: ground has no light fields", w.dark.not() || peak > base.red + base.green + base.blue + 0.3f)
        }
    }

    private fun hueSaturation(c: Color): Pair<Float, Float> {
        val mx = max(c.red, max(c.green, c.blue))
        val mn = min(c.red, min(c.green, c.blue))
        val d = mx - mn
        if (d == 0f) return 0f to 0f
        val h = when (mx) {
            c.red -> ((c.green - c.blue) / d) % 6
            c.green -> (c.blue - c.red) / d + 2
            else -> (c.red - c.green) / d + 4
        } * 60f
        return (if (h < 0) h + 360f else h) to (d / mx)
    }
}
