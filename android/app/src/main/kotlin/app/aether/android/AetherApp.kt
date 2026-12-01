package app.aether.android

import androidx.compose.runtime.Composable
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import app.aether.android.ui.components.Tab
import app.aether.android.ui.screens.ChatScreen
import app.aether.android.ui.screens.HomeScreen
import app.aether.android.ui.screens.NoteScreen
import app.aether.android.ui.screens.PairScreen
import app.aether.android.ui.screens.SettingsScreen
import app.aether.android.ui.screens.VaultScreen

object Routes {
    const val Pair = "pair"
    const val Chat = "chat"
    const val Note = "note"
}

private fun NavHostController.goTab(tab: Tab) {
    navigate(tab.route) {
        popUpTo(Tab.Home.route) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

/** Navigation graph. Placeholder: no network logic yet, pairing simply continues to the start screen. */
@Composable
fun AetherApp(paletteId: String, onPalette: (String) -> Unit, nav: NavHostController = rememberNavController()) {
    NavHost(nav, startDestination = Routes.Pair) {
        composable(Routes.Pair) {
            PairScreen(onContinue = { nav.navigate(Tab.Home.route) { popUpTo(Routes.Pair) { inclusive = true } } })
        }
        composable(Tab.Home.route) {
            HomeScreen(nav::goTab, onNewChat = { nav.navigate(Routes.Chat) }, onNewNote = { nav.navigate(Routes.Note) })
        }
        composable(Tab.Vault.route) { VaultScreen(nav::goTab) }
        composable(Tab.Settings.route) { SettingsScreen(paletteId, onPalette, nav::goTab) }
        composable(Routes.Chat) { ChatScreen(onBack = { nav.popBackStack() }) }
        composable(Routes.Note) { NoteScreen(onBack = { nav.popBackStack() }) }
    }
}
