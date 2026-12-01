package app.aether.android.ui.theme

import android.app.Activity
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat

/** Radii from DESIGN.md: --r-sm, --r-md, --r-lg, --r-xl. */
object AetherShapes {
    val sm = RoundedCornerShape(10.dp)
    val md = RoundedCornerShape(18.dp)
    val lg = RoundedCornerShape(24.dp)
    val xl = RoundedCornerShape(28.dp)
    val pill = RoundedCornerShape(percent = 50)
}

/** Spacing grid --s1 .. --s6 (4, 8, 12, 16, 24, 32). */
object AetherSpace {
    val s1 = 4.dp
    val s2 = 8.dp
    val s3 = 12.dp
    val s4 = 16.dp
    val s5 = 24.dp
    val s6 = 32.dp

    /** Distance of floating glass cards to the screen edge and to each other (--shell-gap is 14 px on the web). */
    val gap = 14.dp
}

val LocalAether = staticCompositionLocalOf { Nordlicht }

object Aether {
    val palette: AetherPalette
        @Composable @ReadOnlyComposable get() = LocalAether.current
}

@Composable
fun AetherTheme(palette: AetherPalette = Nordlicht, content: @Composable () -> Unit) {
    val scheme = if (palette.dark) {
        darkColorScheme(
            primary = palette.accent, onPrimary = palette.accentInk,
            secondary = palette.accent2, onSecondary = palette.accentInk,
            background = palette.bg, onBackground = palette.text,
            surface = palette.surface, onSurface = palette.text,
            surfaceVariant = palette.surface3, onSurfaceVariant = palette.text2,
            outline = palette.lineStrong, outlineVariant = palette.line,
            error = palette.danger,
        )
    } else {
        lightColorScheme(
            primary = palette.accent, onPrimary = palette.accentInk,
            secondary = palette.accent2, onSecondary = palette.accentInk,
            background = palette.bg, onBackground = palette.text,
            surface = palette.surface, onSurface = palette.text,
            surfaceVariant = palette.surface3, onSurfaceVariant = palette.text2,
            outline = palette.lineStrong, outlineVariant = palette.line,
            error = palette.danger,
        )
    }

    // Legible system bar icons: the world, not the system setting, decides.
    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            val controller = WindowCompat.getInsetsController(window, view)
            controller.isAppearanceLightStatusBars = !palette.dark
            controller.isAppearanceLightNavigationBars = !palette.dark
        }
    }

    CompositionLocalProvider(LocalAether provides palette, LocalContentColor provides palette.text) {
        MaterialTheme(
            colorScheme = scheme,
            typography = AetherTypography,
            shapes = Shapes(
                extraSmall = AetherShapes.sm, small = AetherShapes.sm, medium = AetherShapes.md,
                large = AetherShapes.lg, extraLarge = AetherShapes.xl,
            ),
            content = content,
        )
    }
}
