package app.aether.android.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherShapes
import app.aether.android.ui.theme.AetherSpace
import app.aether.android.ui.theme.AetherType

/** Floating dialog (glass level 3): title, content, and the buttons stacked below, each at least 48 dp high. */
@Composable
fun AetherDialog(
    title: String,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    actions: @Composable ColumnScope.() -> Unit,
    content: @Composable ColumnScope.() -> Unit = {},
) {
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        GlassCard(modifier.padding(horizontal = AetherSpace.gap).fillMaxWidth(), GlassLevel.Floating, AetherShapes.xl) {
            Column(Modifier.padding(AetherSpace.s4), verticalArrangement = Arrangement.spacedBy(AetherSpace.s3)) {
                Text(title, style = AetherType.lg, color = Aether.palette.text)
                content()
                Column(verticalArrangement = Arrangement.spacedBy(AetherSpace.s2), content = actions)
            }
        }
    }
}

/** Question with two answers. [danger] marks a destructive confirm button (red text). */
@Composable
fun ConfirmDialog(
    title: String,
    text: String,
    confirm: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    danger: Boolean = false,
    dismiss: String = "Abbrechen",
) {
    AetherDialog(
        title, onDismiss,
        actions = {
            AetherButton(confirm, onConfirm, Modifier.fillMaxWidth(), if (danger) ButtonKind.Danger else ButtonKind.Primary)
            AetherButton(dismiss, onDismiss, Modifier.fillMaxWidth())
        },
    ) { Text(text, style = AetherType.body, color = Aether.palette.text2) }
}
