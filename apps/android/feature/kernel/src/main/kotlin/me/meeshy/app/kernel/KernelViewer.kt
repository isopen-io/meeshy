package me.meeshy.app.kernel

import android.content.Context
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
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.chosenName
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.screen.KernelViewerKind
import me.meeshy.core.kernel.vault.KernelEntry
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing

private const val MAX_VIEWER_EDGE = 2_048
private val TOP_BAR = 48.dp

/** Ce qui se dessine en vignette : une image, et elle seule. */
internal fun kernelShowsPicture(mimeType: String): Boolean = KernelViewerKind.of(mimeType) == KernelViewerKind.PICTURE

/** Ce qu'un texte montre au plus : au-delà, une seule vue ne tiendrait pas la mise en page. */
private const val MAX_TEXT_BYTES = 256 * 1_024

/** Ce que la visionneuse montre : la lecture en cours, le contenu, un type sans aperçu, ou un échec qui se rejoue. */
private sealed interface Viewing {
    data class Reading(val fraction: Double) : Viewing
    class Picture(val image: ImageBitmap) : Viewing
    class Words(val text: String) : Viewing
    class Media(val plain: ByteArray, val isVideo: Boolean) : Viewing
    class Pages(val document: KernelMemoryDocument) : Viewing
    data object NoPreview : Viewing
    data object TooHeavy : Viewing
    data object Failed : Viewing
}

/**
 * La visionneuse du Kernel (N10), miroir de `KernelViewerView` d'iOS : l'élément se lit et se déchiffre EN MÉMOIRE sous
 * son nom, sa progression s'affiche, puis une image, un texte, une vidéo, un son ou un PDF s'ouvre (#23873) ; un échec se
 * rejoue, un autre type dit qu'il n'a pas d'aperçu. Le clair s'efface dès que la visionneuse se ferme ou quitte l'écran,
 * verrouillage compris ; au retour, l'élément se relit si le Kernel est encore ouvert.
 */
@Composable
internal fun KernelViewer(
    entry: KernelEntry,
    read: suspend (KernelEntry, (Double) -> Unit) -> ByteArray?,
    onClose: () -> Unit,
    onSend: ((ByteArray?) -> Unit)? = null,
) {
    KernelViewer(
        entry.id, shownName(entry.manifest), entry.manifest.mimeType, read = { progress -> read(entry, progress) },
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
) = ViewerPage(id, name, mimeType, read = { progress -> KernelKeptBytes.of(read(progress)) }, onClose, addedWithoutCode, onSend)

/** La même visionneuse, pour une pièce d'un message gardé : trop lourde pour ce téléphone, elle le dit et reste intacte (#26055). */
@Composable
internal fun KernelViewer(id: String, piece: KernelKeptPiece, read: KernelKeptRead, onClose: () -> Unit) = ViewerPage(
    id, piece.chosenName ?: stringResource(keptPieceKind(piece.mimeType)), piece.mimeType, read = { progress -> read(piece, progress) },
    onClose = onClose, addedWithoutCode = false, onSend = null,
)

@Composable
private fun ViewerPage(
    id: String,
    name: String,
    mimeType: String,
    read: suspend ((Double) -> Unit) -> KernelKeptBytes,
    onClose: () -> Unit,
    addedWithoutCode: Boolean,
    onSend: ((ByteArray?) -> Unit)?,
) {
    BackHandler(onBack = onClose)
    var attempt by remember(id) { mutableIntStateOf(0) }
    val holder = remember(id, attempt) { KernelPlainHolder() }
    DisposableEffect(holder) { onDispose { holder.wipe() } }
    val viewing = remember(id, attempt) { mutableStateOf(unread(mimeType)) }
    ReadInto(viewing, mimeType, holder, keepsPlain = onSend != null, read)
    WhileOffScreen(
        onStopped = {
            holder.wipe()
            viewing.value = unread(mimeType)
        },
        onBack = { attempt += 1 },
    )
    Box(modifier = Modifier.fillMaxSize().background(Color.Black)) {
        when (val shown = viewing.value) {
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
                modifier = Modifier.fillMaxSize().statusBarsPadding().padding(top = TOP_BAR).verticalScroll(rememberScrollState()).padding(MeeshySpacing.xxl),
            )
            is Viewing.Media -> KernelMemoryMedia(shown.plain, shown.isVideo)
            is Viewing.Pages -> KernelDocumentPages(shown.document)
            Viewing.NoPreview -> ViewerMessage(stringResource(R.string.kernel_viewer_noPreview), Modifier.align(Alignment.Center))
            Viewing.TooHeavy -> ViewerMessage(stringResource(R.string.kernel_viewer_too_heavy), Modifier.align(Alignment.Center))
            Viewing.Failed -> ViewerFailure(Modifier.align(Alignment.Center)) { attempt += 1 }
        }
        ViewerFoot(addedWithoutCode, onSend?.let { send -> { send(holder.take()) } }, Modifier.align(Alignment.BottomCenter))
        ViewerTop(name, onClose, Modifier.align(Alignment.TopCenter))
    }
}

/** Le nom du fichier et sa fermeture, au-dessus de tout contenu. */
@Composable
private fun ViewerTop(name: String, onClose: () -> Unit, modifier: Modifier) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = modifier
            .fillMaxWidth()
            .background(Color.Black.copy(alpha = 0.55f))
            .statusBarsPadding()
            .padding(start = MeeshySpacing.lg, end = MeeshySpacing.xs),
    ) {
        Text(
            text = name,
            color = Color.White,
            style = MaterialTheme.typography.titleSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f).semantics { heading() },
        )
        IconButton(onClick = onClose) {
            Icon(MeeshyIcons.Close, contentDescription = stringResource(R.string.kernel_close), tint = Color.White)
        }
    }
}

@Composable
private fun ViewerFailure(modifier: Modifier, onRetry: () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = modifier.semantics { liveRegion = LiveRegionMode.Polite }) {
        ViewerMessage(stringResource(R.string.kernel_viewer_error), Modifier)
        MeeshyButton(title = stringResource(R.string.kernel_retry), onClick = onRetry, tint = LocalKernelHostTint.current)
    }
}

/**
 * Avant toute lecture, et dès que l'écran s'arrête : l'état ne tient plus aucun contenu. Compose ne recompose pas une fenêtre
 * arrêtée : un texte déjà posé reste donc dans son nœud jusqu'au retour, où il part avant d'être redessiné.
 */
private fun unread(mimeType: String): Viewing =
    if (KernelViewerKind.of(mimeType) == KernelViewerKind.NONE) Viewing.NoPreview else Viewing.Reading(0.0)

/**
 * Lit le contenu dans [viewing], un état neuf par essai. [keepsPlain] : le clair reste jusqu'à la fermeture, parce qu'un envoi
 * peut le reprendre ; une vidéo, un son et un document le gardent aussi, ils s'y lisent.
 */
@Composable
private fun ReadInto(
    viewing: MutableState<Viewing>,
    mimeType: String,
    holder: KernelPlainHolder,
    keepsPlain: Boolean,
    read: suspend ((Double) -> Unit) -> KernelKeptBytes,
) {
    val context = LocalContext.current
    val kind = KernelViewerKind.of(mimeType)
    LaunchedEffect(viewing) {
        if (kind == KernelViewerKind.NONE) return@LaunchedEffect
        viewing.value = try {
            when (val read = read { viewing.value = Viewing.Reading(it) }) {
                is KernelKeptBytes.Read -> if (holder.keep(read.plain)) open(context, kind, read.plain, holder, keepsPlain) else Viewing.Failed
                KernelKeptBytes.TooHeavy -> Viewing.TooHeavy
                KernelKeptBytes.Failed -> Viewing.Failed
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            Viewing.Failed
        }
    }
}

private suspend fun open(context: Context, kind: KernelViewerKind, plain: ByteArray, holder: KernelPlainHolder, keepsPlain: Boolean): Viewing = when (kind) {
    KernelViewerKind.PICTURE -> {
        val image = decodeErasingOnCancel(plain, MAX_VIEWER_EDGE)
        if (!keepsPlain) holder.wipePlain()
        if (image != null && holder.keep(image)) Viewing.Picture(image.asImageBitmap()) else Viewing.NoPreview
    }
    KernelViewerKind.TEXT -> {
        val text = plain.decodeToString(0, minOf(plain.size, MAX_TEXT_BYTES))
        if (!keepsPlain) holder.wipePlain()
        Viewing.Words(text)
    }
    KernelViewerKind.VIDEO, KernelViewerKind.SOUND -> Viewing.Media(plain, isVideo = kind == KernelViewerKind.VIDEO)
    // Le document se confie au tenant AVANT de revenir : une visionneuse fermée entre-temps le libère quand même.
    KernelViewerKind.DOCUMENT -> withContext(Dispatchers.IO) { KernelMemoryDocument.open(context, plain)?.takeIf { holder.keep(it) } }
        ?.let { Viewing.Pages(it) } ?: Viewing.NoPreview
    KernelViewerKind.NONE -> Viewing.NoPreview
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
internal fun ViewerMessage(text: String, modifier: Modifier) {
    Text(text = text, color = Color.White, textAlign = TextAlign.Center, style = MaterialTheme.typography.bodyLarge, modifier = modifier.padding(MeeshySpacing.xxl))
}

/**
 * Le clair lu pour la visionneuse : ses octets s'effacent dès l'image décodée, et l'image elle-même à la fermeture —
 * jamais laissés au ramasse-miettes. Une lecture qui aboutit APRÈS la fermeture est effacée aussitôt reçue.
 */
internal class KernelPlainHolder {
    private var plain: ByteArray? = null
    private var image: Bitmap? = null
    private var document: AutoCloseable? = null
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

    @Synchronized
    fun keep(opened: AutoCloseable): Boolean {
        if (closed) opened.close() else document = opened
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
        document?.close()
        document = null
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
