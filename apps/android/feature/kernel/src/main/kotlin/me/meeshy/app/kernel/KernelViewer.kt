package me.meeshy.app.kernel

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.text.NumberFormat
import java.util.concurrent.atomic.AtomicReference
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing

private const val MAX_VIEWER_EDGE = 2_048

/** Les types dont la visionneuse montre le contenu ; les autres disent qu'ils n'ont pas d'aperçu. */
internal fun kernelShowsPicture(mimeType: String): Boolean = mimeType.startsWith("image/")

/** Un texte se lit dans la visionneuse (#26192) : un lien ou une note reçus d'une autre app y reviennent en clair. */
internal fun kernelShowsText(mimeType: String): Boolean = mimeType.startsWith("text/")

/** Ce qu'un texte montre au plus : au-delà, une seule vue ne tiendrait pas la mise en page. */
private const val MAX_TEXT_BYTES = 256 * 1_024

/** Ce que la visionneuse montre : la lecture en cours, une image, un texte, un type sans aperçu, ou un échec. */
private sealed interface Viewing {
    data class Reading(val fraction: Double) : Viewing
    class Picture(val image: ImageBitmap) : Viewing
    class Words(val text: String) : Viewing
    data object NoPreview : Viewing
    data object Failed : Viewing
}

/**
 * La visionneuse du Kernel (N10), miroir resserré de `KernelViewerView` d'iOS : l'élément se lit et se déchiffre EN
 * MÉMOIRE, sa progression s'affiche, puis une image ou un texte se montre ; les autres types ne se lisent pas et disent qu'ils n'ont pas d'aperçu
 * (la lecture vidéo, audio et document suit, #23850). Le clair s'efface dès que la visionneuse se ferme.
 */
@Composable
internal fun KernelViewer(
    entry: KernelEntry,
    read: suspend (KernelEntry, (Double) -> Unit) -> ByteArray?,
    onClose: () -> Unit,
    onSend: ((ByteArray?) -> Unit)? = null,
) {
    KernelViewer(
        entry.id, entry.manifest.name, entry.manifest.mimeType, read = { progress -> read(entry, progress) },
        onClose = onClose, addedWithoutCode = entry.isDeposit, onSend = onSend,
    )
}

/**
 * La même visionneuse, pour un clair que [read] rend sans passer par le coffre : ce qu'on s'apprête à y ajouter (#26100).
 * [addedWithoutCode] se dit (#25158) : qui tenait l'appareil déverrouillé a pu l'y mettre.
 */
@Composable
internal fun KernelViewer(
    id: String,
    name: String,
    mimeType: String,
    read: suspend ((Double) -> Unit) -> ByteArray?,
    onClose: () -> Unit,
    addedWithoutCode: Boolean = false,
    onSend: ((ByteArray?) -> Unit)? = null,
) {
    BackHandler(onBack = onClose)
    val holder = remember(id) { KernelPlainHolder() }
    DisposableEffect(id) { onDispose { holder.wipe() } }
    val viewing by rememberViewing(id, mimeType, holder, keepsPlain = onSend != null, read)
    Box(modifier = Modifier.fillMaxSize().background(Color.Black)) {
        when (val shown = viewing) {
            is Viewing.Reading -> Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
                modifier = Modifier.align(Alignment.Center),
            ) {
                CircularProgressIndicator(progress = { shown.fraction.toFloat() }, color = Color.White)
                Text(text = percent(shown.fraction), color = Color.White, style = MaterialTheme.typography.labelLarge)
            }
            is Viewing.Picture -> Image(
                bitmap = shown.image,
                contentDescription = name,
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize(),
            )
            is Viewing.Words -> Text(
                text = shown.text,
                color = Color.White,
                style = MaterialTheme.typography.bodyLarge,
                modifier = Modifier.fillMaxSize().statusBarsPadding().verticalScroll(rememberScrollState()).padding(MeeshySpacing.xxl),
            )
            Viewing.NoPreview -> ViewerMessage(stringResource(R.string.kernel_viewer_noPreview), Modifier.align(Alignment.Center))
            Viewing.Failed -> ViewerMessage(stringResource(R.string.kernel_viewer_error), Modifier.align(Alignment.Center))
        }
        ViewerFoot(addedWithoutCode, onSend?.let { send -> { send(holder.take()) } }, Modifier.align(Alignment.BottomCenter))
        IconButton(onClick = onClose, modifier = Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(MeeshySpacing.sm)) {
            Icon(MeeshyIcons.Close, contentDescription = stringResource(R.string.kernel_close), tint = Color.White)
        }
    }
}

/** Le contenu lu, puis montré. [keepsPlain] : le clair reste jusqu'à la fermeture, parce qu'un envoi peut le reprendre. */
@Composable
private fun rememberViewing(
    id: String,
    mimeType: String,
    holder: KernelPlainHolder,
    keepsPlain: Boolean,
    read: suspend ((Double) -> Unit) -> ByteArray?,
): State<Viewing> {
    val readable = kernelShowsPicture(mimeType) || kernelShowsText(mimeType)
    return produceState<Viewing>(if (readable) Viewing.Reading(0.0) else Viewing.NoPreview, id) {
        if (!readable) return@produceState
        value = try {
            val plain = read { value = Viewing.Reading(it) }
            when {
                plain == null -> Viewing.Failed
                !holder.keep(plain) -> Viewing.Failed
                kernelShowsText(mimeType) -> {
                    val text = plain.decodeToString(0, minOf(plain.size, MAX_TEXT_BYTES))
                    if (!keepsPlain) holder.wipePlain()
                    Viewing.Words(text)
                }
                else -> {
                    val image = decodeErasingOnCancel(plain, MAX_VIEWER_EDGE)
                    if (!keepsPlain) holder.wipePlain()
                    if (image != null && holder.keep(image)) Viewing.Picture(image.asImageBitmap()) else Viewing.NoPreview
                }
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            Viewing.Failed
        }
    }
}

/** Au pied de la visionneuse : ce que l'ajout sans code doit dire, et « Envoyer » quand on choisit. */
@Composable
private fun ViewerFoot(addedWithoutCode: Boolean, onSend: (() -> Unit)?, modifier: Modifier) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        modifier = modifier.navigationBarsPadding().padding(MeeshySpacing.md),
    ) {
        if (addedWithoutCode) {
            Text(
                text = stringResource(R.string.kernel_item_addedWithoutCode),
                color = Color.White,
                style = MaterialTheme.typography.labelLarge,
                modifier = Modifier
                    .background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(8.dp))
                    .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.xs),
            )
        }
        onSend?.let { MeeshyButton(title = stringResource(R.string.kernel_send), onClick = it, tint = LocalKernelHostTint.current) }
    }
}

@Composable
private fun ViewerMessage(text: String, modifier: Modifier) {
    Text(text = text, color = Color.White, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge, modifier = modifier.padding(MeeshySpacing.xxl))
}

/**
 * Le clair lu pour la visionneuse : ses octets s'effacent dès l'image décodée, et l'image elle-même à la fermeture —
 * jamais laissés au ramasse-miettes. Une lecture qui aboutit APRÈS la fermeture est effacée aussitôt reçue.
 */
internal class KernelPlainHolder {
    private var plain: ByteArray? = null
    private var image: Bitmap? = null
    private var closed = false

    @Synchronized
    fun keep(bytes: ByteArray): Boolean {
        if (closed) bytes.fill(0) else plain = bytes
        return !closed
    }

    @Synchronized
    fun keep(bitmap: Bitmap): Boolean {
        if (closed) bitmap.eraseIfMutable() else image = bitmap
        return !closed
    }

    /** Rend le clair à qui l'envoie : il ne s'efface plus ici, et n'est pas relu. `null` tant qu'il n'est pas lu. */
    @Synchronized
    fun take(): ByteArray? = plain.also { plain = null }

    @Synchronized
    fun wipePlain() {
        plain?.fill(0)
        plain = null
    }

    @Synchronized
    fun wipe() {
        closed = true
        wipePlain()
        image?.eraseIfMutable()
        image = null
    }
}

/** Une visionneuse fermée pendant le décodage écrase l'image décodée au lieu de la laisser au ramasse-miettes. */
internal suspend fun decodeErasingOnCancel(bytes: ByteArray, maxEdge: Int): Bitmap? {
    val decoded = AtomicReference<Bitmap?>(null)
    return try {
        withContext(Dispatchers.Default) { decode(bytes, maxEdge).also(decoded::set) }
    } catch (cancelled: CancellationException) {
        decoded.get()?.eraseIfMutable()
        throw cancelled
    }
}

private fun decode(bytes: ByteArray, maxEdge: Int): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / sample > maxEdge) sample *= 2
    val options = BitmapFactory.Options().apply {
        inSampleSize = sample
        inMutable = true
    }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
}

private fun percent(fraction: Double): String = NumberFormat.getPercentInstance().format(fraction.coerceIn(0.0, 1.0))
