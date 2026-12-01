package app.aether.android

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import app.aether.android.ui.screens.ChatScreen
import app.aether.android.ui.screens.HomeScreen
import app.aether.android.ui.screens.NoteScreen
import app.aether.android.ui.screens.PairScreen
import app.aether.android.ui.screens.SettingsScreen
import app.aether.android.ui.screens.VaultScreen
import app.aether.android.ui.theme.AetherPalette
import app.aether.android.ui.theme.AetherTheme
import app.aether.android.ui.theme.Morgen
import app.aether.android.ui.theme.Nordlicht
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** One screenshot per screen in Nordlicht (dark) and Morgen (light). Record: recordRoborazziDebug, check: verifyRoborazziDebug. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w360dp-h780dp-xhdpi")
class ScreenshotTest {
    @get:Rule
    val rule = createComposeRule()

    private fun shot(name: String, palette: AetherPalette, content: @Composable () -> Unit) {
        rule.setContent { AetherTheme(palette) { content() } }
        rule.onRoot().captureRoboImage("src/test/screenshots/${name}_${palette.id}.png")
    }


    @Test fun pair_nordlicht() = shot("pair", Nordlicht) { PairScreen({}) }
    @Test fun pair_morgen() = shot("pair", Morgen) { PairScreen({}) }

    @Test fun home_nordlicht() = shot("home", Nordlicht) { HomeScreen({}, {}, {}) }
    @Test fun home_morgen() = shot("home", Morgen) { HomeScreen({}, {}, {}) }

    @Test fun vault_nordlicht() = shot("vault", Nordlicht) { VaultScreen({}) }
    @Test fun vault_morgen() = shot("vault", Morgen) { VaultScreen({}) }

    @Test fun chat_nordlicht() = shot("chat", Nordlicht) { ChatScreen({}) }
    @Test fun chat_morgen() = shot("chat", Morgen) { ChatScreen({}) }

    @Test fun note_nordlicht() = shot("note", Nordlicht) { NoteScreen({}) }
    @Test fun note_morgen() = shot("note", Morgen) { NoteScreen({}) }

    @Test fun settings_nordlicht() = shot("settings", Nordlicht) { SettingsScreen("nordlicht", {}, {}) }
    @Test fun settings_morgen() = shot("settings", Morgen) { SettingsScreen("morgen", {}, {}) }

    @Test
    fun pairingLeadsToStartAndTabsSwitch() {
        rule.setContent { AetherTheme(Nordlicht) { AetherApp("nordlicht", {}) } }
        rule.onNodeWithText("Aether koppeln").assertExists()
        rule.onNodeWithText("QR-Code scannen").performClick()
        rule.onNodeWithText("Braucht dich").assertExists()
        rule.onNodeWithText("Vault").performClick()
        rule.onNodeWithText("Vault noch nicht geladen").assertExists()
        rule.onNodeWithText("Einstellungen").performClick()
        rule.onNodeWithText("Farbwelt").assertExists()
    }

}
