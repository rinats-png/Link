package app.aether.android.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.aether.android.data.ActivityItem
import app.aether.android.net.ConnectionState
import app.aether.android.net.Route
import app.aether.android.ui.components.AetherButton
import app.aether.android.ui.components.AetherIcons
import app.aether.android.ui.components.ConnectionStatus
import app.aether.android.ui.components.EmptyState
import app.aether.android.ui.components.GlassCard
import app.aether.android.ui.components.GlassLevel
import app.aether.android.ui.components.ScreenHeader
import app.aether.android.ui.components.SectionTitle
import app.aether.android.ui.components.StatusDot
import app.aether.android.ui.components.inlineMarkdown
import app.aether.android.ui.components.Tab
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace
import app.aether.android.ui.theme.AetherType
import app.aether.android.ui.vm.HomeState
import app.aether.android.ui.vm.NeedItem

/** Start: connection with its route, what needs you (requests, waiting flows), recently active chats. */
@Composable
fun HomeScreen(
    state: HomeState,
    onTab: (Tab) -> Unit,
    onNewChat: () -> Unit,
    onNewNote: () -> Unit,
    onOpenChat: (String) -> Unit,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
    onOpenCanvas: (String) -> Unit = {},
) {
    ScreenFrame(
        header = { ScreenHeader("Start", subtitle = { ConnectionStatus(state.connection) }) },
        modifier = modifier, dock = Tab.Home, onTab = onTab,
    ) {
        ConnectionCard(state.connection, state.laptopName, onRetry)
        Row(horizontalArrangement = Arrangement.spacedBy(AetherSpace.gap)) {
            StartTile(if (state.creating) "Lege an …" else "Neuer Chat", AetherIcons.Chat, onNewChat, Modifier.weight(1f))
            StartTile(if (state.creating) "Lege an …" else "Neue Notiz", AetherIcons.Note, onNewNote, Modifier.weight(1f))
        }
        if (state.error != null) Message(state.error)
        SectionTitle("Braucht dich", count = state.needs.size)
        GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
            if (state.needs.isEmpty()) EmptyState(AetherIcons.Check, "Nichts offen", "Rückfragen und wartende Flows erscheinen hier.")
            else Column(Modifier.padding(AetherSpace.s2)) { for (n in state.needs) NeedRow(n, onOpenChat, onOpenCanvas) }
        }
        SectionTitle("Zuletzt aktiv")
        GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
            if (state.recent.isEmpty()) EmptyState(AetherIcons.Chat, "Noch keine Chats", "Starte einen Chat. Die letzten stehen dann hier.")
            else Column(Modifier.padding(AetherSpace.s2)) { for (a in state.recent) RecentRow(a, onOpenChat) }
        }
    }
}

@Composable
private fun ConnectionCard(c: ConnectionState, name: String?, onRetry: () -> Unit) {
    val p = Aether.palette
    GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
        Column(Modifier.padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                val icon = when {
                    c is ConnectionState.Online && c.route == Route.Tailscale -> AetherIcons.Globe
                    c is ConnectionState.Online -> AetherIcons.Wifi
                    else -> AetherIcons.Laptop
                }
                Icon(icon, null, Modifier.size(22.dp), tint = if (c is ConnectionState.Online) p.accent2 else p.text2)
                Spacer(Modifier.width(AetherSpace.s3))
                Column(Modifier.weight(1f)) {
                    when (c) {
                        is ConnectionState.Online -> {
                            Text(name ?: "Laptop", style = AetherType.name, color = p.text)
                            Text("über ${c.route.label} · ${c.host}", style = AetherType.sm, color = p.text2)
                        }
                        ConnectionState.Connecting -> {
                            Text(name ?: "Laptop", style = AetherType.name, color = p.text)
                            Text("Suche den Laptop im WLAN und in Tailscale …", style = AetherType.sm, color = p.text2)
                        }
                        else -> {
                            Text(if (c is ConnectionState.Offline) c.message else "Nicht verbunden", style = AetherType.name, color = p.text)
                            Text("Läuft Aether auf dem Laptop, im WLAN oder in Tailscale?", style = AetherType.sm, color = p.text2)
                        }
                    }
                }
            }
            if (c is ConnectionState.Offline) AetherButton("Erneut versuchen", onRetry, Modifier.fillMaxWidth(), icon = AetherIcons.Refresh)
        }
    }
}

@Composable
private fun ListRow(icon: ImageVector, iconTint: Color, title: String, detail: String?, onClick: (() -> Unit)?, trailing: @Composable () -> Unit = {}) {
    val p = Aether.palette
    Row(
        Modifier.fillMaxWidth().defaultMinSize(minHeight = 56.dp)
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .padding(horizontal = AetherSpace.s2, vertical = AetherSpace.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(AetherSpace.s3),
    ) {
        Icon(icon, null, Modifier.size(20.dp), tint = iconTint)
        Column(Modifier.weight(1f)) {
            Text(title, style = AetherType.name, color = p.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!detail.isNullOrBlank()) Text(inlineMarkdown(detail), style = AetherType.sm, color = p.text2, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        trailing()
    }
}

@Composable
private fun NeedRow(n: NeedItem, onOpenChat: (String) -> Unit, onOpenCanvas: (String) -> Unit) {
    val p = Aether.palette
    ListRow(
        if (n.flow) AetherIcons.Flow else AetherIcons.Question, p.accent, n.title,
        if (n.flow) "Flow: ${n.detail}" else n.detail,
        n.chatPath?.let { path -> { onOpenChat(path) } } ?: n.canvasPath?.let { path -> { onOpenCanvas(path) } },
    )
}

@Composable
private fun RecentRow(a: ActivityItem, onOpenChat: (String) -> Unit) {
    val p = Aether.palette
    val dot = when (a.status) {
        "working" -> p.accent2
        "waiting" -> p.accent
        "error" -> p.danger
        else -> p.text3
    }
    ListRow(AetherIcons.Chat, p.text2, a.name, a.line, { onOpenChat(a.path) }) { StatusDot(dot) }
}

@Composable
private fun StartTile(label: String, icon: ImageVector, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val p = Aether.palette
    GlassCard(modifier.clickable(role = Role.Button, onClick = onClick), GlassLevel.Content, AetherShapes.md) {
        Column(Modifier.fillMaxWidth().padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
            Icon(icon, null, Modifier.size(24.dp), tint = p.accent)
            Text(label, style = AetherType.name, color = p.text)
        }
    }
}
