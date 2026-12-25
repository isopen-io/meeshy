package me.meeshy.app.kernel

import android.content.Context
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaDataSource
import android.media.MediaPlayer
import android.text.format.DateUtils
import android.view.Surface
import android.view.TextureView
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.delay
import me.meeshy.core.kernel.screen.KernelMemoryWindow
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.fullscreen.FullscreenPlayPauseButton
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing

private const val TICK_MS = 250L

/** Le clair servi au lecteur du système depuis la mémoire (miroir de `KernelMemoryResourceLoader` d'iOS) : aucun fichier. */
internal class KernelMemorySource(private val plain: ByteArray) : MediaDataSource() {
    override fun getSize(): Long = plain.size.toLong()

    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (size == 0) return 0
        return KernelMemoryWindow.copy(plain, position, buffer, offset, size).takeIf { it > 0 } ?: END_OF_STREAM
    }

    override fun close() = Unit

    private companion object {
        const val END_OF_STREAM = -1
    }
}

/** La lecture d'une vidéo ou d'un son du coffre. Elle attend un toucher, comme sur iPhone, et cède le son à un appel. */
@Stable
internal class KernelMemoryPlayer(context: Context, plain: ByteArray) {
    var isReady by mutableStateOf(false)
        private set
    var isPlaying by mutableStateOf(false)
        private set
    var hasFailed by mutableStateOf(false)
        private set
    var aspect by mutableFloatStateOf(DEFAULT_ASPECT)
        private set
    var durationMs by mutableIntStateOf(0)
        private set
    var positionMs by mutableIntStateOf(0)
        private set

    private val audio = context.getSystemService(AudioManager::class.java)
    private val usage = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(usage)
        .setOnAudioFocusChangeListener { change ->
            if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) pause()
        }
        .build()
    private val player = MediaPlayer()
    private var released = false

    init {
        player.setOnPreparedListener { prepared() }
        player.setOnVideoSizeChangedListener { _, width, height -> if (width > 0 && height > 0) aspect = width.toFloat() / height }
        player.setOnCompletionListener {
            positionMs = durationMs
            stopped()
        }
        player.setOnErrorListener { _, _, _ ->
            hasFailed = true
            stopped()
            true
        }
        try {
            player.setAudioAttributes(usage)
            player.setDataSource(KernelMemorySource(plain))
            player.prepareAsync()
        } catch (_: Exception) {
            hasFailed = true
        }
    }

    fun toggle() {
        if (!isReady || hasFailed) return
        if (isPlaying) return pause()
        if (audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return
        player.start()
        isPlaying = true
    }

    fun seekTo(position: Int) {
        if (!isReady || hasFailed) return
        positionMs = position.coerceIn(0, durationMs)
        player.seekTo(positionMs.toLong(), MediaPlayer.SEEK_CLOSEST)
    }

    fun tick() {
        if (isPlaying) positionMs = player.currentPosition
    }

    fun showOn(surface: Surface?) {
        if (!released) player.setSurface(surface)
    }

    fun release() {
        if (released) return
        released = true
        stopped()
        isReady = false
        player.release()
    }

    private fun prepared() {
        durationMs = player.duration.coerceAtLeast(0)
        isReady = true
        // La première image paraît avant tout toucher.
        player.seekTo(0L, MediaPlayer.SEEK_CLOSEST)
    }

    private fun pause() {
        if (released || !isPlaying) return
        player.pause()
        stopped()
    }

    private fun stopped() {
        isPlaying = false
        audio.abandonAudioFocusRequest(focus)
    }

    private companion object {
        const val DEFAULT_ASPECT = 16f / 9f
    }
}

/** Une vidéo ou un son du coffre, lu depuis [plain] sans quitter la mémoire (#23873). Sorti de l'écran, il se tait. */
@Composable
internal fun BoxScope.KernelMemoryMedia(plain: ByteArray, isVideo: Boolean) {
    val context = LocalContext.current
    val player = remember(plain) { KernelMemoryPlayer(context, plain) }
    DisposableEffect(player) { onDispose { player.release() } }
    WhileOffScreen(onStopped = player::release)
    LaunchedEffect(player.isPlaying) {
        while (player.isPlaying) {
            player.tick()
            delay(TICK_MS)
        }
    }
    if (player.hasFailed) return ViewerMessage(stringResource(R.string.kernel_viewer_error), Modifier.align(Alignment.Center))
    if (isVideo) {
        Box(Modifier.align(Alignment.Center).aspectRatio(player.aspect)) { KernelVideoSurface(player) }
    } else {
        Icon(
            MeeshyIcons.MusicNote,
            contentDescription = null,
            tint = Color.White.copy(alpha = 0.4f),
            modifier = Modifier.align(Alignment.Center).padding(bottom = 160.dp).size(72.dp),
        )
    }
    FullscreenPlayPauseButton(isPlaying = player.isPlaying, visible = true, onToggle = player::toggle, modifier = Modifier.align(Alignment.Center))
    PlaybackLine(player, Modifier.align(Alignment.BottomCenter))
}

/** Une texture vit dans la fenêtre, donc sous sa protection contre les captures ; une surface séparée y échapperait. */
@Composable
private fun KernelVideoSurface(player: KernelMemoryPlayer) {
    AndroidView(
        modifier = Modifier.fillMaxSize(),
        factory = { context ->
            TextureView(context).apply {
                surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                    private var surface: Surface? = null

                    override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
                        surface = Surface(texture).also(player::showOn)
                    }

                    override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
                        player.showOn(null)
                        surface?.release()
                        surface = null
                        return true
                    }

                    override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = Unit
                    override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit
                }
            }
        },
    )
}

@Composable
private fun PlaybackLine(player: KernelMemoryPlayer, modifier: Modifier) {
    if (player.durationMs <= 0) return
    val seek = stringResource(R.string.kernel_viewer_seek)
    val elapsed = clock(player.positionMs)
    val total = clock(player.durationMs)
    Row(
        modifier = modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.lg, bottom = 96.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        Text(text = elapsed, color = Color.White, style = MaterialTheme.typography.labelMedium)
        Slider(
            value = player.positionMs.toFloat(),
            onValueChange = { player.seekTo(it.toInt()) },
            valueRange = 0f..player.durationMs.toFloat(),
            modifier = Modifier.weight(1f).semantics {
                contentDescription = seek
                stateDescription = "$elapsed / $total"
            },
        )
        Text(text = total, color = Color.White, style = MaterialTheme.typography.labelMedium)
    }
}

private fun clock(milliseconds: Int): String = DateUtils.formatElapsedTime(milliseconds / 1_000L)
