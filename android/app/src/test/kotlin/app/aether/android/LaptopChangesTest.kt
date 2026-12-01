package app.aether.android

import app.aether.android.data.AgentAnswer
import app.aether.android.data.ChatFile
import app.aether.android.data.FileContent
import app.aether.android.data.MsgDeletedOnLaptop
import app.aether.android.data.ServerEvent
import app.aether.android.data.movedPath
import app.aether.android.pair.PairInfo
import app.aether.android.ui.vm.Approval
import app.aether.android.ui.vm.ApprovalGuard
import app.aether.android.ui.vm.CanvasViewModel
import app.aether.android.ui.vm.ChatViewModel
import app.aether.android.ui.vm.NoteViewModel
import app.aether.android.ui.vm.PairViewModel
import app.aether.android.ui.vm.SettingsViewModel
import app.aether.android.ui.vm.lockHintShown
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

/** What happens on the laptop while a screen is open (rename, delete), confirming permissions, pairing and unpairing. */
@OptIn(ExperimentalCoroutinesApi::class)
class LaptopChangesTest {
    @Before
    fun main() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After
    fun reset() = Dispatchers.resetMain()

    private fun chat(name: String = "chats-get", permission: String? = null): ChatFile =
        StrictJson.decodeFromString(ChatFile.serializer(), contractText(name)).let { if (permission != null) it.copy(permission = permission) else it }

    // ───────────── Rename / move on the laptop ─────────────

    @Test
    fun movedPathFollowsTheFileAndFoldersAboveIt() {
        assertEquals("B.chat", movedPath("A.chat", "A.chat", "B.chat"))
        assertEquals("Neu/Sub/A.md", movedPath("Alt/Sub/A.md", "Alt", "Neu"))
        assertNull(movedPath("Alter/A.md", "Alt", "Neu"))
        assertNull(movedPath("X.md", "A.chat", "B.chat"))
    }

    @Test
    fun chatFollowsARenameOnTheLaptop() {
        val repo = FakeRepository()
        repo.chats["A.chat"] = chat()
        val vm = ChatViewModel(repo, "A.chat")
        repo.chats["Ordner/B.chat"] = repo.chats.remove("A.chat")!!
        repo.events.tryEmit(ServerEvent.VaultMoved("A.chat", "Ordner/B.chat"))
        assertEquals("Ordner/B.chat", vm.state.value.path)
        assertEquals("B", vm.state.value.title)
        vm.send("Hallo")
        vm.stop()
        assertEquals("Ordner/B.chat" to "Hallo", repo.sent.single())
        assertEquals(listOf("Ordner/B.chat"), repo.stopped)
        // Events now count for the new path.
        repo.events.tryEmit(ServerEvent.ChatStatus("Ordner/B.chat", "waiting"))
        assertFalse(vm.state.value.deleted)
    }

    @Test
    fun chatDeletedOnTheLaptopSaysSoAndSendsNothing() {
        val repo = FakeRepository()
        repo.chats["A.chat"] = chat()
        val vm = ChatViewModel(repo, "A.chat")
        repo.events.tryEmit(ServerEvent.VaultChanged(listOf("A.chat")))
        assertFalse(vm.state.value.deleted) // still there: only changed
        repo.chats.remove("A.chat")
        repo.events.tryEmit(ServerEvent.VaultChanged(listOf("A.chat")))
        assertTrue(vm.state.value.deleted)
        assertNotNull(vm.state.value.chat) // the history stays readable
        vm.send("Hallo")
        vm.stop()
        assertTrue(repo.sent.isEmpty())
        assertTrue(repo.stopped.isEmpty())

        val other = ChatViewModel(repo.apply { chats["C.chat"] = chat() }, "Ordner/C.chat")
        assertTrue(other.state.value.deleted) // 404 on opening reads as deleted, not as an error
        assertNull(other.state.value.error)
        val third = ChatViewModel(repo.apply { chats["Ordner/D.chat"] = chat() }, "Ordner/D.chat")
        repo.events.tryEmit(ServerEvent.VaultDeleted("Ordner"))
        assertTrue(third.state.value.deleted)
    }

    @Test
    fun noteFollowsARenameAndSavesUnderTheNewName() {
        val repo = FakeRepository()
        repo.files["A.md"] = FileContent("A.md", "# Alt", 10.5)
        val vm = NoteViewModel(repo, "A.md")
        repo.files["B.md"] = repo.files.remove("A.md")!!.copy(path = "B.md")
        // The watcher may report the old name first: that reads as deleted until the move arrives.
        repo.events.tryEmit(ServerEvent.VaultChanged(listOf("A.md")))
        assertTrue(vm.state.value.deleted)
        repo.events.tryEmit(ServerEvent.VaultMoved("A.md", "B.md"))
        assertEquals("B", vm.state.value.title)
        assertFalse(vm.state.value.deleted)
        vm.edit("# Neu")
        vm.save()
        assertEquals(Triple("B.md", "# Neu", 10.5), repo.writes.single())
        assertNull(repo.files["A.md"])
    }

    @Test
    fun savingANoteDeletedOnTheLaptopDoesNotCreateItSilently() {
        val repo = FakeRepository()
        repo.files["A.md"] = FileContent("A.md", "# Alt", 10.5)
        val vm = NoteViewModel(repo, "A.md")
        vm.edit("# Meine Fassung")
        // Deleted without an event reaching the phone: the save itself notices.
        repo.files.remove("A.md")
        vm.save()
        assertTrue(repo.writes.isEmpty())
        assertTrue(vm.state.value.deleted)
        assertEquals("# Meine Fassung", vm.state.value.draft)
        vm.save()
        assertTrue(repo.writes.isEmpty())
        // Only on purpose: "Neu anlegen".
        vm.recreate()
        assertEquals(Triple("A.md", "# Meine Fassung", null), repo.writes.single())
        assertFalse(vm.state.value.deleted)
        assertFalse(vm.state.value.dirty)
    }

    @Test
    fun noteDeletedOnTheLaptopIsShownAtOnce() {
        val repo = FakeRepository()
        repo.files["A.md"] = FileContent("A.md", "# Alt", 10.5)
        val vm = NoteViewModel(repo, "A.md")
        repo.files.remove("A.md")
        repo.events.tryEmit(ServerEvent.VaultChanged(listOf("A.md")))
        assertTrue(vm.state.value.deleted)
        assertEquals("# Alt", vm.state.value.draft)
    }

    @Test
    fun canvasFollowsARenameAndReportsDeletion() {
        val repo = FakeRepository()
        repo.files["A.canvas"] = FileContent("A.canvas", """{"nodes":[],"edges":[]}""", 1.0)
        val vm = CanvasViewModel(repo, "A.canvas")
        repo.files["B.canvas"] = repo.files.remove("A.canvas")!!
        repo.events.tryEmit(ServerEvent.VaultMoved("A.canvas", "B.canvas"))
        assertEquals("B", vm.state.value.title)
        assertNotNull(vm.state.value.overview)
        repo.files.remove("B.canvas")
        repo.events.tryEmit(ServerEvent.VaultChanged(listOf("B.canvas")))
        assertEquals(MsgDeletedOnLaptop, vm.state.value.error)
        assertNull(vm.state.value.overview)
    }

    // ───────────── Confirming permissions ─────────────

    private class Guard(var answer: Approval) : ApprovalGuard {
        val asked = mutableListOf<String>()
        override suspend fun confirm(reason: String): Approval { asked += reason; return answer }
    }

    @Test
    fun allowingInAChatWithEditRightsNeedsTheOwner() {
        val repo = FakeRepository()
        repo.chats["A.chat"] = chat("chats-get-waiting", permission = "edits")
        val guard = Guard(Approval.Cancelled)
        val vm = ChatViewModel(repo, "A.chat", guard)
        vm.answerPermission("p-1", "allow")
        assertEquals(1, guard.asked.size)
        assertTrue(repo.answers.isEmpty()) // cancelled: nothing allowed
        guard.answer = Approval.Confirmed
        vm.answerPermission("p-1", "always")
        assertEquals(AgentAnswer.Permission("always"), repo.answers.single().third)
        // Denying never asks.
        vm.answerPermission("p-2", "deny")
        assertEquals(2, guard.asked.size)
        assertEquals(AgentAnswer.Permission("deny"), repo.answers.last().third)
    }

    @Test
    fun chatsThatOnlyAskOrReadNeedNoConfirmation() {
        for (permission in listOf("ask", "readonly")) {
            val repo = FakeRepository()
            repo.chats["A.chat"] = chat(permission = permission)
            val guard = Guard(Approval.Cancelled)
            ChatViewModel(repo, "A.chat", guard).answerPermission("p-1", "allow")
            assertTrue(guard.asked.isEmpty())
            assertEquals(AgentAnswer.Permission("allow"), repo.answers.single().third)
        }
    }

    @Test
    fun withoutAScreenLockTheAppAsksItselfAndHintsOnce() {
        lockHintShown = false
        val repo = FakeRepository()
        repo.chats["A.chat"] = chat(permission = "full")
        val vm = ChatViewModel(repo, "A.chat", Guard(Approval.NoLock))
        vm.answerPermission("p-1", "allow")
        val c = vm.state.value.confirm!!
        assertTrue(c.hint)
        assertTrue(repo.answers.isEmpty())
        vm.cancelApproval()
        assertNull(vm.state.value.confirm)
        assertTrue(repo.answers.isEmpty())
        vm.answerPermission("p-1", "allow")
        assertFalse(vm.state.value.confirm!!.hint)
        vm.confirmApproval()
        assertEquals(AgentAnswer.Permission("allow"), repo.answers.single().third)
        assertNull(vm.state.value.confirm)
    }

    // ───────────── Pairing, unpairing ─────────────

    private val good = "aether://pair?v=2&n=Studio&h=192.168.1.20,100.100.1.2&p=4518&fp=${"ab".repeat(32)}&c=123456"

    @Test
    fun pairingShowsTheLaptopBeforeSendingTheCode() {
        val seen = mutableListOf<PairInfo>()
        val vm = PairViewModel({ seen += it })
        vm.pair(good)
        assertTrue(seen.isEmpty())
        val shown = vm.state.value.confirm!!
        assertEquals("Studio", shown.name)
        assertEquals(listOf("192.168.1.20", "100.100.1.2"), shown.hosts)
        vm.cancel()
        assertNull(vm.state.value.confirm)
        assertTrue(seen.isEmpty())
        vm.pair(good)
        vm.confirm()
        assertEquals("Studio", seen.single().name)
        assertTrue(vm.state.value.done)
    }

    @Test
    fun unpairingEndsUnpairedEvenWhenTheLaptopDidNotConfirm() {
        val repo = FakeRepository()
        repo.unpairConfirmed = false
        val vm = SettingsViewModel(repo)
        vm.unpair()
        assertNull(repo.laptop.value)
        assertFalse(vm.state.value.unpairing)
    }
}
