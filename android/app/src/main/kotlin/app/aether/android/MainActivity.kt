package app.aether.android

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.aether.android.ui.theme.AetherTheme
import app.aether.android.ui.theme.DefaultPaletteId
import app.aether.android.ui.theme.paletteById
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val store = ThemeStore(applicationContext)
        setContent {
            val id by store.paletteId.collectAsStateWithLifecycle(DefaultPaletteId)
            val scope = rememberCoroutineScope()
            AetherTheme(paletteById(id)) {
                AetherApp(paletteId = id, onPalette = { scope.launch { store.setPalette(it) } })
            }
        }
    }
}
