package app.aether.android

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import app.aether.android.ui.theme.DefaultPaletteId
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

private val Context.settings by preferencesDataStore(name = "settings")
private val PaletteKey = stringPreferencesKey("palette")

/** Stores the chosen colour world. */
class ThemeStore(private val context: Context) {
    val paletteId: Flow<String> = context.settings.data.map { it[PaletteKey] ?: DefaultPaletteId }

    suspend fun setPalette(id: String) {
        context.settings.edit { it[PaletteKey] = id }
    }
}
