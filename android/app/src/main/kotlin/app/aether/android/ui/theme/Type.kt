package app.aether.android.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/**
 * One family (system sans), mono only for code and paths. Sizes follow the web scale (11/12/13/15/18) lifted for the
 * phone: 12 (label), 13 (secondary), 15 (body), 17, 22 (title). Weights: 400 body, 500 names and active things,
 * 600 headings only.
 */
object AetherType {
    val xs = TextStyle(fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium)
    val sm = TextStyle(fontSize = 13.sp, lineHeight = 18.sp)
    val body = TextStyle(fontSize = 15.sp, lineHeight = 22.sp)
    val name = TextStyle(fontSize = 15.sp, lineHeight = 22.sp, fontWeight = FontWeight.Medium)
    val lg = TextStyle(fontSize = 17.sp, lineHeight = 24.sp, fontWeight = FontWeight.Medium)
    val title = TextStyle(fontSize = 22.sp, lineHeight = 28.sp, fontWeight = FontWeight.SemiBold)
    val mono = TextStyle(fontSize = 14.sp, lineHeight = 21.sp, fontFamily = FontFamily.Monospace)
    /** Pairing code digits (32 px on the web). */
    val code = TextStyle(fontSize = 32.sp, lineHeight = 40.sp, fontWeight = FontWeight.Medium, fontFamily = FontFamily.Monospace)
}

val AetherTypography = Typography(
    displayLarge = AetherType.title, displayMedium = AetherType.title, displaySmall = AetherType.title,
    headlineLarge = AetherType.title, headlineMedium = AetherType.title, headlineSmall = AetherType.lg,
    titleLarge = AetherType.title, titleMedium = AetherType.lg, titleSmall = AetherType.name,
    bodyLarge = AetherType.body, bodyMedium = AetherType.body, bodySmall = AetherType.sm,
    labelLarge = AetherType.name, labelMedium = AetherType.xs, labelSmall = AetherType.xs,
)
