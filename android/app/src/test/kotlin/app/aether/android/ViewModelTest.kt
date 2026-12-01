package app.aether.android

import app.aether.android.data.ActivityItem
import app.aether.android.data.AgentAnswer
import app.aether.android.data.AgentRequest
import app.aether.android.data.ChatFile
import app.aether.android.data.ServerEvent
import app.aether.android.data.WaitingFlow
import app.aether.android.data.parseEvent
import app.aether.android.net.ApiException
import app.aether.android.pair.PairException
import app.aether.android.pair.PairInfo
import app.aether.android.pair.PairingService
import app.aether.android.ui.vm.ChatViewModel
import app.aether.android.ui.vm.HomeViewModel
import app.aether.android.ui.vm.MsgQueued
import app.aether.android.ui.vm.PairViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class ViewModelTest {
    @Before
    fun main() = Dispatchers.setMain(UnconfinedTestDispatcher())

    @After
    fun reset() = Dispatchers.resetMain()

    private val good = "aether://pair?v=2&n=Studio&h=192.168.1.20&p=4518&fp=${"ab".repeat(32)}&c=123456"

    @Test
    fun pairViewModelChecksTheAddressThenPairs() {
        val seen = mutableListOf<PairInfo>()
        val vm = PairViewModel({ seen += it })
        vm.onAddress("https://example.org")
        vm.submit()
        assertTrue(vm.state.value.message!!.contains("keine Kopplungsadresse"))
        assertTrue(seen.isEmpty())
        vm.pair(good)
        vm.confirm()
        assertEquals("Studio", seen.single().name)
        assertTrue(vm.state.value.done)
        assertNull(vm.state.value.message)
    }

    @Test
    fun pairViewModelShowsThePairingError() {
        val vm = PairViewModel(PairingService { throw PairException("Der Kopplungscode ist abgelaufen.") }, notice = "Bitte neu koppeln.")
        assertEquals("Bitte neu koppeln.", vm.state.value.message)
        vm.pair(good)
        vm.confirm()
        assertEquals("Der Kopplungscode ist abgelaufen.", vm.state.value.message)
        assertFalse(vm.state.value.done)
        assertFalse(vm.state.value.busy)
    }

    private fun activity(name: String) = StrictJson.decodeFromString(
        kotlinx.serialization.builtins.ListSerializer(ActivityItem.serializer()), contractText(name),
    )

    @Test
    fun homeShowsRequestsAndWaitingFlowsAndFollowsEvents() {
        val repo = FakeRepository()
        repo.activityItems = activity("activity")
        repo.flows = listOf(
            WaitingFlow("Board.canvas", "g1", "Prüfen", listOf(app.aether.android.data.FlowWaitingItem("w1", "ask-first", "Soll ich weitergeben?", at = 1))),
        )
        val vm = HomeViewModel(repo)
        val s = vm.state.value
        assertEquals(2, s.recent.size)
        assertEquals(listOf("Prüfen"), s.needs.map { it.title })
        assertNull(s.needs.single().chatPath)

        repo.events.tryEmit(StrictJson.decodeFromString(ServerEvent.serializer(), contractText("event-activity")))
        val needs = vm.state.value.needs
        assertEquals(2, needs.size)
        val chat = needs.first()
        assertEquals("Vom Handy", chat.title)
        assertEquals("Welche Variante soll ich nehmen?", chat.detail)
        assertEquals("Vom Handy.chat", chat.chatPath)

        var opened: String? = null
        vm.newChat { opened = it }
        assertEquals("Neuer Chat.chat", opened)
        assertEquals(1, repo.created)
    }

    @Test
    fun homeKeepsQuietWhenOfflineButShowsOtherErrors() {
        val repo = FakeRepository()
        repo.failWith = ApiException(0, "Laptop nicht erreichbar.")
        val vm = HomeViewModel(repo)
        assertNull(vm.state.value.error)
        repo.failWith = ApiException(500, "Kaputt")
        vm.refresh()
        assertEquals("Kaputt", vm.state.value.error)
    }

    private fun chat(name: String) = StrictJson.decodeFromString(ChatFile.serializer(), contractText(name))

    @Test
    fun chatFollowsTheLiveAnswer() {
        val repo = FakeRepository()
        val updated = (StrictJson.decodeFromString(ServerEvent.serializer(), contractText("event-chat-updated")) as ServerEvent.ChatUpdated)
        repo.chats["Vom Handy.chat"] = updated.chat
        val vm = ChatViewModel(repo, "Vom Handy.chat")
        assertTrue(vm.state.value.running)
        assertEquals("Vom Handy", vm.state.value.title)

        val id = updated.chat.messages.last().id
        repo.events.tryEmit(ServerEvent.ChatDelta("Vom Handy.chat", id, "Hallo, "))
        repo.events.tryEmit(ServerEvent.ChatDelta("Anderer.chat", id, "nicht hier"))
        repo.events.tryEmit(ServerEvent.ChatDelta("Vom Handy.chat", id, "Welt"))
        val step = (parseEvent(contractText("event-chat-step")) as ServerEvent.ChatStepAdded).step
        repo.events.tryEmit(ServerEvent.ChatStepAdded("Vom Handy.chat", id, step))
        repo.events.tryEmit(ServerEvent.ChatStepUpdated("Vom Handy.chat", id, step.copy(ok = true, endedAt = 2)))
        val last = vm.state.value.chat!!.messages.last()
        assertEquals("Hallo, Welt", last.text)
        assertEquals(true, last.steps!!.single().ok)

        repo.events.tryEmit(ServerEvent.ChatStatus("Vom Handy.chat", "done", id))
        assertFalse(vm.state.value.running)
    }

    @Test
    fun chatAnswersARequestAndLoadsItWhenWaiting() {
        val repo = FakeRepository()
        repo.chats["Vom Handy.chat"] = chat("chats-get")
        val vm = ChatViewModel(repo, "Vom Handy.chat")
        assertNull(vm.state.value.pending)

        // The request arrives: status "waiting" without pending in the local copy → the full chat is loaded.
        repo.chats["Vom Handy.chat"] = chat("chats-get-waiting")
        repo.events.tryEmit(StrictJson.decodeFromString(ServerEvent.serializer(), contractText("event-chat-status-waiting")))
        val q = vm.state.value.pending as AgentRequest.Question
        vm.answerQuestion(q.id, listOf(listOf("Schlicht")))
        assertEquals(Triple("Vom Handy.chat", q.id, AgentAnswer.Question(listOf(listOf("Schlicht")))), repo.answers.single())
        assertNull(vm.state.value.pending)

        vm.answerPermission("p-1", "always")
        assertEquals(AgentAnswer.Permission("always"), repo.answers.last().third)
    }

    @Test
    fun chatSendsStopsAndReportsQueueAndErrors() {
        val repo = FakeRepository()
        repo.chats["Vom Handy.chat"] = chat("chats-get")
        val vm = ChatViewModel(repo, "Vom Handy.chat")
        var cleared = false
        vm.send("  Noch eine Frage  ") { cleared = true }
        assertEquals("Vom Handy.chat" to "Noch eine Frage", repo.sent.single())
        assertTrue(cleared)
        assertNull(vm.state.value.notice)

        repo.sendResult = app.aether.android.data.SendResult(queued = true, id = "q")
        vm.send("Und noch eine")
        assertEquals(MsgQueued, vm.state.value.notice)

        vm.send("   ")
        assertEquals(2, repo.sent.size)

        vm.stop()
        assertEquals(listOf("Vom Handy.chat"), repo.stopped)

        repo.failWith = ApiException(0, "Laptop nicht erreichbar.")
        vm.send("geht nicht")
        assertEquals("Laptop nicht erreichbar.", vm.state.value.error)
        assertFalse(vm.state.value.sending)
    }
}
