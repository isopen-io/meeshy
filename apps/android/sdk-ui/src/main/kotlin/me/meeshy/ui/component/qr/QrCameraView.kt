package me.meeshy.ui.component.qr

import android.content.Context
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * La caméra arrière, qui rend le texte de chaque QR visé. L'hôte a déjà obtenu l'accès à la caméra. Sous [isPaused], l'image
 * continue et rien ne se lit. L'analyse ne garde que la dernière image et tourne hors du fil principal ; la caméra se rend
 * quand la vue part. [onUnavailable] : aucune caméra arrière ne s'ouvre sur cet appareil.
 */
@Composable
public fun QrCameraView(isPaused: Boolean, onRead: (String) -> Unit, onUnavailable: () -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val paused by rememberUpdatedState(isPaused)
    val read by rememberUpdatedState(onRead)
    val unavailable by rememberUpdatedState(onUnavailable)
    val session = remember(context, owner) {
        QrCameraSession(context, owner, isPaused = { paused }, onRead = { read(it) }, onUnavailable = { unavailable() })
    }
    DisposableEffect(session) {
        session.start()
        onDispose { session.release() }
    }
    AndroidView(factory = { session.preview }, modifier = modifier)
}

private class QrCameraSession(
    private val context: Context,
    private val owner: LifecycleOwner,
    private val isPaused: () -> Boolean,
    private val onRead: (String) -> Unit,
    private val onUnavailable: () -> Unit,
) {
    val preview = PreviewView(context).apply {
        implementationMode = PreviewView.ImplementationMode.COMPATIBLE
        scaleType = PreviewView.ScaleType.FILL_CENTER
    }
    private val main = ContextCompat.getMainExecutor(context)
    private val analysis: ExecutorService = Executors.newSingleThreadExecutor()
    private val image = Preview.Builder().build()
    private val frames = ImageAnalysis.Builder().setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build()
    private var provider: ProcessCameraProvider? = null
    private var released = false

    fun start() {
        val future = ProcessCameraProvider.getInstance(context.applicationContext)
        future.addListener({
            if (released) return@addListener
            runCatching { bind(future.get()) }.onFailure { onUnavailable() }
        }, main)
    }

    private fun bind(ready: ProcessCameraProvider) {
        provider = ready
        image.surfaceProvider = preview.surfaceProvider
        frames.setAnalyzer(analysis, ::analyze)
        ready.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, image, frames)
    }

    private fun analyze(frame: ImageProxy) {
        val text = frame.use { if (isPaused()) null else it.luminanceText() } ?: return
        main.execute { if (!released && !isPaused()) onRead(text) }
    }

    private fun ImageProxy.luminanceText(): String? {
        val plane = planes.firstOrNull() ?: return null
        val bytes = ByteArray(plane.buffer.remaining()).also { plane.buffer.get(it) }
        return QrLuminanceReader.read(bytes, width, height, plane.rowStride)
    }

    fun release() {
        released = true
        frames.clearAnalyzer()
        provider?.unbind(image, frames)
        analysis.shutdown()
    }
}
