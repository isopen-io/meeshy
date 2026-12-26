package me.meeshy.app.kernel

import android.text.format.DateUtils
import android.text.format.Formatter
import androidx.annotation.StringRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.text.NumberFormat
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import me.meeshy.core.kernel.chosenName
import me.meeshy.core.kernel.kept.KernelKeptMessage
import me.meeshy.core.kernel.kept.KernelKeptPiece
import me.meeshy.core.kernel.kept.KernelKeptPlace
import me.meeshy.core.kernel.kept.KernelKeptPoll
import me.meeshy.core.kernel.kept.KernelKeptQuote
import me.meeshy.core.kernel.kept.KernelKeptSticker
import me.meeshy.core.kernel.screen.KernelViewerKind
import me.meeshy.feature.kernel.R
import me.meeshy.sdk.model.SharedPlace
import me.meeshy.sdk.model.formattedCoordinates
import me.meeshy.sdk.model.location.PlaceLabels
import me.meeshy.ui.appearance.frameOnScreen
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonSize
import me.meeshy.ui.component.kit.MeeshyGroupCard
import me.meeshy.ui.component.kit.MeeshyGroupCardSurface
import me.meeshy.ui.component.kit.MeeshyMedallion
import me.meeshy.ui.component.kit.MeeshyMedallionShape
import me.meeshy.ui.component.kit.MeeshyPersonRow
import me.meeshy.ui.component.location.PlaceIntents
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private const val PHOTO_EDGE = 1_600

/** Les photos lues à la fois : leurs octets tiennent en mémoire le temps de la lecture, et le tas d'un téléphone est petit. */
private const val PHOTOS_AT_ONCE = 2
private val STICKER = 160.dp

internal typealias KernelKeptRead = suspend (KernelKeptPiece, (Double) -> Unit) -> KernelKeptBytes

@StringRes
internal fun keptPieceKind(mimeType: String): Int = keptKind(
    when (KernelViewerKind.of(mimeType)) {
        KernelViewerKind.PICTURE -> "image"
        KernelViewerKind.VIDEO -> "video"
        KernelViewerKind.SOUND -> "audio"
        else -> "file"
    },
)

/** Les pièces d'origine, dans l'ordre ; la piste traduite se lit avec le vocal qu'elle traduit. Un toucher ouvre la visionneuse du Kernel. */
@Composable
internal fun KernelKeptPieces(message: KernelKeptMessage, languages: List<String>, read: KernelKeptRead, onOpen: (KernelKeptPiece) -> Unit) {
    val turns = remember(message) { Semaphore(PHOTOS_AT_ONCE) }
    message.pieces.forEachIndexed { rank, piece ->
        if (piece.role == KernelKeptPiece.TRANSLATED_AUDIO) return@forEachIndexed
        when (KernelViewerKind.of(piece.mimeType)) {
            KernelViewerKind.PICTURE -> KeptPhoto(piece, read, turns, languages, isSticker = message.sticker != null) { onOpen(piece) }
            KernelViewerKind.VIDEO -> KeptVisual(piece, picture = null, languages, onOpen = { onOpen(piece) }) { MeeshyMedallion(icon = MeeshyIcons.Play) }
            KernelViewerKind.SOUND -> KeptVoice(message.pieces, rank, languages, onOpen)
            else -> KeptFile(piece) { onOpen(piece) }
        }
        piece.title?.let { Text(it, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textPrimary) }
        piece.caption?.let { KernelKeptWords(it.served(languages)) }
    }
}

/** Une photo se charge seule derrière son aperçu, une fois à l'écran ; si elle ne se charge pas, elle le dit et se redemande. */
@Composable
private fun KeptPhoto(
    piece: KernelKeptPiece,
    read: KernelKeptRead,
    turns: Semaphore,
    languages: List<String>,
    isSticker: Boolean,
    onOpen: () -> Unit,
) {
    var isSeen by remember(piece) { mutableStateOf(false) }
    val photo = keptPhoto(piece, isSeen, turns, read)
    val failure = photo.failure?.let { stringResource(it) }
    KeptVisual(
        piece, photo.image, languages, onOpen, isSticker,
        modifier = Modifier.frameOnScreen { if (it) isSeen = true }.semantics { failure?.let { stateDescription = it } },
    ) {
        photo.retry?.let { retry ->
            MeeshyButton(
                title = stringResource(R.string.kernel_retry),
                onClick = retry,
                icon = MeeshyIcons.Refresh,
                kind = MeeshyButtonKind.Tinted,
                size = MeeshyButtonSize.S36,
            )
        }
    }
}

/** Une image ou son aperçu, à sa proportion ; une vidéo ne montre que lui et attend un toucher. */
@Composable
private fun KeptVisual(
    piece: KernelKeptPiece,
    picture: ImageBitmap?,
    languages: List<String>,
    onOpen: () -> Unit,
    isSticker: Boolean = false,
    modifier: Modifier = Modifier,
    over: @Composable () -> Unit,
) {
    val preview = keptPreview(remember(piece) { piece.preview?.bytes() })
    val shown = picture ?: preview
    val label = piece.alt?.served(languages) ?: stringResource(keptPieceKind(piece.mimeType))
    val width = if (isSticker) Modifier.widthIn(max = STICKER) else Modifier.fillMaxWidth()
    Box(
        contentAlignment = Alignment.Center,
        modifier = width
            .aspectRatio(ratio(piece, shown))
            .clip(RoundedCornerShape(if (isSticker) 0.dp else MeeshyRadius.lg))
            .background(MeeshyTheme.tokens.surfaceFill)
            .clickable(role = Role.Button, onClick = onOpen)
            .semantics(mergeDescendants = true) { contentDescription = label }
            .then(modifier),
    ) {
        shown?.let { Image(it, contentDescription = null, contentScale = ContentScale.Fit, modifier = Modifier.fillMaxSize()) }
        over()
    }
}

private fun ratio(piece: KernelKeptPiece, picture: ImageBitmap?): Float {
    if (picture != null && picture.height > 0 && picture.width > 0) return picture.width.toFloat() / picture.height
    val width = piece.width ?: return 1f
    val height = piece.height ?: return 1f
    return if (width > 0 && height > 0) width.toFloat() / height else 1f
}

/** La photo d'une pièce : son image, ou pourquoi elle manque ; [retry] absent, relire échouerait encore. */
private class KeptPhotoState(val image: ImageBitmap?, @StringRes val failure: Int?, val retry: (() -> Unit)?)

/** La photo entière, à la taille de l'écran, lue à son tour ; elle s'efface hors de l'écran et se relit au retour. */
@Composable
private fun keptPhoto(piece: KernelKeptPiece, isSeen: Boolean, turns: Semaphore, read: KernelKeptRead): KeptPhotoState {
    var attempt by remember(piece) { mutableIntStateOf(0) }
    var image by remember(piece, attempt) { mutableStateOf<ImageBitmap?>(null) }
    var failure by remember(piece, attempt) { mutableStateOf<Int?>(null) }
    val holder = remember(piece, attempt) { KernelPlainHolder() }
    DisposableEffect(holder) { onDispose { holder.wipe() } }
    LaunchedEffect(holder, isSeen) {
        if (!isSeen) return@LaunchedEffect
        turns.withPermit {
            val read = read(piece) {}
            if (read is KernelKeptBytes.Read && holder.keep(read.plain)) {
                val bitmap = decodeErasingOnCancel(read.plain, PHOTO_EDGE)
                holder.wipePlain()
                image = bitmap?.takeIf(holder::keep)?.asImageBitmap()
            }
            if (image == null) failure = if (read == KernelKeptBytes.TooHeavy) R.string.kernel_viewer_too_heavy else R.string.kernel_viewer_error
        }
    }
    WhileOffScreen(
        onStopped = {
            image = null
            holder.wipe()
        },
        onBack = { attempt += 1 },
    )
    val retry = { attempt += 1 }
    return KeptPhotoState(image, failure, retry.takeIf { failure == R.string.kernel_viewer_error })
}

/** Un vocal : sa piste traduite et le texte dans la même langue, l'original d'un toucher. */
@Composable
private fun KeptVoice(pieces: List<KernelKeptPiece>, rank: Int, languages: List<String>, onOpen: (KernelKeptPiece) -> Unit) {
    val original = pieces[rank]
    var showsOriginal by remember(original) { mutableStateOf(false) }
    val served = remember(pieces, rank, languages) { KernelKeptVoice.served(pieces, rank, languages) }
    val text = if (showsOriginal) original.transcript?.text else served.text
    KeptFile(if (showsOriginal) original else served.track, onOpen = onOpen)
    text?.let { KernelKeptWords(it) }
    if (served.isTranslated) KernelKeptOriginalToggle(showsOriginal) { showsOriginal = !showsOriginal }
}

/** Ce qu'un vocal gardé donne à lire et à entendre : jamais un texte dans une langue sur une piste dans une autre. */
internal class KernelKeptVoice(val track: KernelKeptPiece, val text: String?, val isTranslated: Boolean) {
    companion object {
        fun served(pieces: List<KernelKeptPiece>, rank: Int, languages: List<String>): KernelKeptVoice {
            val original = pieces[rank]
            val transcript = original.transcript
            val text = transcript?.served(languages)
            if (text == transcript?.text) return KernelKeptVoice(original, text, isTranslated = false)
            val translated = pieces.firstOrNull { it.role == KernelKeptPiece.TRANSLATED_AUDIO && it.of == rank }
            val spoken = transcript?.translations?.firstOrNull { it.language.equals(translated?.language, ignoreCase = true) }?.text
            if (translated == null || spoken == null) return KernelKeptVoice(original, text, isTranslated = true)
            return KernelKeptVoice(translated, spoken, isTranslated = true)
        }
    }
}

@Composable
private fun KeptFile(piece: KernelKeptPiece, onOpen: (KernelKeptPiece) -> Unit) {
    val isSound = KernelViewerKind.of(piece.mimeType) == KernelViewerKind.SOUND
    val kind = stringResource(keptPieceKind(piece.mimeType))
    MeeshyPersonRow(
        title = if (isSound) kind else piece.chosenName ?: kind,
        subtitle = piece.durationMs?.let { DateUtils.formatElapsedTime(it / 1_000L) } ?: Formatter.formatShortFileSize(LocalContext.current, piece.size),
        showsDivider = false,
        onPress = { onOpen(piece) },
        avatar = { MeeshyMedallion(icon = if (isSound) MeeshyIcons.Play else MeeshyIcons.Document, shape = MeeshyMedallionShape.Squircle) },
    )
}

@Composable
internal fun KernelKeptQuoteView(quote: KernelKeptQuote) {
    val overline = when (quote.kind) {
        KernelKeptQuote.STORY -> stringResource(R.string.kernel_kept_quote_story)
        KernelKeptQuote.MOOD -> stringResource(R.string.kernel_kept_quote_mood)
        else -> null
    }
    val line = quote.emoji ?: quote.text
    MeeshyGroupCard(surface = MeeshyGroupCardSurface.Ground, overline = overline, modifier = Modifier.fillMaxWidth()) {
        if (quote.withheld == true) return@MeeshyGroupCard KeptDetail(stringResource(R.string.kernel_kept_quote_withheld))
        quote.author?.let { Text(it, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textPrimary) }
        line?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MeeshyTheme.tokens.textPrimary, maxLines = 6) }
    }
}

/** Un sticker gardé par sa référence : l'emoji, ou ce que son image montrait. */
@Composable
internal fun KernelKeptStickerView(sticker: KernelKeptSticker) {
    val emoji = sticker.emoji
    if (emoji != null) return Text(emoji, style = MaterialTheme.typography.displayLarge)
    Text(sticker.alt ?: stringResource(R.string.kernel_kept_kind_sticker), style = MaterialTheme.typography.bodyLarge, color = MeeshyTheme.tokens.textPrimary)
}

@Composable
internal fun KernelKeptPollView(poll: KernelKeptPoll) {
    val overline = if (poll.closedAt == null) null else stringResource(R.string.kernel_kept_poll_closed)
    val mine = stringResource(R.string.kernel_kept_poll_mine)
    MeeshyGroupCard(overline = overline, modifier = Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
            Text(poll.question, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textPrimary)
            poll.options.forEach { option ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
                    modifier = Modifier.semantics(mergeDescendants = true) { if (option.mine) stateDescription = mine },
                ) {
                    Icon(
                        if (option.mine) MeeshyIcons.CheckCircleFilled else MeeshyIcons.CheckCircle,
                        contentDescription = null,
                        tint = if (option.mine) MeeshyPalette.Indigo500 else MeeshyTheme.tokens.textSecondary,
                    )
                    Text(option.text, style = MaterialTheme.typography.bodyMedium, color = MeeshyTheme.tokens.textPrimary, modifier = Modifier.weight(1f))
                    option.votes?.let { KeptDetail(NumberFormat.getIntegerInstance().format(it)) }
                }
            }
        }
    }
}

@Composable
internal fun KernelKeptPlaceView(place: KernelKeptPlace) {
    val context = LocalContext.current
    val shared = remember(place) { SharedPlace(place.latitude, place.longitude, place.name, place.address, place.category) }
    val (title, detail) = remember(place) { PlaceLabels.infoLines(place.name, place.address) }
    MeeshyGroupCard(modifier = Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
            Text(title ?: shared.formattedCoordinates(), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold, color = MeeshyTheme.tokens.textPrimary)
            detail?.let { KeptDetail(it) }
            MeeshyButton(
                title = stringResource(me.meeshy.ui.R.string.bubble_location_open),
                onClick = { PlaceIntents.openInMaps(context, shared) },
                icon = MeeshyIcons.Map,
                kind = MeeshyButtonKind.Tinted,
                size = MeeshyButtonSize.S44,
            )
        }
    }
}
