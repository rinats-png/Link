package app.aether.android.ui.screens

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import app.aether.android.pair.QrDecoder
import app.aether.android.ui.components.AetherButton
import app.aether.android.ui.components.AetherIcons
import app.aether.android.ui.components.ButtonKind
import app.aether.android.ui.components.EmptyState
import app.aether.android.ui.components.GlassCard
import app.aether.android.ui.components.GlassLevel
import app.aether.android.ui.components.ScreenHeader
import app.aether.android.ui.theme.Aether
import app.aether.android.ui.theme.AetherShapes
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** Camera with a QR finder. Asks for the camera first; hands the first `aether://` code on and stops. */
@Composable
fun ScanScreen(onResult: (String) -> Unit, onBack: () -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var granted by remember {
        mutableStateOf(ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
    }
    var refused by rememberSaveable { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        granted = ok
        refused = !ok
    }
    LaunchedEffect(Unit) { if (!granted) ask.launch(Manifest.permission.CAMERA) }

    ScreenFrame(header = { ScreenHeader("QR-Code scannen", onBack = onBack) }, modifier = modifier, scroll = false) {
        GlassCard(Modifier.fillMaxWidth().weight(1f), GlassLevel.Sheet, AetherShapes.lg) {
            when {
                granted -> CameraFinder(onResult)
                refused -> EmptyState(
                    AetherIcons.Camera, "Kamera nicht erlaubt",
                    "Ohne Kamera geht es auch: Kopiere am Laptop die Kopplungsadresse und füge sie hier ein.",
                    Modifier.align(Alignment.Center),
                ) {
                    AetherButton("Erneut fragen", { ask.launch(Manifest.permission.CAMERA) }, kind = ButtonKind.Primary)
                }
                else -> EmptyState(
                    AetherIcons.Camera, "Kamera für den QR-Code",
                    "Aether braucht die Kamera nur zum Scannen. Bilder werden nicht gespeichert.",
                    Modifier.align(Alignment.Center),
                )
            }
        }
    }
}

@Composable
private fun CameraFinder(onResult: (String) -> Unit) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val deliver by rememberUpdatedState(onResult)
    val done = remember { AtomicBoolean(false) }
    val executor = remember { Executors.newSingleThreadExecutor() }
    DisposableEffect(Unit) { onDispose { executor.shutdown() } }

    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                val view = PreviewView(ctx)
                val future = ProcessCameraProvider.getInstance(ctx)
                future.addListener({
                    val provider = future.get()
                    val preview = Preview.Builder().build().also { it.surfaceProvider = view.surfaceProvider }
                    val decoder = QrDecoder()
                    val analysis = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
                    analysis.setAnalyzer(executor) { image ->
                        image.use {
                            val plane = it.planes[0]
                            val stride = plane.rowStride
                            val buffer = plane.buffer
                            val bytes = ByteArray(stride * it.height)
                            buffer.get(bytes, 0, minOf(buffer.remaining(), bytes.size))
                            val text = decoder.decode(bytes, it.width, it.height, stride)
                            if (text != null && text.startsWith("aether://", ignoreCase = true) && done.compareAndSet(false, true)) {
                                ContextCompat.getMainExecutor(context).execute { deliver(text) }
                            }
                        }
                    }
                    provider.unbindAll()
                    provider.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
                }, ContextCompat.getMainExecutor(ctx))
                view
            },
        )
        Box(Modifier.size(240.dp).clip(AetherShapes.lg).border(2.dp, Aether.palette.accent, AetherShapes.lg))
    }
}
