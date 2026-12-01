package app.aether.android.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.aether.android.data.AgentRequest
import app.aether.android.data.ChatMessage
import app.aether.android.data.ChatStep
import app.aether.android.data.MsgDeletedOnLaptop
import app.aether.android.ui.components.AetherButton
import app.aether.android.ui.components.ConfirmDialog
import app.aether.android.ui.components.AetherField
import app.aether.android.ui.components.AetherIconButton
import app.aether.android.ui.components.AetherIcons
import app.aether.android.ui.components.ButtonKind
import app.aether.android.ui.components.ConnectionStatus
import app.aether.android.ui.components.EmptyState
import app.aether.android.ui.components.GlassCard
import app.aether.android.ui.components.GlassLevel
import app.aether.android.ui.components.MarkdownText
import app.aether.android.ui.components.inlineMarkdown
import app.aether.android.ui.components.ScreenHeader
import app.aether.android.ui.components.StatusDot
import app.aether.android.ui.components.StatusLine
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace
import app.aether.android.ui.theme.AetherType
import app.aether.android.ui.vm.ChatState

/** Callbacks of the chat screen. */
class ChatActions(
    val onBack: () -> Unit = {},
    val onSend: (text: String, sent: () -> Unit) -> Unit = { _, _ -> },
    val onStop: () -> Unit = {},
    /** decision: allow, always, deny */
    val onPermission: (requestId: String, decision: String) -> Unit = { _, _ -> },
    val onQuestion: (requestId: String, answers: List<List<String>>) -> Unit = { _, _ -> },
    /** The in-app confirmation of an "allow" (no screen lock set up). */
    val onConfirmApproval: () -> Unit = {},
    val onCancelApproval: () -> Unit = {},
)

/** Chat: history with the live answer, a pending request above the composer, send and stop. */
@Composable
fun ChatScreen(state: ChatState, actions: ChatActions, modifier: Modifier = Modifier) {
    val p = Aether.palette
    var draft by rememberSaveable { mutableStateOf("") }
    val messages = state.chat?.messages.orEmpty()
    val list = rememberLazyListState()
    val lastText = messages.lastOrNull()?.let { it.text.length + it.steps.orEmpty().size }
    LaunchedEffect(messages.size, lastText) { if (messages.isNotEmpty()) list.animateScrollToItem(messages.size - 1) }

    ScreenFrame(
        header = {
            ScreenHeader(
                state.title, onBack = actions.onBack,
                subtitle = {
                    when {
                        state.pending != null -> StatusLine("wartet auf dich", p.accent)
                        state.running -> StatusLine("arbeitet …", p.accent2)
                        else -> ConnectionStatus(state.connection)
                    }
                },
                actions = { if (state.running) AetherIconButton(AetherIcons.Stop, "Stoppen", actions.onStop, tint = p.danger) },
            )
        },
        modifier = modifier,
        scroll = false,
        bottomBar = {
            Column(verticalArrangement = Arrangement.spacedBy(AetherSpace.s2)) {
                if (state.deleted) Message("$MsgDeletedOnLaptop Der Verlauf bleibt hier lesbar, senden geht nicht mehr.")
                else state.pending?.let { RequestCard(it, state.answering, actions) }
                state.error?.let { Message(it) }
                state.notice?.let { Message(it) }
                if (!state.deleted) Row(horizontalArrangement = Arrangement.spacedBy(AetherSpace.s2), verticalAlignment = Alignment.CenterVertically) {
                    AetherField(draft, { draft = it }, "Nachricht", Modifier.weight(1f), singleLine = false)
                    val canSend = draft.isNotBlank() && !state.sending
                    Box(
                        Modifier.size(48.dp).clip(AetherShapes.sm).background(if (canSend) p.accent else p.surface3)
                            .clickable(enabled = canSend, role = Role.Button) { actions.onSend(draft) { draft = "" } }
                            .semantics { contentDescription = "Senden" },
                        contentAlignment = Alignment.Center,
                    ) { Icon(AetherIcons.Send, null, Modifier.size(20.dp), tint = if (canSend) p.accentInk else p.text2) }
                }
            }
        },
    ) {
        GlassCard(Modifier.fillMaxSize(), GlassLevel.Sheet, AetherShapes.lg) {
            if (messages.isEmpty()) {
                EmptyState(
                    AetherIcons.Chat, if (state.loading) "Lade den Chat …" else "Noch keine Nachricht",
                    "Schreib etwas. Die Antwort läuft hier live mit.",
                    Modifier.align(Alignment.Center),
                )
            } else {
                LazyColumn(
                    Modifier.fillMaxSize(), state = list,
                    contentPadding = androidx.compose.foundation.layout.PaddingValues(AetherSpace.s3),
                    verticalArrangement = Arrangement.spacedBy(AetherSpace.s3),
                ) {
                    items(messages, key = { it.id }) { m -> if (m.role == "user") UserBubble(m) else AssistantMessage(m) }
                }
            }
        }
    }
    ApprovalDialog(state, actions)
}

@Composable
private fun ApprovalDialog(state: ChatState, actions: ChatActions) {
    val c = state.confirm ?: return
    val what = (state.pending as? AgentRequest.Permission)?.summary
    val text = buildString {
        append(if (c.decision == "always") "Immer erlauben" else "Erlauben")
        append(if (what != null) ": $what" else ".")
        append(" Der Agent darf in diesem Chat Dateien ändern")
        append(if (state.chat?.permission == "full") " und Befehle ausführen." else ".")
        if (c.hint) append("\n\nRichte am Handy eine Displaysperre ein (PIN oder Fingerabdruck). Dann fragt Aether vor solchen Freigaben danach.")
    }
    ConfirmDialog("Freigabe bestätigen", text, if (c.decision == "always") "Immer erlauben" else "Erlauben", actions.onConfirmApproval, actions.onCancelApproval)
}

@Composable
private fun UserBubble(m: ChatMessage) {
    val p = Aether.palette
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
        Text(
            m.text, style = AetherType.body, color = p.text,
            modifier = Modifier.widthIn(max = 300.dp).clip(AetherShapes.md).background(p.surface2).padding(horizontal = AetherSpace.s3, vertical = AetherSpace.s2),
        )
    }
}

private const val VisibleSteps = 4

@Composable
private fun AssistantMessage(m: ChatMessage) {
    val p = Aether.palette
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(AetherSpace.s2)) {
        val steps = m.steps.orEmpty()
        if (steps.size > VisibleSteps) Text("+ ${steps.size - VisibleSteps} weitere Schritte", style = AetherType.xs, color = p.text3)
        for (s in steps.takeLast(VisibleSteps)) StepLine(s)
        if (m.text.isNotEmpty()) MarkdownText(m.text)
        else if (m.status == "working") Text("denkt nach …", style = AetherType.sm, color = p.text2)
        if (m.status == "stopped") Text("gestoppt", style = AetherType.sm, color = p.text3)
        if (m.error != null) Text(m.error, style = AetherType.sm, color = p.danger, modifier = Modifier.clip(AetherShapes.sm).background(p.surface2).padding(AetherSpace.s2))
    }
}

@Composable
private fun StepLine(s: ChatStep) {
    val p = Aether.palette
    val dot: Color = when {
        s.endedAt == null && s.ok == null -> p.accent2
        s.ok == false -> p.danger
        else -> p.text3
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(AetherSpace.s2)) {
        StatusDot(dot)
        Text(inlineMarkdown(s.label), style = AetherType.sm, color = p.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun RequestCard(r: AgentRequest, busy: Boolean, actions: ChatActions) {
    val p = Aether.palette
    GlassCard(Modifier.fillMaxWidth().border(1.dp, p.accent, AetherShapes.lg), GlassLevel.Floating, AetherShapes.lg) {
        Column(Modifier.padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(AetherSpace.s2)) {
                Icon(AetherIcons.Question, null, Modifier.size(20.dp), tint = p.accent)
                Text("Rückfrage", style = AetherType.lg, color = p.text)
            }
            when (r) {
                is AgentRequest.Permission -> PermissionBody(r, busy, actions)
                is AgentRequest.Question -> QuestionBody(r, busy, actions)
            }
        }
    }
}

@Composable
private fun PermissionBody(r: AgentRequest.Permission, busy: Boolean, actions: ChatActions) {
    val p = Aether.palette
    Text(r.tool, style = AetherType.xs, color = p.text3)
    Text(r.summary, style = AetherType.mono, color = p.text, maxLines = 4, overflow = TextOverflow.Ellipsis)
    r.detail?.let { Text(it, style = AetherType.sm, color = p.text2, maxLines = 3, overflow = TextOverflow.Ellipsis) }
    Row(horizontalArrangement = Arrangement.spacedBy(AetherSpace.s2)) {
        AetherButton("Erlauben", { actions.onPermission(r.id, "allow") }, Modifier.weight(1f), ButtonKind.Primary, AetherIcons.Check, enabled = !busy)
        AetherButton("Ablehnen", { actions.onPermission(r.id, "deny") }, Modifier.weight(1f), ButtonKind.Danger, AetherIcons.Close, enabled = !busy)
    }
    // "Always" only where the server names what it would allow for good.
    if (r.always != null) {
        AetherButton("Immer erlauben", { actions.onPermission(r.id, "always") }, Modifier.fillMaxWidth(), enabled = !busy)
        Text("Immer: ${r.always}", style = AetherType.xs, color = p.text2)
    }
}

@Composable
private fun QuestionBody(r: AgentRequest.Question, busy: Boolean, actions: ChatActions) {
    val p = Aether.palette
    val chosen = remember(r.id) { mutableStateMapOf<Int, Set<String>>() }
    r.questions.forEachIndexed { i, q ->
        q.header?.let { Text(it, style = AetherType.xs, color = p.text3) }
        Text(q.question, style = AetherType.name, color = p.text)
        for (o in q.options) {
            val on = o.label in chosen[i].orEmpty()
            Column(
                Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).clip(AetherShapes.sm).background(p.surface2)
                    .border(1.dp, if (on) p.accent else p.line, AetherShapes.sm)
                    .clickable(role = if (q.multiSelect == true) Role.Checkbox else Role.RadioButton) {
                        val now = chosen[i].orEmpty()
                        chosen[i] = if (q.multiSelect == true) (if (on) now - o.label else now + o.label) else setOf(o.label)
                    }
                    .semantics { selected = on }
                    .padding(horizontal = AetherSpace.s3, vertical = AetherSpace.s2),
            ) {
                Text(o.label, style = AetherType.name, color = p.text)
                o.description?.let { Text(it, style = AetherType.sm, color = p.text2) }
            }
        }
    }
    val complete = r.questions.indices.all { chosen[it].orEmpty().isNotEmpty() }
    AetherButton(
        "Antworten", { actions.onQuestion(r.id, r.questions.indices.map { chosen[it].orEmpty().toList() }) },
        Modifier.fillMaxWidth(), ButtonKind.Primary, AetherIcons.Send, enabled = complete && !busy,
    )
}
