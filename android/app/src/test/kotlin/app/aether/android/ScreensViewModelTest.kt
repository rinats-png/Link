package app.aether.android

import app.aether.android.data.FileContent
import app.aether.android.data.FlowWaitingItem
import app.aether.android.data.SearchHit
import app.aether.android.data.ServerEvent
import app.aether.android.data.VaultEntry
import app.aether.android.data.WaitingFlow
import app.aether.android.data.canvasOverview
import app.aether.android.data.kindOfPath
import app.aether.android.data.parseCanvas
import app.aether.android.net.ApiException
import app.aether.android.ui.vm.CanvasViewModel
import app.aether.android.ui.vm.MsgBadName
import app.aether.android.ui.vm.MsgConflict
import app.aether.android.ui.vm.MsgEmptyName
import app.aether.android.ui.vm.NoteViewModel
import app.aether.android.ui.vm.SettingsViewModel
import app.aether.android.ui.vm.VaultViewModel
import app.aether.android.ui.vm.shortFingerprint
import app.aether.android.ui.vm.treeRows
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The vault, note, canvas and settings screens' logic against an in-memory laptop ([FakeRepository]). */
@OptIn(ExperimentalCoroutinesApi::class)
class ScreensViewModelTest {
    @Before
    fun main() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After
    fun reset() = Dispatchers.resetMain()

    private fun repoWithTree() = FakeRepository().apply {
        root = StrictJson.decodeFromString(VaultEntry.serializer(), contractText("vault-tree"))
    }

    // ───────────── Note ─────────────

    private fun repoWithNote(content: String = "# Alt", mtime: Double = 10.5) = FakeRepository().apply { files["N.md"] = FileContent("N.md", content, mtime) }

    @Test
    fun noteSavesWithTheMtimeItRead() {
        val repo = repoWithNote()
        val vm = NoteViewModel(repo, "N.md")
        assertEquals("# Alt", vm.state.value.draft)
        assertFalse(vm.state.value.dirty)
        vm.edit("# Neu")
        assertTrue(vm.state.value.dirty)
        vm.save()
        assertEquals(Triple("N.md", "# Neu", 10.5), repo.writes.single())
        assertFalse(vm.state.value.dirty)
        assertTrue(vm.state.value.justSaved)
        // The next save sends the mtime of the write before (12.0), not the old one.
        vm.edit("# Neuer")
        vm.save()
        assertEquals(12.0, repo.writes.last().third)
    }

    @Test
    fun noteConflictOffersReloadOrOverwrite() {
        val repo = repoWithNote()
        val vm = NoteViewModel(repo, "N.md")
        vm.edit("Meine Fassung")
        repo.files["N.md"] = FileContent("N.md", "Laptop-Fassung", 99.25) // someone wrote on the laptop

        vm.save()
        assertTrue(vm.state.value.conflict)
        assertTrue(repo.writes.isEmpty())
        assertEquals("Meine Fassung", vm.state.value.draft) // the edits are kept
        assertTrue(MsgConflict.contains("Laptop"))

        vm.overwrite()
        assertEquals(Triple("N.md", "Meine Fassung", 99.25), repo.writes.single()) // against the laptop's mtime from the 409
        assertFalse(vm.state.value.conflict)
        assertFalse(vm.state.value.dirty)

        // "Neu laden" takes the laptop's version and drops the edits.
        vm.edit("Nochmal anders")
        repo.files["N.md"] = FileContent("N.md", "Dritte Fassung", 200.0)
        vm.save()
        assertTrue(vm.state.value.conflict)
        vm.reload()
        assertEquals("Dritte Fassung", vm.state.value.draft)
        assertFalse(vm.state.value.conflict)
        assertFalse(vm.state.value.dirty)
        vm.edit("Danach")
        vm.save()
        assertEquals(200.0, repo.writes.last().third)
    }

    @Test
    fun overwriteStillStopsWhenTheFileChangedAgain() {
        val repo = repoWithNote()
        val vm = NoteViewModel(repo, "N.md")
        vm.edit("Meine")
        repo.files["N.md"] = FileContent("N.md", "A", 50.0)
        vm.save()
        repo.files["N.md"] = FileContent("N.md", "B", 60.0) // and again, while the choice is showing
        vm.overwrite()
        assertTrue(vm.state.value.conflict)
        assertTrue(repo.writes.isEmpty())
        vm.overwrite()
        assertEquals(60.0, repo.writes.single().third)
    }

    @Test
    fun leavingAsksOnlyWithUnsavedChanges() {
        val repo = repoWithNote()
        val vm = NoteViewModel(repo, "N.md")
        var left = 0
        vm.requestLeave { left++ }
        assertEquals(1, left)
        assertFalse(vm.state.value.askLeave)

        vm.edit("Geändert")
        vm.requestLeave { left++ }
        assertEquals(1, left)
        assertTrue(vm.state.value.askLeave)

        vm.stay()
        assertFalse(vm.state.value.askLeave)
        assertTrue(vm.state.value.dirty)

        vm.requestLeave { left++ }
        vm.discardAndLeave()
        assertEquals(2, left)
        assertFalse(vm.state.value.dirty)
        assertTrue(repo.writes.isEmpty())

        vm.edit("Wichtig")
        vm.requestLeave { left++ }
        vm.saveAndLeave()
        assertEquals(3, left)
        assertEquals("Wichtig", repo.writes.single().second)
    }

    @Test
    fun savingOnLeaveStaysWhenThereIsAConflictOrAnError() {
        val repo = repoWithNote()
        val vm = NoteViewModel(repo, "N.md")
        var left = 0
        vm.edit("Meine")
        repo.files["N.md"] = FileContent("N.md", "Laptop", 70.0)
        vm.requestLeave { left++ }
        vm.saveAndLeave()
        assertEquals(0, left)
        assertTrue(vm.state.value.conflict)

        vm.reload()
        vm.edit("Neu")
        repo.failWrite = ApiException(0, "Laptop nicht erreichbar.")
        vm.requestLeave { left++ }
        vm.saveAndLeave()
        assertEquals(0, left)
        assertEquals("Laptop nicht erreichbar.", vm.state.value.error)
        assertTrue(vm.state.value.dirty)
    }

    @Test
    fun aChangeOnTheLaptopReloadsAnUntouchedNoteAndWarnsOtherwise() {
        val repo = repoWithNote()
        val vm = NoteViewModel(repo, "N.md")
        repo.files["N.md"] = FileContent("N.md", "Vom Laptop", 77.0)
        repo.events.tryEmit(ServerEvent.VaultChanged(listOf("Anderes.md")))
        assertEquals("# Alt", vm.state.value.draft)
        repo.events.tryEmit(ServerEvent.VaultChanged(listOf("N.md")))
        assertEquals("Vom Laptop", vm.state.value.draft)

        vm.edit("Eigene Änderung")
        repo.files["N.md"] = FileContent("N.md", "Schon wieder", 88.0)
        repo.events.tryEmit(ServerEvent.VaultChanged(listOf("N.md")))
        assertEquals("Eigene Änderung", vm.state.value.draft)
        assertTrue(vm.state.value.changedOnLaptop)
        vm.save()
        assertTrue(vm.state.value.conflict)
    }

    @Test
    fun aNoteThatCannotBeReadShowsTheServersMessage() {
        val repo = FakeRepository()
        val vm = NoteViewModel(repo, "Weg.md")
        assertEquals("Nicht gefunden", vm.state.value.error)
        assertFalse(vm.state.value.loaded)
        vm.edit("x")
        vm.save()
        assertTrue(repo.writes.isEmpty()) // nothing was loaded, nothing is written over it
    }

    // ───────────── Vault ─────────────

    @Test
    fun vaultTreeOpensFoldersAndMakesThemTheTarget() {
        val vm = VaultViewModel(repoWithTree())
        val tree = vm.state.value.tree!!
        assertEquals(listOf("Beispiel", "Vorlagen", "Assistent", "Willkommen"), treeRows(tree, vm.state.value.expanded).map { it.entry.name })
        assertEquals("Vault", vm.state.value.currentName)

        val beispiel = tree.children!!.first()
        vm.toggle(beispiel)
        assertEquals("Beispiel", vm.state.value.current)
        val rows = treeRows(tree, vm.state.value.expanded)
        assertEquals(10, rows.size)
        assertEquals(1, rows.first { it.entry.name == "Board" }.depth)
        vm.toggle(beispiel)
        assertEquals(4, treeRows(tree, vm.state.value.expanded).size)
    }

    @Test
    fun vaultOpensWhatThePhoneCanAndExplainsTheRest() {
        val vm = VaultViewModel(repoWithTree())
        val opened = mutableListOf<Pair<String, String>>()
        vm.open("Beispiel/Ideen.md", "note") { p, k -> opened += p to k }
        vm.open("Assistent.chat", "chat") { p, k -> opened += p to k }
        vm.open("Beispiel/Board.canvas", "canvas") { p, k -> opened += p to k }
        assertEquals(3, opened.size)
        assertNull(vm.state.value.notice)
        vm.open("Beispiel/Gewohnheiten.html", "card") { p, k -> opened += p to k }
        assertEquals(3, opened.size)
        assertEquals("„Gewohnheiten“ (Karte) lässt sich nur am Rechner öffnen.", vm.state.value.notice)
    }

    @Test
    fun vaultCreatesInTheCurrentFolder() {
        val repo = repoWithTree()
        val vm = VaultViewModel(repo)
        var made: VaultEntry? = null
        vm.create("note", "  ") { made = it }
        assertEquals(Triple("", "note", null), repo.createdEntries.last())
        assertEquals("Neue Notiz.md", made!!.path)

        vm.toggle(vm.state.value.tree!!.children!!.first())
        vm.create("chat", "Gedanken")
        assertEquals(Triple("Beispiel", "chat", "Gedanken"), repo.createdEntries.last())
        vm.create("folder", "Neu") { }
        assertEquals("Beispiel/Neu", vm.state.value.current)
        assertTrue("Beispiel/Neu" in vm.state.value.expanded)
    }

    @Test
    fun vaultRenamesKeepingTheExtensionAndChecksTheName() {
        val repo = repoWithTree()
        val vm = VaultViewModel(repo)
        val ideen = vm.state.value.tree!!.children!!.first().children!!.first { it.name == "Ideen" }
        vm.rename(ideen, "Einfälle")
        assertEquals("Beispiel/Ideen.md" to "Beispiel/Einfälle.md", repo.moves.single())
        vm.rename(ideen, "Einfälle.md") // typed with the extension: not doubled
        assertEquals("Beispiel/Einfälle.md", repo.moves.last().second)
        vm.rename(ideen, "   ")
        assertEquals(MsgEmptyName, vm.state.value.error)
        vm.rename(ideen, "a/b")
        assertEquals(MsgBadName, vm.state.value.error)
        assertEquals(2, repo.moves.size)
        vm.rename(ideen, "Ideen") // unchanged: no call
        assertEquals(2, repo.moves.size)

        // A folder keeps the open state under its new name.
        val folder = vm.state.value.tree!!.children!!.first()
        vm.toggle(folder)
        vm.rename(folder, "Beispiele")
        assertEquals("Beispiel" to "Beispiele", repo.moves.last())
        assertEquals("Beispiele", vm.state.value.current)
        assertTrue("Beispiele" in vm.state.value.expanded)
    }

    @Test
    fun vaultDeletesAndShowsTheServersGermanRefusal() {
        val repo = repoWithTree()
        val vm = VaultViewModel(repo)
        val folder = vm.state.value.tree!!.children!!.first()
        vm.toggle(folder)
        vm.delete(folder)
        assertEquals(listOf("Beispiel"), repo.deleted)
        assertEquals("", vm.state.value.current)
        assertFalse("Beispiel" in vm.state.value.expanded)

        val chat = vm.state.value.tree!!.children!!.first { it.kind == "chat" }
        repo.failWith = ApiException(403, "Das gibt es nur am Rechner.")
        vm.delete(chat)
        assertEquals("Das gibt es nur am Rechner.", vm.state.value.error)
        vm.dismissMessages()
        assertNull(vm.state.value.error)
        vm.rename(chat, "Anders")
        assertEquals("Das gibt es nur am Rechner.", vm.state.value.error)
        vm.create("note", "x")
        assertEquals(1, repo.deleted.size)
    }

    @Test
    fun vaultSearchUsesTheServerAndClearsWithTheQuery() {
        val repo = repoWithTree()
        repo.hits = listOf(SearchHit("Willkommen.md", "note", snippet = "… willkommen …"))
        val vm = VaultViewModel(repo, debounceMs = 0)
        vm.onQuery("will")
        assertEquals("Willkommen.md", vm.state.value.hits!!.single().path)
        vm.onQuery("")
        assertNull(vm.state.value.hits)
        repo.failWith = ApiException(0, "Laptop nicht erreichbar.")
        vm.onQuery("will")
        assertEquals("Laptop nicht erreichbar.", vm.state.value.error)
    }

    @Test
    fun vaultFollowsChangesOnTheLaptop() {
        val repo = repoWithTree()
        val vm = VaultViewModel(repo)
        val beispiel = vm.state.value.tree!!.children!!.first()
        vm.toggle(beispiel)
        repo.root = repo.root.copy(children = repo.root.children!!.drop(1)) // the folder was deleted on the laptop
        repo.events.tryEmit(ServerEvent.VaultChanged(listOf("Beispiel")))
        assertEquals("", vm.state.value.current)
        assertEquals(3, vm.state.value.tree!!.children!!.size)
        repo.failWith = ApiException(0, "Laptop nicht erreichbar.")
        vm.refresh()
        assertEquals("Laptop nicht erreichbar.", vm.state.value.error)
        assertNotNull(vm.state.value.tree)
    }

    // ───────────── Canvas ─────────────

    private val canvasJson = """
    {"nodes":[
      {"id":"g","type":"group","label":"Review-Runde","x":0,"y":0,"width":900,"height":500,"flow":{"brief":"Prüfen"}},
      {"id":"a","type":"file","file":"Beispiel/Autor.chat","x":40,"y":60,"width":380,"height":400},
      {"id":"b","type":"file","file":"Beispiel/Prüfer.chat","x":460,"y":60,"width":380,"height":400},
      {"id":"n","type":"file","file":"Beispiel/Ideen.md","x":1000,"y":0,"width":380,"height":300},
      {"id":"k","type":"file","file":"Beispiel/Gewohnheiten.html","x":1000,"y":400,"width":380,"height":300},
      {"id":"t","type":"text","text":"**Bedienung**\n\n- Ziehen","x":1000,"y":800,"width":300,"height":200},
      {"id":"l","type":"link","url":"https://example.org/seite","x":1000,"y":1100,"width":300,"height":200}
    ],"edges":[
      {"id":"e1","fromNode":"a","toNode":"b","mode":"ask-first"},
      {"id":"e2","fromNode":"b","toNode":"a","label":"Nachbessern","when":"FAIL"},
      {"id":"e3","fromNode":"n","toNode":"t"}
    ]}"""

    @Test
    fun canvasOverviewGroupsElementsAndWritesArrowsAsAToB() {
        val o = canvasOverview(parseCanvas(canvasJson))
        val g = o.groups.single()
        assertEquals("Review-Runde", g.title)
        assertTrue(g.flow)
        assertEquals(listOf("Autor", "Prüfer"), g.items.map { it.title })
        assertEquals(listOf("Autor" to "Prüfer", "Prüfer" to "Autor"), g.arrows.map { it.from to it.to })
        assertEquals("fragt dich zuerst", g.arrows[0].note)
        assertEquals("Nachbessern · nur bei FAIL", g.arrows[1].note)
        assertEquals(listOf("Ideen", "Gewohnheiten", "Bedienung", "example.org"), o.loose.map { it.title })
        assertEquals(listOf("note", "card", "text", "link"), o.loose.map { it.kind })
        assertEquals(listOf("Ideen" to "Bedienung"), o.looseArrows.map { it.from to it.to })
        assertFalse(o.empty)
        assertTrue(canvasOverview(parseCanvas("")).empty)
        assertEquals("canvas", kindOfPath("Beispiel/Board.canvas"))
        assertEquals("other", kindOfPath("Makefile"))
        assertEquals("other", kindOfPath(".hidden"))
        assertEquals("image", kindOfPath("Bilder/Foto.JPG"))
    }

    @Test
    fun canvasShowsWaitingFlowsAndOpensWhatThePhoneCan() {
        val repo = FakeRepository()
        repo.files["Board.canvas"] = FileContent("Board.canvas", canvasJson, 1.0)
        repo.flows = listOf(
            WaitingFlow("Board.canvas", "g", "Review-Runde", listOf(FlowWaitingItem("w1", "ask-first", "Antwort an „Prüfer“ weitergeben?", at = 1))),
            WaitingFlow("Anderes.canvas", "x", "Fremd", listOf(FlowWaitingItem("w2", "ask-first", "nicht hier", at = 1))),
        )
        val vm = CanvasViewModel(repo, "Board.canvas")
        val s = vm.state.value
        assertEquals("Board", s.title)
        assertEquals(mapOf("g" to listOf("Antwort an „Prüfer“ weitergeben?")), s.waiting)

        val opened = mutableListOf<Pair<String, String>>()
        val items = s.overview!!.let { it.groups.single().items + it.loose }
        vm.open(items.first { it.title == "Autor" }) { p, k -> opened += p to k }
        vm.open(items.first { it.title == "Ideen" }) { p, k -> opened += p to k }
        assertEquals(listOf("Beispiel/Autor.chat" to "chat", "Beispiel/Ideen.md" to "note"), opened)
        vm.open(items.first { it.title == "Gewohnheiten" }) { p, k -> opened += p to k }
        assertEquals(2, opened.size)
        assertEquals("„Gewohnheiten“ (Karte) lässt sich nur am Rechner öffnen.", vm.state.value.notice)
        vm.open(items.first { it.kind == "text" }) { p, k -> opened += p to k }
        assertEquals(2, opened.size)
    }

    @Test
    fun canvasReportsUnreadableFilesInGerman() {
        val repo = FakeRepository()
        repo.files["Kaputt.canvas"] = FileContent("Kaputt.canvas", "{kein json", 1.0)
        assertEquals("Die Canvas-Datei lässt sich nicht lesen.", CanvasViewModel(repo, "Kaputt.canvas").state.value.error)
        repo.failWith = ApiException(413, "Datei ist zu groß")
        assertEquals("Datei ist zu groß", CanvasViewModel(repo, "Kaputt.canvas").state.value.error)
    }

    // ───────────── Settings ─────────────

    @Test
    fun settingsKeepAliveAndUnpair() {
        val repo = FakeRepository()
        val vm = SettingsViewModel(repo)
        assertEquals("Studio", vm.state.value.laptop!!.name)
        assertFalse(vm.state.value.keepAlive)
        vm.setKeepAlive(true)
        assertTrue(repo.keepAlive.value)
        assertTrue(vm.state.value.keepAlive)
        vm.unpair()
        assertNull(repo.laptop.value)
        assertNull(vm.state.value.laptop)
    }

    @Test
    fun fingerprintIsShortenedForPeople() {
        assertEquals("5F5F 5F5F … 5F5F 5F5F", shortFingerprint("5f".repeat(32)))
        assertEquals("ABCD", shortFingerprint("abcd"))
    }
}
