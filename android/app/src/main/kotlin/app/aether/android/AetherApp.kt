package app.aether.android

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import app.aether.android.data.AetherRepository
import app.aether.android.pair.PairingService
import app.aether.android.service.Notifier
import app.aether.android.ui.components.AetherBackground
import app.aether.android.ui.components.SecureScreen
import app.aether.android.ui.components.Tab
import app.aether.android.ui.screens.CanvasActions
import app.aether.android.ui.screens.CanvasScreen
import app.aether.android.ui.screens.ChatActions
import app.aether.android.ui.screens.ChatScreen
import app.aether.android.ui.screens.HomeScreen
import app.aether.android.ui.screens.NoteScreen
import app.aether.android.ui.screens.PairScreen
import app.aether.android.ui.screens.ScanScreen
import app.aether.android.ui.screens.NoteActions
import app.aether.android.ui.screens.SettingsActions
import app.aether.android.ui.screens.SettingsScreen
import app.aether.android.ui.screens.VaultActions
import app.aether.android.ui.screens.VaultScreen
import app.aether.android.ui.vm.Approval
import app.aether.android.ui.vm.ApprovalGuard
import app.aether.android.ui.vm.CanvasViewModel
import app.aether.android.ui.vm.ChatViewModel
import app.aether.android.ui.vm.HomeViewModel
import app.aether.android.ui.vm.NoteViewModel
import app.aether.android.ui.vm.PairViewModel
import app.aether.android.ui.vm.SettingsViewModel
import app.aether.android.ui.vm.VaultViewModel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map

object Routes {
    const val Pair = "pair"
    const val Scan = "scan"
    const val Chat = "chat/{path}"
    const val Note = "note/{path}"
    const val Canvas = "canvas/{path}"
    fun chat(path: String) = "chat/" + Uri.encode(path)
    fun note(path: String) = "note/" + Uri.encode(path)
    fun canvas(path: String) = "canvas/" + Uri.encode(path)
}

private const val Scanned = "scanned"

private fun NavHostController.goTab(tab: Tab) {
    navigate(tab.route) {
        popUpTo(Tab.Home.route) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

private fun NavHostController.restartAt(route: String) {
    navigate(route) {
        popUpTo(graph.id) { inclusive = true }
        launchSingleTop = true
    }
}

/**
 * Navigation graph. Without a paired laptop everything leads to pairing. Chats, notes and canvases open from the
 * start page, the vault, a canvas and search hits; what the phone cannot open says so ([VaultViewModel.open]).
 */
@Composable
fun AetherApp(
    paletteId: String,
    onPalette: (String) -> Unit,
    repo: AetherRepository,
    pairer: PairingService,
    notifier: Notifier? = null,
    takeNotice: () -> String? = { null },
    openChat: String? = null,
    onChatOpened: () -> Unit = {},
    nav: NavHostController = rememberNavController(),
    version: String = appVersion(),
    guard: ApprovalGuard = ApprovalGuard { Approval.NoLock },
) {
    val paired by produceState<Boolean?>(null) { repo.laptop.map { it != null }.distinctUntilChanged().collect { value = it } }
    val isPaired = paired ?: return AetherBackground {}

    /** Opens a vault file by its kind; the callers have checked that the phone can open it. */
    val openFile: (String, String) -> Unit = { path, kind ->
        nav.navigate(
            when (kind) {
                "chat" -> Routes.chat(path)
                "canvas" -> Routes.canvas(path)
                else -> Routes.note(path)
            },
        )
    }

    NavHost(nav, startDestination = if (isPaired) Tab.Home.route else Routes.Pair) {
        composable(Routes.Pair) { entry ->
            val vm = viewModel { PairViewModel(pairer, takeNotice()) }
            val state by vm.state.collectAsStateWithLifecycle()
            val scanned by entry.savedStateHandle.getStateFlow<String?>(Scanned, null).collectAsStateWithLifecycle()
            LaunchedEffect(scanned) {
                scanned?.let {
                    entry.savedStateHandle[Scanned] = null
                    vm.pair(it)
                }
            }
            LaunchedEffect(state.done) { if (state.done) nav.restartAt(Tab.Home.route) }
            SecureScreen()
            PairScreen(state, vm::onAddress, vm::submit, onScan = { nav.navigate(Routes.Scan) }, onConfirm = vm::confirm, onCancel = vm::cancel)
        }
        composable(Routes.Scan) {
            ScanScreen(
                onResult = { text ->
                    nav.previousBackStackEntry?.savedStateHandle?.set(Scanned, text)
                    nav.popBackStack()
                },
                onBack = { nav.popBackStack() },
            )
        }
        composable(Tab.Home.route) {
            AskForNotifications()
            val vm = viewModel { HomeViewModel(repo) }
            val state by vm.state.collectAsStateWithLifecycle()
            HomeScreen(
                state, nav::goTab,
                onNewChat = { vm.newChat { path -> nav.navigate(Routes.chat(path)) } },
                onNewNote = { vm.newNote { path -> nav.navigate(Routes.note(path)) } },
                onOpenChat = { nav.navigate(Routes.chat(it)) },
                onRetry = vm::retry,
                onOpenCanvas = { nav.navigate(Routes.canvas(it)) },
            )
        }
        composable(Tab.Vault.route) {
            val vm = viewModel { VaultViewModel(repo) }
            val state by vm.state.collectAsStateWithLifecycle()
            VaultScreen(
                state,
                VaultActions(
                    onTab = nav::goTab,
                    onToggle = vm::toggle,
                    onOpen = { path, kind -> vm.open(path, kind, openFile) },
                    onQuery = vm::onQuery,
                    onCreate = { kind, name -> vm.create(kind, name) { openFile(it.path, it.kind) } },
                    onRename = vm::rename,
                    onDelete = vm::delete,
                    onRetry = vm::refresh,
                ),
            )
        }
        composable(Tab.Settings.route) {
            val vm = viewModel { SettingsViewModel(repo) }
            val state by vm.state.collectAsStateWithLifecycle()
            SettingsScreen(state, paletteId, version, SettingsActions(nav::goTab, onPalette, vm::setKeepAlive, vm::unpair))
        }
        composable(Routes.Chat, arguments = listOf(navArgument("path") { type = NavType.StringType })) { entry ->
            val path = entry.arguments?.getString("path").orEmpty()
            val vm = viewModel { ChatViewModel(repo, path, guard) }
            val state by vm.state.collectAsStateWithLifecycle()
            // The chat's current path: it follows a rename on the laptop.
            val shown = state.path
            DisposableEffect(shown) {
                notifier?.visibleChat = shown
                onDispose { if (notifier?.visibleChat == shown) notifier.visibleChat = null }
            }
            SecureScreen()
            ChatScreen(
                state,
                ChatActions(
                    onBack = { nav.popBackStack() },
                    onSend = { text, sent -> vm.send(text, sent) },
                    onStop = vm::stop,
                    onPermission = vm::answerPermission,
                    onQuestion = vm::answerQuestion,
                    onConfirmApproval = vm::confirmApproval,
                    onCancelApproval = vm::cancelApproval,
                ),
            )
        }
        composable(Routes.Note, arguments = listOf(navArgument("path") { type = NavType.StringType })) { entry ->
            val path = entry.arguments?.getString("path").orEmpty()
            val vm = viewModel { NoteViewModel(repo, path) }
            val state by vm.state.collectAsStateWithLifecycle()
            SecureScreen()
            NoteScreen(
                state,
                NoteActions(
                    onBack = { vm.requestLeave { nav.popBackStack() } },
                    onEdit = vm::edit,
                    onMode = vm::setEditing,
                    onSave = { vm.save() },
                    onReload = vm::reload,
                    onOverwrite = { vm.overwrite() },
                    onSaveAndLeave = { vm.saveAndLeave() },
                    onDiscard = vm::discardAndLeave,
                    onStay = vm::stay,
                    onRecreate = vm::recreate,
                ),
            )
        }
        composable(Routes.Canvas, arguments = listOf(navArgument("path") { type = NavType.StringType })) { entry ->
            val path = entry.arguments?.getString("path").orEmpty()
            val vm = viewModel { CanvasViewModel(repo, path) }
            val state by vm.state.collectAsStateWithLifecycle()
            CanvasScreen(state, CanvasActions(onBack = { nav.popBackStack() }, onOpen = { vm.open(it, openFile) }, onRetry = vm::load))
        }
    }

    LaunchedEffect(isPaired) {
        if (!isPaired && nav.currentDestination?.route !in setOf(Routes.Pair, Routes.Scan)) nav.restartAt(Routes.Pair)
    }
    LaunchedEffect(openChat, isPaired) {
        if (isPaired && openChat != null) {
            nav.navigate(Routes.chat(openChat)) { launchSingleTop = true }
            onChatOpened()
        }
    }
}

@Composable
private fun appVersion(): String {
    val context = LocalContext.current
    return remember(context) {
        runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull() ?: "0.1.0"
    }
}

/** Android 13+: asks once per run for notifications (requests and finished answers). */
@Composable
private fun AskForNotifications() {
    if (Build.VERSION.SDK_INT < 33) return
    val context = LocalContext.current
    var asked by rememberSaveable { mutableStateOf(false) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    LaunchedEffect(Unit) {
        val granted = ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        if (!granted && !asked) {
            asked = true
            launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
}
