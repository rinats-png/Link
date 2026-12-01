package app.aether.android.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.aether.android.data.CanvasArrow
import app.aether.android.data.CanvasGroup
import app.aether.android.data.CanvasItem
import app.aether.android.data.kindLabel
import app.aether.android.ui.components.AetherButton
import app.aether.android.ui.components.AetherIcons
import app.aether.android.ui.components.EmptyState
import app.aether.android.ui.components.GlassCard
import app.aether.android.ui.components.GlassLevel
import app.aether.android.ui.components.ScreenHeader
import app.aether.android.ui.components.SectionTitle
import app.aether.android.ui.components.kindIcon
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace
import app.aether.android.ui.theme.AetherType
import app.aether.android.ui.vm.CanvasState

class CanvasActions(
    val onBack: () -> Unit = {},
    val onOpen: (CanvasItem) -> Unit = {},
    val onRetry: () -> Unit = {},
)

/** A canvas as a list: frames (flows marked) with their elements and arrows ("A → B"), then what hangs loose. */
@Composable
fun CanvasScreen(state: CanvasState, actions: CanvasActions, modifier: Modifier = Modifier) {
    val p = Aether.palette
    ScreenFrame(header = { ScreenHeader(state.title, onBack = actions.onBack, subtitle = { Text("Canvas", style = AetherType.sm, color = p.text2) }) }, modifier = modifier) {
        state.notice?.let { Message(it) }
        val overview = state.overview
        when {
            state.loading -> GlassCard(Modifier.fillMaxWidth(), GlassLevel.Sheet, AetherShapes.lg) {
                Text("Lade …", style = AetherType.body, color = p.text2, modifier = Modifier.padding(AetherSpace.s5))
            }
            overview == null -> GlassCard(Modifier.fillMaxWidth(), GlassLevel.Sheet, AetherShapes.lg) {
                EmptyState(
                    AetherIcons.Alert, "Canvas nicht geladen", state.error ?: "Der Laptop antwortet nicht.",
                    action = { AetherButton("Erneut versuchen", actions.onRetry, icon = AetherIcons.Refresh) },
                )
            }
            overview.empty -> GlassCard(Modifier.fillMaxWidth(), GlassLevel.Sheet, AetherShapes.lg) {
                EmptyState(AetherIcons.Canvas, "Das Canvas ist leer", "Elemente legst du am Laptop an. Hier erscheint dann die Liste.")
            }
            else -> {
                for (g in overview.groups) GroupCard(g, state.waiting[g.id].orEmpty(), actions)
                if (overview.loose.isNotEmpty() || overview.looseArrows.isNotEmpty()) {
                    if (overview.groups.isNotEmpty()) SectionTitle("Übrige Elemente")
                    GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
                        Column(Modifier.padding(AetherSpace.s2)) {
                            for (i in overview.loose) ItemRow(i, actions)
                            for (a in overview.looseArrows) ArrowRow(a)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun GroupCard(g: CanvasGroup, waiting: List<String>, actions: CanvasActions) {
    val p = Aether.palette
    GlassCard(Modifier.fillMaxWidth(), GlassLevel.Content, AetherShapes.md) {
        Column(Modifier.padding(AetherSpace.s2)) {
            Row(
                Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).padding(horizontal = AetherSpace.s2),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(AetherSpace.s3),
            ) {
                Icon(if (g.flow) AetherIcons.Flow else AetherIcons.Folder, if (g.flow) "Flow" else "Rahmen", Modifier.size(20.dp), tint = p.accent2)
                Text(g.title, style = AetherType.lg, color = p.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                Text(if (g.flow) "Flow" else "Rahmen", style = AetherType.xs, color = p.text2)
            }
            for (w in waiting) Row(
                Modifier.fillMaxWidth().padding(horizontal = AetherSpace.s2, vertical = AetherSpace.s1),
                horizontalArrangement = Arrangement.spacedBy(AetherSpace.s3),
            ) {
                Icon(AetherIcons.Question, "Wartet auf dich", Modifier.size(20.dp), tint = p.accent)
                Text(w, style = AetherType.body, color = p.text, modifier = Modifier.weight(1f))
            }
            for (i in g.items) ItemRow(i, actions)
            for (a in g.arrows) ArrowRow(a)
        }
    }
}

@Composable
private fun ItemRow(i: CanvasItem, actions: CanvasActions) {
    val p = Aether.palette
    Row(
        Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).clip(AetherShapes.sm)
            .then(if (i.openable) Modifier.clickable(role = Role.Button) { actions.onOpen(i) } else Modifier)
            .padding(horizontal = AetherSpace.s2, vertical = AetherSpace.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(AetherSpace.s3),
    ) {
        Icon(kindIcon(i.kind), kindLabel(i.kind), Modifier.size(20.dp), tint = p.text2)
        Column(Modifier.weight(1f)) {
            Text(i.title, style = AetherType.name, color = p.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (!i.detail.isNullOrBlank()) Text(i.detail, style = AetherType.sm, color = p.text2, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun ArrowRow(a: CanvasArrow) {
    val p = Aether.palette
    Row(
        Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).padding(horizontal = AetherSpace.s2, vertical = AetherSpace.s2)
            .semantics(mergeDescendants = true) { contentDescription = "Pfeil von ${a.from} nach ${a.to}" + (a.note?.let { ", $it" } ?: "") },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(AetherSpace.s3),
    ) {
        Icon(AetherIcons.Arrow, null, Modifier.size(20.dp), tint = p.accent2)
        Column(Modifier.weight(1f)) {
            Text("${a.from} → ${a.to}", style = AetherType.name, color = p.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (a.note != null) Text(a.note, style = AetherType.sm, color = p.text2)
        }
    }
}
