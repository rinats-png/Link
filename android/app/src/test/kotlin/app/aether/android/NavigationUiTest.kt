package app.aether.android

import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import app.aether.android.data.FileContent
import app.aether.android.data.VaultEntry
import app.aether.android.data.WaitingFlow
import app.aether.android.data.FlowWaitingItem
import app.aether.android.ui.theme.AetherTheme
import app.aether.android.ui.theme.Nordlicht
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.rules.RuleChain
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Walks through the vault, note, canvas and settings screens inside the real navigation graph. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w360dp-h780dp-xhdpi")
class NavigationUiTest {
    val rule = createComposeRule()

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(ComposeHostActivity()).around(rule)

    private fun repo() = FakeRepository().apply {
        root = StrictJson.decodeFromString(VaultEntry.serializer(), contractText("vault-tree"))
        files["Beispiel/Ideen.md"] = FileContent("Beispiel/Ideen.md", "# Ideen\n\nEine **gute** Idee.", 5.5)
        files["Beispiel/Board.canvas"] = FileContent(
            "Beispiel/Board.canvas",
            """{"nodes":[{"id":"a","type":"file","file":"Beispiel/Ideen.md","x":0,"y":0,"width":10,"height":10}],"edges":[]}""",
            1.0,
        )
    }

    private fun start(repo: FakeRepository) {
        rule.setContent { AetherTheme(Nordlicht) { AetherApp("nordlicht", {}, repo, { }) } }
    }

    private fun waitFor(text: String) = rule.waitUntil(5_000) { rule.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }

    @Test
    fun vaultLeadsToANoteAndLeavingAsksAboutChanges() {
        val repo = repo()
        start(repo)
        rule.onNodeWithText("Vault").performClick()
        waitFor("Beispiel")
        rule.onNodeWithText("Beispiel").performClick() // opens the folder
        waitFor("Ideen")
        rule.onNodeWithText("Gewohnheiten").performClick()
        waitFor("„Gewohnheiten“ (Karte) lässt sich nur am Rechner öffnen.")
        rule.onNodeWithText("Ideen").performClick()
        waitFor("Lesen")
        waitFor("Ideen")
        rule.onNodeWithText("Bearbeiten").performClick()
        rule.onAllNodesWithText("Eine **gute** Idee.", substring = true).onFirst().performClick()
        rule.onAllNodes(hasSetTextAction()).onFirst().performTextInput(" Mehr.")
        waitFor("Nicht gespeichert")

        rule.onNodeWithContentDescription("Zurück").performClick()
        waitFor("Änderungen speichern?")
        rule.onNodeWithText("Weiter bearbeiten").performClick()
        rule.onNodeWithContentDescription("Notiz speichern").performClick()
        rule.waitUntil(5_000) { repo.writes.isNotEmpty() }
        assertEquals(5.5, repo.writes.single().third)
        waitFor("Gespeichert")
        rule.onNodeWithContentDescription("Zurück").performClick()
        waitFor("Neu in: Beispiel")
    }

    @Test
    fun aWaitingFlowOpensItsCanvas() {
        val repo = repo()
        repo.flows = listOf(WaitingFlow("Beispiel/Board.canvas", "g1", "Review-Runde", listOf(FlowWaitingItem("w1", "ask-first", "Weitergeben?", at = 1))))
        start(repo)
        waitFor("Review-Runde")
        rule.onNodeWithText("Review-Runde").performClick()
        waitFor("Canvas")
        waitFor("Ideen")
        rule.onNodeWithText("Ideen").performClick()
        waitFor("Lesen")
    }

    @Test
    fun unpairingAsksFirstAndLeadsToPairing() {
        val repo = repo()
        start(repo)
        rule.onNodeWithText("Einstellungen").performClick()
        waitFor("Verbindung")
        rule.onNodeWithText("Entkoppeln").performClick()
        waitFor("Vom Laptop entkoppeln?")
        assertTrue(repo.laptop.value != null)
        rule.onNodeWithText("Abbrechen").performClick()
        assertTrue(repo.laptop.value != null)
        rule.onNodeWithText("Entkoppeln").performClick()
        rule.onAllNodesWithText("Entkoppeln").onLast().performClick()
        waitFor("Aether koppeln")
        assertEquals(null, repo.laptop.value)
    }

    @Test
    fun keepAliveSwitchIsStored() {
        val repo = repo()
        start(repo)
        rule.onNodeWithText("Einstellungen").performClick()
        rule.onNodeWithContentDescription("Verbunden bleiben").performClick()
        rule.waitUntil(5_000) { repo.keepAlive.value }
    }
}
