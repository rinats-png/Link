package app.aether.android

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onFirst
import app.aether.android.data.ActivityItem
import app.aether.android.data.AgentRequest
import app.aether.android.data.ChatFile
import app.aether.android.data.FlowWaitingItem
import app.aether.android.data.Laptop
import app.aether.android.data.WaitingFlow
import app.aether.android.net.ConnectionState
import app.aether.android.net.Route
import app.aether.android.pair.MsgFingerprint
import app.aether.android.pair.PairingService
import app.aether.android.pair.parsePairUri
import app.aether.android.data.VaultEntry
import app.aether.android.data.canvasOverview
import app.aether.android.data.parseCanvas
import app.aether.android.ui.screens.CanvasActions
import app.aether.android.ui.screens.CanvasScreen
import app.aether.android.ui.screens.ChatActions
import app.aether.android.ui.screens.ChatScreen
import app.aether.android.ui.screens.HomeScreen
import app.aether.android.ui.screens.NoteActions
import app.aether.android.ui.screens.NoteScreen
import app.aether.android.ui.screens.PairScreen
import app.aether.android.ui.screens.SettingsActions
import app.aether.android.ui.screens.SettingsScreen
import app.aether.android.ui.screens.VaultActions
import app.aether.android.ui.screens.VaultScreen
import app.aether.android.ui.vm.CanvasState
import app.aether.android.ui.vm.NoteState
import app.aether.android.ui.vm.SettingsState
import app.aether.android.ui.vm.VaultState
import app.aether.android.ui.theme.AetherPalette
import app.aether.android.ui.theme.AetherTheme
import app.aether.android.ui.theme.Glut
import app.aether.android.ui.theme.Horizont
import app.aether.android.ui.theme.Morgen
import app.aether.android.ui.theme.Nordlicht
import app.aether.android.ui.vm.ChatState
import app.aether.android.ui.vm.HomeState
import app.aether.android.ui.vm.PairState
import app.aether.android.ui.vm.needsOf
import com.dropbox.differ.SimpleImageComparator
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.serialization.builtins.ListSerializer
import org.junit.Rule
import org.junit.rules.RuleChain
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Screenshots in Nordlicht (dark) and Morgen (light); the start page also in Horizont and Glut. Record: recordRoborazziDebug, check: verifyRoborazziDebug. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w360dp-h780dp-xhdpi")
class ScreenshotTest {
    val rule = createComposeRule()

    @get:Rule
    val chain: RuleChain = RuleChain.outerRule(ComposeHostActivity()).around(rule)

    /**
     * Half-transparent layers (disabled buttons) render with ±2/255 noise from run to run; a per-pixel tolerance of
     * 2 % ignores that, any visible change is far above it.
     */
    private val tolerant = RoborazziOptions(compareOptions = RoborazziOptions.CompareOptions(imageComparator = SimpleImageComparator(maxDistance = 0.02f)))

    private fun shot(name: String, palette: AetherPalette, content: @Composable () -> Unit) {
        rule.setContent { AetherTheme(palette) { content() } }
        rule.onRoot().captureRoboImage("src/test/screenshots/${name}_${palette.id}.png", roborazziOptions = tolerant)
    }

    private val activity = StrictJson.decodeFromString(ListSerializer(ActivityItem.serializer()), contractText("activity-waiting"))
    private val flows = listOf(
        WaitingFlow("Beispiel/Board.canvas", "g1", "Review-Runde", listOf(FlowWaitingItem("w1", "ask-first", "Antwort an „Prüfer“ weitergeben?", at = 1))),
    )
    private val home = HomeState(
        connection = ConnectionState.Online("192.168.1.20", Route.Wlan),
        laptopName = "Studio",
        needs = needsOf(activity, flows),
        recent = activity + activity.last().copy(path = "Assistent.chat", name = "Assistent", status = "working", line = "liest Willkommen.md"),
        loaded = true,
    )

    private val waitingChat = StrictJson.decodeFromString(ChatFile.serializer(), contractText("chats-get-waiting"))
    private val questionChat = waitingChat.copy(
        messages = waitingChat.messages.dropLast(1) + waitingChat.messages.last().copy(text = "Ich habe die Notiz gelesen. Zwei Wege bieten sich an:"),
    )
    private val runningChat: ChatFile = waitingChat.copy(
        messages = waitingChat.messages.dropLast(1) + waitingChat.messages.last().copy(
            status = "working",
            text = "Ich lege die **Gliederung** an:\n\n- Einleitung\n- Hauptteil mit `TODO`\n\nDafür brauche ich einen Befehl.",
            steps = waitingChat.messages.last().steps!! + waitingChat.messages.last().steps!!.last().copy(id = "s9", kind = "run", label = "führt aus: npm test", ok = null, endedAt = null),
        ),
        pending = listOf(AgentRequest.Permission("p1", "Bash", "Befehl ausführen: npm test", "npm test", always = "npm test in diesem Chat", at = 1)),
    )

    @Test fun pair_nordlicht() = shot("pair", Nordlicht) { PairScreen(PairState(), {}, {}, {}) }
    @Test fun pair_morgen() = shot("pair", Morgen) { PairScreen(PairState(), {}, {}, {}) }
    @Test fun pair_confirm_nordlicht() = shot("pair_confirm", Nordlicht) {
        PairScreen(PairState(confirm = parsePairUri("aether://pair?v=2&n=Studio&h=192.168.1.20,100.101.102.103&p=4518&fp=${"5f".repeat(32)}&c=123456")), {}, {}, {})
    }
    @Test fun pair_error_nordlicht() = shot("pair_error", Nordlicht) { PairScreen(PairState("aether://pair?v=2&…", message = MsgFingerprint), {}, {}, {}) }
    @Test fun pair_error_morgen() = shot("pair_error", Morgen) { PairScreen(PairState("aether://pair?v=2&…", message = MsgFingerprint), {}, {}, {}) }

    @Test fun home_nordlicht() = shot("home", Nordlicht) { HomeScreen(home, {}, {}, {}, {}, {}) }
    @Test fun home_morgen() = shot("home", Morgen) { HomeScreen(home, {}, {}, {}, {}, {}) }
    @Test fun home_horizont() = shot("home", Horizont) { HomeScreen(home, {}, {}, {}, {}, {}) }
    @Test fun home_glut() = shot("home", Glut) { HomeScreen(home, {}, {}, {}, {}, {}) }
    @Test fun home_offline_nordlicht() = shot("home_offline", Nordlicht) { HomeScreen(HomeState(ConnectionState.Offline("Laptop nicht erreichbar"), "Studio"), {}, {}, {}, {}, {}) }

    @Test fun chat_nordlicht() = shot("chat", Nordlicht) { ChatScreen(ChatState("Vom Handy.chat", runningChat, home.connection, loading = false), ChatActions()) }
    @Test fun chat_morgen() = shot("chat", Morgen) { ChatScreen(ChatState("Vom Handy.chat", runningChat, home.connection, loading = false), ChatActions()) }
    @Test fun chat_question_nordlicht() = shot("chat_question", Nordlicht) { ChatScreen(ChatState("Vom Handy.chat", questionChat, home.connection, loading = false), ChatActions()) }
    @Test fun chat_question_morgen() = shot("chat_question", Morgen) { ChatScreen(ChatState("Vom Handy.chat", questionChat, home.connection, loading = false), ChatActions()) }

    private val tree = StrictJson.decodeFromString(VaultEntry.serializer(), contractText("vault-tree"))
    private val vault = VaultState(tree = tree, expanded = setOf("Beispiel"), current = "Beispiel", loading = false)

    @Test fun vault_nordlicht() = shot("vault", Nordlicht) { VaultScreen(vault, VaultActions()) }
    @Test fun vault_morgen() = shot("vault", Morgen) { VaultScreen(vault, VaultActions()) }

    private val markdown = """
        # Wochenplan

        Das Wichtigste zuerst: **Review am Donnerstag**, danach der Release.

        ## Aufgaben
        - [x] Entwurf schreiben
        - [ ] Rückmeldungen einarbeiten
        - Tests mit `npm test` laufen lassen

        > Nicht vergessen: Backup vor dem Release.

        1. Vorbereiten
        2. Prüfen
    """.trimIndent()
    private val note = NoteState("Beispiel/Wochenplan.md", saved = markdown, draft = markdown, loading = false)
    private val conflict = note.copy(draft = markdown + "\n- Neuer Punkt vom Handy", editing = true, conflict = true)

    @Test fun note_nordlicht() = shot("note", Nordlicht) { NoteScreen(note, NoteActions()) }
    @Test fun note_morgen() = shot("note", Morgen) { NoteScreen(note, NoteActions()) }
    @Test fun note_conflict_nordlicht() = shot("note_conflict", Nordlicht) { NoteScreen(conflict, NoteActions()) }
    @Test fun note_conflict_morgen() = shot("note_conflict", Morgen) { NoteScreen(conflict, NoteActions()) }

    private val canvas = CanvasState(
        "Beispiel/Review.canvas",
        canvasOverview(
            parseCanvas(
                """{"nodes":[
                  {"id":"g","type":"group","label":"Review-Runde","x":0,"y":0,"width":900,"height":500,"flow":{}},
                  {"id":"a","type":"file","file":"Beispiel/Autor.chat","x":40,"y":60,"width":380,"height":400},
                  {"id":"b","type":"file","file":"Beispiel/Prüfer.chat","x":460,"y":60,"width":380,"height":400},
                  {"id":"n","type":"file","file":"Beispiel/Ideen.md","x":1000,"y":0,"width":380,"height":300},
                  {"id":"k","type":"file","file":"Beispiel/Gewohnheiten.html","x":1000,"y":400,"width":380,"height":300},
                  {"id":"l","type":"link","url":"https://example.org/seite","x":1000,"y":800,"width":300,"height":200}
                ],"edges":[
                  {"id":"e1","fromNode":"a","toNode":"b","mode":"ask-first"},
                  {"id":"e2","fromNode":"b","toNode":"a","label":"Nachbessern","when":"FAIL"}
                ]}""",
            ),
        ),
        waiting = mapOf("g" to listOf("Antwort an „Prüfer“ weitergeben?")),
        loading = false,
    )

    @Test fun canvas_nordlicht() = shot("canvas", Nordlicht) { CanvasScreen(canvas, CanvasActions()) }
    @Test fun canvas_morgen() = shot("canvas", Morgen) { CanvasScreen(canvas, CanvasActions()) }

    private val settings = SettingsState(
        laptop = Laptop("Studio", listOf("192.168.1.20", "100.101.102.103"), 4518, "5f".repeat(32)),
        connection = ConnectionState.Online("192.168.1.20", Route.Wlan),
        keepAlive = true,
    )

    @Test fun settings_nordlicht() = shot("settings", Nordlicht) { SettingsScreen(settings, "nordlicht", "0.1.0", SettingsActions()) }
    @Test fun settings_morgen() = shot("settings", Morgen) { SettingsScreen(settings, "morgen", "0.1.0", SettingsActions()) }

    @Test
    fun pairingLeadsToStartAndTabsSwitch() {
        val repo = FakeRepository()
        repo.laptop.value = null
        repo.activityItems = activity
        val pairer = PairingService { repo.laptop.value = Laptop(it.name, it.hosts, it.port, it.fingerprint) }
        rule.setContent { AetherTheme(Nordlicht) { AetherApp("nordlicht", {}, repo, pairer) } }
        rule.onNodeWithText("Aether koppeln").assertExists()
        rule.onAllNodes(hasSetTextAction()).onFirst()
            .performTextInput("aether://pair?v=2&n=Studio&h=192.168.1.20&p=4518&fp=${"ab".repeat(32)}&c=123456")
        rule.onNodeWithText("Mit Adresse koppeln").performClick()
        rule.onNodeWithText("Mit diesem Laptop koppeln?").assertExists()
        rule.onNodeWithText("Koppeln").performClick()
        rule.waitUntil(5_000) { rule.onAllNodes(androidx.compose.ui.test.hasText("Braucht dich")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText("Welche Variante soll ich nehmen?").assertExists()
        rule.onNodeWithText("Vault").performClick()
        rule.onNodeWithText("Der Vault ist leer").assertExists()
        rule.onNodeWithText("Einstellungen").performClick()
        rule.onNodeWithText("Farbwelt").assertExists()
    }

    @Test
    fun openingAChatShowsItsHistory() {
        val repo = FakeRepository()
        repo.activityItems = activity
        repo.chats["Vom Handy.chat"] = questionChat
        rule.setContent { AetherTheme(Nordlicht) { AetherApp("nordlicht", {}, repo, { }, openChat = "Vom Handy.chat") } }
        rule.waitUntil(5_000) { rule.onAllNodes(androidx.compose.ui.test.hasText("Eine frage bitte")).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText("Schlicht").performClick()
        rule.onNodeWithText("Antworten").performClick()
        rule.waitUntil(5_000) { repo.answers.isNotEmpty() }
    }
}
