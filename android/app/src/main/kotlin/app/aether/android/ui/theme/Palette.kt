package app.aether.android.ui.theme

import androidx.compose.ui.graphics.Color
import kotlin.math.hypot

/**
 * Colour worlds ("Farbwelten"), transferred from web/src/lib/palette.ts (resolved values of paletteTokens()).
 * Nordlicht is the default, Morgen the light world, Horizont and Glut the other dark ones. No violet anywhere.
 */

private fun rgb(hex: Long) = Color(0xFF000000L or hex)
private fun rgba(r: Int, g: Int, b: Int, a: Float) = Color(r / 255f, g / 255f, b / 255f, a)

/** One colour stop of a light field: colour, opacity, position along the ray in percent. */
class FieldStop(val color: Color, val alpha: Float, val pos: Float = 0f)

/** A soft light field: ellipse with radii `size` (fractions of the window) around `at`, transparent from `fade` percent. */
class LightField(val atX: Float, val atY: Float, val sizeX: Float, val sizeY: Float, val stops: List<FieldStop>, val fade: Float = 70f)

/** The ground: light fields (first one on top) over a vertical base gradient (colour, position in percent). */
class Ground(val fields: List<LightField>, val base: List<Pair<Color, Float>>)

private fun field(atX: Int, atY: Int, sx: Int, sy: Int, color: Long, alpha: Float, fade: Float = 70f) =
    LightField(atX / 100f, atY / 100f, sx / 100f, sy / 100f, listOf(FieldStop(rgb(color), alpha)), fade)

class AetherPalette(
    val id: String,
    val name: String,
    val sub: String,
    val dark: Boolean,
    val bg: Color,
    val surface: Color,
    val surface2: Color,
    val surface3: Color,
    val line: Color,
    val lineStrong: Color,
    val text: Color,
    val text2: Color,
    val text3: Color,
    val accent: Color,
    val accent2: Color,
    val accentInk: Color,
    val ok: Color,
    val warn: Color,
    val danger: Color,
    val glass1: Color,
    val glass2: Color,
    val glass3: Color,
    val glassSheet: Color,
    val glassBorder: Color,
    val glassHighlight: Color,
    val ground: Ground,
) {
    /** Colours that serve as text colour and must hold 4.5:1 on the surfaces of the world. */
    val tones: List<Color> get() = listOf(ok, warn, danger, accent, accent2)
}

val Nordlicht = AetherPalette(
    id = "nordlicht", name = "Nordlicht", sub = "Polarnacht, Grün und Blau, warmer Schein", dark = true,
    bg = rgb(0x07110f), surface = rgb(0x0f1b19), surface2 = rgb(0x182825), surface3 = rgb(0x243733),
    line = rgba(255, 255, 255, 0.10f), lineStrong = rgba(255, 255, 255, 0.22f),
    text = rgb(0xeef0e6), text2 = rgb(0xc4cfc8), text3 = rgb(0xadbbb3),
    accent = rgb(0xecc170), accent2 = rgb(0x7fdcb6), accentInk = rgb(0x221704),
    ok = rgb(0x7fdcb6), warn = rgb(0xdcb26a), danger = rgb(0xff9e93),
    glass1 = rgba(36, 45, 44, 0.502f), glass2 = rgba(43, 51, 50, 0.579f), glass3 = rgba(24, 34, 33, 0.677f),
    glassSheet = rgba(6, 16, 15, 0.42f), glassBorder = rgba(255, 255, 255, 0.17f), glassHighlight = rgba(255, 255, 255, 0.26f),
    ground = Ground(
        fields = listOf(
            field(18, 10, 60, 46, 0x2cc4a4, 0.55f),
            field(80, 28, 56, 50, 0x2c80ce, 0.52f, 72f),
            field(52, 106, 62, 50, 0x60ce9a, 0.40f),
            field(97, 96, 40, 40, 0xf4c474, 0.30f),
        ),
        base = listOf(rgb(0x06100f) to 0f, rgb(0x0a1620) to 100f),
    ),
)

val Horizont = AetherPalette(
    id = "horizont", name = "Horizont", sub = "Nachtblau über warmem Horizont", dark = true,
    bg = rgb(0x0a1220), surface = rgb(0x121a2a), surface2 = rgb(0x1c2638), surface3 = rgb(0x28344a),
    line = rgba(255, 255, 255, 0.10f), lineStrong = rgba(255, 255, 255, 0.22f),
    text = rgb(0xf1ede6), text2 = rgb(0xc8ccd5), text3 = rgb(0xb1b7c3),
    accent = rgb(0xf3a988), accent2 = rgb(0x84d3ae), accentInk = rgb(0x2a120a),
    ok = rgb(0x84d3ae), warn = rgb(0xdcb26a), danger = rgb(0xff9c90),
    glass1 = rgba(32, 37, 48, 0.68f), glass2 = rgba(38, 44, 54, 0.735f), glass3 = rgba(28, 34, 45, 0.677f),
    glassSheet = rgba(10, 16, 28, 0.57f), glassBorder = rgba(255, 255, 255, 0.17f), glassHighlight = rgba(255, 255, 255, 0.26f),
    ground = Ground(
        fields = listOf(
            LightField(
                0.58f, 1.12f, 1.30f, 0.78f,
                listOf(FieldStop(rgb(0xffb67c), 0.92f, 0f), FieldStop(rgb(0xe8805a), 0.66f, 26f), FieldStop(rgb(0x96544a), 0.34f, 48f)),
            ),
            field(10, 0, 70, 60, 0x2c80aa, 0.60f),
            field(96, 8, 50, 50, 0x225a96, 0.50f),
        ),
        base = listOf(rgb(0x0a1322) to 0f, rgb(0x0d1830) to 55f, rgb(0x171a2a) to 100f),
    ),
)

val Glut = AetherPalette(
    id = "glut", name = "Glut", sub = "Glimmende Kohle, Bernstein, Salbei", dark = true,
    bg = rgb(0x140d0a), surface = rgb(0x1c1410), surface2 = rgb(0x2a1f18), surface3 = rgb(0x3a2c22),
    line = rgba(255, 255, 255, 0.10f), lineStrong = rgba(255, 255, 255, 0.22f),
    text = rgb(0xf4ebdd), text2 = rgb(0xd2c5b4), text3 = rgb(0xbdae9b),
    accent = rgb(0xf0b060), accent2 = rgb(0xa9c7a2), accentInk = rgb(0x241505),
    ok = rgb(0xa9c7a2), warn = rgb(0xdcb26a), danger = rgb(0xfa9488),
    glass1 = rgba(44, 38, 35, 0.539f), glass2 = rgba(51, 45, 43, 0.607f), glass3 = rgba(36, 29, 26, 0.677f),
    glassSheet = rgba(18, 11, 8, 0.42f), glassBorder = rgba(255, 255, 255, 0.17f), glassHighlight = rgba(255, 255, 255, 0.26f),
    ground = Ground(
        fields = listOf(
            field(16, 8, 60, 50, 0xea924a, 0.55f),
            field(88, 18, 55, 55, 0xba543e, 0.46f, 72f),
            field(60, 112, 72, 55, 0xf4c270, 0.46f),
        ),
        base = listOf(rgb(0x140d0a) to 0f, rgb(0x1b110c) to 100f),
    ),
)

val Morgen = AetherPalette(
    id = "morgen", name = "Morgen", sub = "Helles Glas, Himmel, Pfirsich, Minze", dark = false,
    bg = rgb(0xeef3f2), surface = rgb(0xf5f8f8), surface2 = rgb(0xfbfcfc), surface3 = rgb(0xe3eaeb),
    line = rgba(20, 40, 50, 0.10f), lineStrong = rgba(20, 40, 50, 0.20f),
    text = rgb(0x17222a), text2 = rgb(0x3c4c56), text3 = rgb(0x4f5f6a),
    accent = rgb(0xb5502f), accent2 = rgb(0x2a8069), accentInk = rgb(0xffffff),
    ok = rgb(0x2a8069), warn = rgb(0x805a00), danger = rgb(0x9f443b),
    glass1 = rgba(255, 255, 255, 0.46f), glass2 = rgba(255, 255, 255, 0.58f), glass3 = rgba(255, 255, 255, 0.78f),
    glassSheet = rgba(255, 255, 255, 0.50f), glassBorder = rgba(255, 255, 255, 0.85f), glassHighlight = rgba(255, 255, 255, 0.95f),
    ground = Ground(
        fields = listOf(
            field(14, 8, 60, 50, 0x8eccee, 0.95f),
            field(88, 14, 55, 50, 0xffccae, 0.95f, 72f),
            field(55, 112, 72, 55, 0xace4cc, 0.90f),
        ),
        base = listOf(rgb(0xeef3f2) to 0f),
    ),
)

val AetherPalettes: List<AetherPalette> = listOf(Nordlicht, Morgen, Horizont, Glut)
const val DefaultPaletteId = "nordlicht"

fun paletteById(id: String?): AetherPalette = AetherPalettes.firstOrNull { it.id == id } ?: Nordlicht

// ───────────── colour maths (WCAG), shared by the theme and the contrast tests ─────────────

private fun lin(v: Float): Double = if (v <= 0.04045f) v / 12.92 else Math.pow((v + 0.055) / 1.055, 2.4)

/** WCAG relative luminance of an opaque colour. */
fun Color.luminance(): Double = 0.2126 * lin(red) + 0.7152 * lin(green) + 0.0722 * lin(blue)

/** WCAG contrast ratio of two opaque colours. */
fun contrastRatio(a: Color, b: Color): Double {
    val (hi, lo) = listOf(a.luminance(), b.luminance()).sortedDescending()
    return (hi + 0.05) / (lo + 0.05)
}

/** `top` laid over the opaque `bottom` (sRGB, like the browser). */
fun Color.over(bottom: Color): Color = Color(
    red = red * alpha + bottom.red * (1 - alpha),
    green = green * alpha + bottom.green * (1 - alpha),
    blue = blue * alpha + bottom.blue * (1 - alpha),
    alpha = 1f,
)

private fun lerp(a: Float, b: Float, t: Float) = a + (b - a) * t

/** Ground colour at (x, y) of a W×H window; same compositing as the web's `groundAt`. */
fun Ground.colorAt(x: Float, y: Float, w: Float, h: Float): Color {
    val yp = y / h * 100f
    var c = base[0].first
    for (i in 1 until base.size) {
        val (a, pa) = base[i - 1]
        val (b, pb) = base[i]
        if (yp >= pa) {
            c = if (yp >= pb) b else {
                val t = (yp - pa) / (pb - pa)
                Color(lerp(a.red, b.red, t), lerp(a.green, b.green, t), lerp(a.blue, b.blue, t))
            }
        }
    }
    for (f in fields.asReversed()) {
        val d = hypot((x - f.atX * w) / (f.sizeX * w), (y - f.atY * h) / (f.sizeY * h)) * 100f
        val (fc, a) = f.colorAt(d)
        c = Color(fc.red + (1 - a) * c.red, fc.green + (1 - a) * c.green, fc.blue + (1 - a) * c.blue)
    }
    return c
}

/** Premultiplied colour and alpha of a field at ray position `p` (percent). */
private fun LightField.colorAt(p: Float): Pair<Color, Float> {
    val all = stops + FieldStop(Color.Black, 0f, fade)
    if (p <= all[0].pos) return premul(all[0].color, all[0].alpha) to all[0].alpha
    for (i in 1 until all.size) {
        val a = all[i - 1]
        val b = all[i]
        if (p <= b.pos) {
            val t = (p - a.pos) / (b.pos - a.pos).coerceAtLeast(1e-6f)
            val pa = premul(a.color, a.alpha)
            val pb = premul(b.color, b.alpha)
            return Color(lerp(pa.red, pb.red, t), lerp(pa.green, pb.green, t), lerp(pa.blue, pb.blue, t)) to lerp(a.alpha, b.alpha, t)
        }
    }
    return Color.Black to 0f
}

private fun premul(c: Color, a: Float) = Color(c.red * a, c.green * a, c.blue * a)
