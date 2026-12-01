package app.aether.android.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.aether.android.data.SearchHit
import app.aether.android.data.VaultEntry
import app.aether.android.data.displayName
import app.aether.android.data.kindLabel
import app.aether.android.ui.components.AetherButton
import app.aether.android.ui.components.AetherDialog
import app.aether.android.ui.components.AetherField
import app.aether.android.ui.components.AetherIconButton
import app.aether.android.ui.components.AetherIcons
import app.aether.android.ui.components.ButtonKind
import app.aether.android.ui.components.ConfirmDialog
import app.aether.android.ui.components.EmptyState
import app.aether.android.ui.components.GlassCard
import app.aether.android.ui.components.GlassLevel
import app.aether.android.ui.components.ScreenHeader
import app.aether.android.ui.components.Segmented
import app.aether.android.ui.components.Tab
import app.aether.android.ui.components.kindIcon
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace
import app.aether.android.ui.theme.AetherType
import app.aether.android.ui.vm.TreeRow
import app.aether.android.ui.vm.VaultState
import app.aether.android.ui.vm.treeRows

class VaultActions(
    val onTab: (Tab) -> Unit = {},
    val onToggle: (VaultEntry) -> Unit = {},
    val onOpen: (path: String, kind: String) -> Unit = { _, _ -> },
    val onQuery: (String) -> Unit = {},
    /** kind: "note", "chat" or "folder"; name may be empty. */
    val onCreate: (kind: String, name: String) -> Unit = { _, _ -> },
    val onRename: (VaultEntry, String) -> Unit = { _, _ -> },
    val onDelete: (VaultEntry) -> Unit = {},
    val onRetry: () -> Unit = {},
)

private sealed interface VaultDialog {
    data object New : VaultDialog
    data class Menu(val entry: VaultEntry) : VaultDialog
    data class Rename(val entry: VaultEntry) : VaultDialog
    data class Delete(val entry: VaultEntry) : VaultDialog
}

/** Vault: search (on the laptop), folder tree, new note / chat / folder in the current folder, rename and delete. */
@Composable
fun VaultScreen(state: VaultState, actions: VaultActions, modifier: Modifier = Modifier) {
    val p = Aether.palette
    var dialog by remember { mutableStateOf<VaultDialog?>(null) }
    ScreenFrame(
        header = {
            ScreenHeader("Vault", actions = { AetherIconButton(AetherIcons.Plus, "Neu in ${state.currentName} anlegen", { dialog = VaultDialog.New }, tint = p.accent) })
        },
        modifier = modifier, dock = Tab.Vault, onTab = actions.onTab,
    ) {
        AetherField(state.query, actions.onQuery, "Vault durchsuchen", Modifier.fillMaxWidth(), leading = AetherIcons.Search)
        state.error?.let { Message(it) }
        state.notice?.let { Message(it) }
        if (state.hits != null || state.query.isNotBlank()) SearchResults(state, actions)
        else Tree(state, actions) { dialog = it }
    }
    when (val d = dialog) {
        null -> Unit
        VaultDialog.New -> NewDialog(state.currentName, { dialog = null }) { kind, name -> dialog = null; actions.onCreate(kind, name) }
        is VaultDialog.Menu -> AetherDialog(
            d.entry.name, { dialog = null },
            actions = {
                AetherButton("Umbenennen", { dialog = VaultDialog.Rename(d.entry) }, Modifier.fillMaxWidth(), icon = AetherIcons.Edit)
                AetherButton("Löschen", { dialog = VaultDialog.Delete(d.entry) }, Modifier.fillMaxWidth(), ButtonKind.Danger, icon = AetherIcons.Trash)
                AetherButton("Abbrechen", { dialog = null }, Modifier.fillMaxWidth())
            },
        ) { Text(kindLabel(d.entry.kind), style = AetherType.sm, color = p.text2) }
        is VaultDialog.Rename -> RenameDialog(d.entry, { dialog = null }) { name -> dialog = null; actions.onRename(d.entry, name) }
        is VaultDialog.Delete -> ConfirmDialog(
            "„${d.entry.name}“ löschen?",
            if (d.entry.kind == "folder") "Der Ordner samt Inhalt kommt in den Papierkorb des Laptops. Dort lässt er sich zurückholen."
            else "Die Datei kommt in den Papierkorb des Laptops. Dort lässt sie sich zurückholen.",
            "Löschen", { dialog = null; actions.onDelete(d.entry) }, { dialog = null }, danger = true,
        )
    }
}

@Composable
private fun Tree(state: VaultState, actions: VaultActions, onMenu: (VaultDialog) -> Unit) {
    val p = Aether.palette
    Row(Modifier.fillMaxWidth().padding(horizontal = AetherSpace.s1), verticalAlignment = Alignment.CenterVertically) {
        Icon(AetherIcons.Folder, null, Modifier.size(16.dp), tint = p.text3)
        Text("Neu in: ${state.currentName}", style = AetherType.sm, color = p.text2, modifier = Modifier.padding(start = AetherSpace.s2))
    }
    GlassCard(Modifier.fillMaxWidth(), GlassLevel.Sheet, AetherShapes.lg) {
        val tree = state.tree
        when {
            tree == null && state.loading -> Text("Lade den Vault …", style = AetherType.body, color = p.text2, modifier = Modifier.padding(AetherSpace.s5))
            tree == null -> EmptyState(
                AetherIcons.Laptop, "Vault nicht geladen", state.error ?: "Der Laptop antwortet nicht.",
                action = { AetherButton("Erneut versuchen", actions.onRetry, icon = AetherIcons.Refresh) },
            )
            tree.children.isNullOrEmpty() -> EmptyState(AetherIcons.Folder, "Der Vault ist leer", "Lege oben mit + die erste Notiz oder den ersten Chat an.")
            else -> Column(Modifier.padding(AetherSpace.s2)) {
                for (row in treeRows(tree, state.expanded)) TreeLine(row, row.entry.path == state.current, actions, onMenu)
            }
        }
    }
}

@Composable
private fun TreeLine(row: TreeRow, current: Boolean, actions: VaultActions, onMenu: (VaultDialog) -> Unit) {
    val p = Aether.palette
    val e = row.entry
    val folder = e.kind == "folder"
    Row(
        Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).clip(AetherShapes.sm)
            .background(if (current) p.accent.copy(alpha = 0.12f) else androidx.compose.ui.graphics.Color.Transparent)
            .padding(start = (row.depth * 20).dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier.weight(1f).defaultMinSize(minHeight = 48.dp)
                .clickable(role = Role.Button) { if (folder) actions.onToggle(e) else actions.onOpen(e.path, e.kind) }
                .then(if (folder) Modifier.semantics { stateDescription = if (row.expanded) "aufgeklappt" else "zugeklappt" } else Modifier)
                .padding(horizontal = AetherSpace.s2),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(AetherSpace.s2),
        ) {
            if (folder) Icon(if (row.expanded) AetherIcons.ChevronDown else AetherIcons.ChevronRight, null, Modifier.size(16.dp), tint = p.text3)
            else Box(Modifier.size(16.dp))
            Icon(kindIcon(e.kind), kindLabel(e.kind), Modifier.size(20.dp), tint = if (folder) p.accent2 else p.text2)
            Text(e.name, style = AetherType.name, color = p.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        }
        AetherIconButton(AetherIcons.More, "Aktionen für ${e.name}", { onMenu(VaultDialog.Menu(e)) }, tint = p.text2)
    }
}

@Composable
private fun SearchResults(state: VaultState, actions: VaultActions) {
    val p = Aether.palette
    GlassCard(Modifier.fillMaxWidth(), GlassLevel.Sheet, AetherShapes.lg) {
        val hits = state.hits
        when {
            hits == null || state.searching -> Text("Suche auf dem Laptop …", style = AetherType.body, color = p.text2, modifier = Modifier.padding(AetherSpace.s5))
            hits.isEmpty() -> EmptyState(AetherIcons.Search, "Nichts gefunden", "Zu „${state.query.trim()}“ gibt es keinen Treffer im Vault.")
            else -> Column(Modifier.padding(AetherSpace.s2)) { for (h in hits) HitLine(h, actions) }
        }
    }
}

@Composable
private fun HitLine(h: SearchHit, actions: VaultActions) {
    val p = Aether.palette
    Row(
        Modifier.fillMaxWidth().defaultMinSize(minHeight = 56.dp).clip(AetherShapes.sm)
            .clickable(role = Role.Button) { actions.onOpen(h.path, h.kind) }
            .padding(AetherSpace.s2),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(AetherSpace.s3),
    ) {
        Icon(kindIcon(h.kind), kindLabel(h.kind), Modifier.size(20.dp), tint = p.text2)
        Column(Modifier.weight(1f)) {
            Text(displayName(h.path), style = AetherType.name, color = p.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (h.snippet.isNotBlank()) Text(h.snippet.trim(), style = AetherType.sm, color = p.text2, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun NewDialog(folder: String, onDismiss: () -> Unit, onCreate: (String, String) -> Unit) {
    val kinds = listOf("note" to "Notiz", "chat" to "Chat", "folder" to "Ordner")
    var kind by remember { mutableStateOf(0) }
    var name by remember { mutableStateOf("") }
    AetherDialog(
        "Neu in „$folder“", onDismiss,
        actions = {
            AetherButton("Anlegen", { onCreate(kinds[kind].first, name) }, Modifier.fillMaxWidth(), ButtonKind.Primary)
            AetherButton("Abbrechen", onDismiss, Modifier.fillMaxWidth())
        },
    ) {
        Segmented(kinds.map { it.second }, kind, { kind = it }, Modifier.fillMaxWidth())
        AetherField(name, { name = it }, "Name (leer lassen für einen Vorschlag)", Modifier.fillMaxWidth())
    }
}

@Composable
private fun RenameDialog(entry: VaultEntry, onDismiss: () -> Unit, onRename: (String) -> Unit) {
    var name by remember { mutableStateOf(if (entry.kind == "folder") entry.name else displayName(entry.path)) }
    AetherDialog(
        "Umbenennen", onDismiss,
        actions = {
            AetherButton("Umbenennen", { onRename(name) }, Modifier.fillMaxWidth(), ButtonKind.Primary)
            AetherButton("Abbrechen", onDismiss, Modifier.fillMaxWidth())
        },
    ) { AetherField(name, { name = it }, "Neuer Name", Modifier.fillMaxWidth()) }
}
