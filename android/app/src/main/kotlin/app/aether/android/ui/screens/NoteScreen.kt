package app.aether.android.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import app.aether.android.ui.components.AetherField
import app.aether.android.ui.components.AetherIcons
import app.aether.android.ui.components.EmptyState
import app.aether.android.ui.components.GlassCard
import app.aether.android.ui.components.GlassLevel
import app.aether.android.ui.components.ScreenHeader
import app.aether.android.ui.components.Segmented
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace
import app.aether.android.ui.theme.AetherType

/** Note: Markdown as text with a preview. Placeholder: empty editor, empty preview. */
@Composable
fun NoteScreen(onBack: () -> Unit, modifier: Modifier = Modifier) {
    var mode by rememberSaveable { mutableIntStateOf(0) }
    var text by rememberSaveable { mutableStateOf("") }
    ScreenFrame(header = { ScreenHeader("Neue Notiz", onBack = onBack) }, modifier = modifier, scroll = false) {
        Segmented(listOf("Bearbeiten", "Vorschau"), mode, { mode = it }, Modifier.fillMaxWidth())
        GlassCard(Modifier.fillMaxSize(), GlassLevel.Sheet, AetherShapes.lg) {
            if (mode == 0) {
                Column(Modifier.padding(AetherSpace.s3)) {
                    AetherField(text, { text = it }, "# Titel", Modifier.fillMaxSize(), style = AetherType.mono, singleLine = false)
                }
            } else {
                EmptyState(AetherIcons.Note, "Nichts zu zeigen", "Schreib etwas Markdown, die Vorschau erscheint hier.", Modifier.align(Alignment.Center))
            }
        }
    }
}
