package app.aether.android

import android.Manifest
import android.app.Application
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.test.core.app.ApplicationProvider
import app.aether.android.ui.screens.ScanScreen
import app.aether.android.ui.theme.AetherTheme
import app.aether.android.ui.theme.Nordlicht
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w360dp-h780dp-xhdpi")
/** The QR scanner with camera permission. */
class ScanScreenTest {
    val rule = createComposeRule()

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(ComposeHostActivity()).around(rule)

    @Test
    fun cameraScreenOpensWithPermission() {
        shadowOf(ApplicationProvider.getApplicationContext<Application>()).grantPermissions(Manifest.permission.CAMERA)
        rule.setContent { AetherTheme(Nordlicht) { ScanScreen({}, {}) } }
        // Robolectric has no camera: the screen must say so instead of crashing.
        rule.waitUntil(5_000) { rule.onAllNodesWithText("Kamera lässt sich nicht starten").fetchSemanticsNodes().isNotEmpty() }
    }
}
