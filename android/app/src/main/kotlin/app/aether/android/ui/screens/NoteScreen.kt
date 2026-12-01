package app.aether.android.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.unit.dp
import app.aether.android.ui.components.AetherButton
import app.aether.android.ui.components.AetherIconButton
import app.aether.android.ui.components.AetherIcons
import app.aether.android.ui.components.ButtonKind
import app.aether.android.ui.components.EmptyState
import app.aether.android.ui.components.GlassCard
import app.aether.android.ui.components.GlassLevel
import app.aether.android.ui.components.MarkdownText
import app.aether.android.ui.components.ScreenHeader
import app.aether.android.ui.components.Segmented
import app.aether.android.ui.components.AetherDialog
import app.aether.android.ui.components.StatusLine
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace
import app.aether.android.ui.theme.AetherType
import app.aether.android.ui.vm.MsgConflict
import app.aether.android.data.MsgDeletedOnLaptop
import app.aether.android.ui.vm.NoteState

class NoteActions(
    /** Back button and system back; the app asks about unsaved edits first. */
    val onBack: () -> Unit = {},
    val onEdit: (String) -> Unit = {},
    val onMode: (Boolean) -> Unit = {},
    val onSave: () -> Unit = {},
    val onReload: () -> Unit = {},
    val onOverwrite: () -> Unit = {},
    val onSaveAndLeave: () -> Unit = {},
    val onDiscard: () -> Unit = {},
    val onStay: () -> Unit = {},
    /** Writes the note again after it was deleted on the laptop. */
    val onRecreate: () -> Unit = {},
)

/** A note: read (formatted) or edit (plain text), save with the laptop's mtime, conflict choice, leave question. */
@Composable
fun NoteScreen(state: NoteState, actions: NoteActions, modifier: Modifier = Modifier) {
    val p = Aether.palette
    BackHandler(onBack = actions.onBack)
    ScreenFrame(
        header = {
            ScreenHeader(
                state.title, onBack = actions.onBack,
                subtitle = {
                    when {
                        state.saving -> StatusLine("Speichere …", p.text3)
                        state.dirty -> StatusLine("Nicht gespeichert", p.warn)
                        state.justSaved -> StatusLine("Gespeichert", p.ok)
                    }
                },
                actions = {
                    AetherIconButton(
                        AetherIcons.Save, if (state.dirty) "Notiz speichern" else "Notiz speichern (nichts zu speichern)", actions.onSave,
                        tint = if (state.dirty && !state.saving) p.accent else p.text3,
                    )
                },
            )
        },
        modifier = modifier, scroll = false,
    ) {
        Segmented(listOf("Lesen", "Bearbeiten"), if (state.editing) 1 else 0, { actions.onMode(it == 1) }, Modifier.fillMaxWidth())
        if (state.deleted) DeletedCard(state, actions)
        else if (state.conflict) ConflictCard(actions)
        else {
            state.error?.takeIf { state.loaded }?.let { Message(it) }
            if (state.changedOnLaptop) Message("Die Notiz wurde auf dem Laptop geändert. Beim Speichern fragt die App nach.")
        }
        GlassCard(Modifier.fillMaxWidth().weight(1f), GlassLevel.Sheet, AetherShapes.lg) {
            when {
                state.loading -> Text("Lade …", style = AetherType.body, color = p.text2, modifier = Modifier.padding(AetherSpace.s5))
                state.error != null && !state.loaded -> EmptyState(AetherIcons.Alert, "Notiz nicht geladen", state.error, Modifier.align(Alignment.Center))
                state.editing -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(AetherSpace.s4)) {
                    BasicTextField(
                        state.draft, actions.onEdit,
                        Modifier.fillMaxWidth().heightIn(min = 320.dp),
                        textStyle = AetherType.mono.copy(color = p.text),
                        cursorBrush = SolidColor(p.accent),
                    )
                }
                state.draft.isBlank() -> EmptyState(AetherIcons.Note, "Die Notiz ist leer", "Wechsle zu „Bearbeiten“ und schreib etwas Markdown.", Modifier.align(Alignment.Center))
                else -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(AetherSpace.s4)) { MarkdownText(state.draft) }
            }
        }
    }
    if (state.askLeave) AetherDialog(
        "Änderungen speichern?", actions.onStay,
        actions = {
            AetherButton("Speichern", actions.onSaveAndLeave, Modifier.fillMaxWidth(), ButtonKind.Primary, icon = AetherIcons.Save)
            AetherButton("Verwerfen", actions.onDiscard, Modifier.fillMaxWidth(), ButtonKind.Danger)
            AetherButton("Weiter bearbeiten", actions.onStay, Modifier.fillMaxWidth())
        },
    ) { Text("Du hast Änderungen, die noch nicht auf dem Laptop sind.", style = AetherType.body, color = p.text2) }
}

@Composable
private fun DeletedCard(state: NoteState, actions: NoteActions) {
    val p = Aether.palette
    GlassCard(Modifier.fillMaxWidth(), GlassLevel.Floating, AetherShapes.md) {
        Column(Modifier.padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
            Text(MsgDeletedOnLaptop, style = AetherType.name, color = p.warn)
            Text(
                "Die Notiz ist am Laptop nicht mehr da (im Papierkorb oder entfernt). Speichern legt sie nicht still neu an. „Neu anlegen“ schreibt diese Fassung wieder unter „${state.title}“.",
                style = AetherType.sm, color = p.text2,
            )
            AetherButton("Neu anlegen", actions.onRecreate, Modifier.fillMaxWidth(), icon = AetherIcons.Save, enabled = !state.saving)
        }
    }
}

@Composable
private fun ConflictCard(actions: NoteActions) {
    val p = Aether.palette
    GlassCard(Modifier.fillMaxWidth(), GlassLevel.Floating, AetherShapes.md) {
        Column(Modifier.padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
            Text(MsgConflict, style = AetherType.name, color = p.warn)
            Text(
                "„Neu laden“ holt die Fassung vom Laptop und verwirft deine Änderungen. „Trotzdem speichern“ ersetzt die Fassung auf dem Laptop durch deine.",
                style = AetherType.sm, color = p.text2,
            )
            AetherButton("Neu laden", actions.onReload, Modifier.fillMaxWidth(), icon = AetherIcons.Refresh)
            AetherButton("Trotzdem speichern", actions.onOverwrite, Modifier.fillMaxWidth(), ButtonKind.Danger)
        }
    }
}
