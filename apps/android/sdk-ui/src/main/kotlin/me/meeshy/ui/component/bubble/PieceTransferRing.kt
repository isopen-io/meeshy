package me.meeshy.ui.component.bubble

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.model.media.MediaUploadProgress
import me.meeshy.sdk.model.piece.PieceBadge
import me.meeshy.ui.R
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyProgressRing
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshySpacing

/** Le pas de lecture des octets envoyés : une tuile ne recompose que sur un changement visible (≈ 0,1 Mo), pas à chaque tronçon. */
private const val UPLOAD_STEP_BYTES = 100_000L
private val TRANSFER_RING_DIAMETER = 44.dp

/**
 * **L'envoi d'UNE pièce, lu sur la pièce** (#25140) : les octets en vol de son téléversement dans le registre de la
 * conversation ([LocalUploadProgress]), par l'identifiant de la pièce — le `cmid` de son téléversement tant que la
 * passerelle ne lui a pas donné le sien. `null` sans envoi en vol, et hors d'un écran de conversation.
 *
 * Seul l'appelant LIT la valeur : poser ce lecteur dans la plus petite composable de la tuile (l'anneau, le badge) garde
 * la recomposition sur elle, ni la liste ni la bulle ne suivent.
 */
@Composable
internal fun rememberPieceUpload(attachmentId: String): MediaUploadProgress.Uploading? {
    val source = LocalUploadProgress.current ?: return null
    val flow = remember(source, attachmentId) {
        source.progress
            .map { (it[attachmentId] as? MediaUploadProgress.Uploading)?.quantized(UPLOAD_STEP_BYTES) }
            .distinctUntilChanged()
    }
    val initial = (source.progress.value[attachmentId] as? MediaUploadProgress.Uploading)?.quantized(UPLOAD_STEP_BYTES)
    val shown by flow.collectAsState(initial = initial)
    return shown
}

/**
 * **L'anneau de transfert d'une pièce** (iOS `DownloadBadgeView`, état « en cours ») : un anneau déterminé et son
 * pourcentage, balayant tant que la taille totale est inconnue, et dessous « octets faits / total ». Il lit la loi pure
 * [PieceBadge.reading] pour les deux sens : envoi et téléchargement. Rien n'est dessiné pour un badge sans transfert en
 * vol. Dit à TalkBack « Envoi en cours, 42 % » ou « Téléchargement 42 % ».
 */
@Composable
internal fun PieceTransferRing(
    badge: PieceBadge,
    modifier: Modifier = Modifier,
    diameter: Dp = TRANSFER_RING_DIAMETER,
    showsBytes: Boolean = true,
) {
    val reading = badge.reading ?: return
    val percent = reading.percent
    val spoken = when {
        percent == null -> stringResource(R.string.kit_progress_ring_busy)
        reading.isUpload -> stringResource(R.string.bubble_send_progress_a11y, percent)
        else -> stringResource(R.string.bubble_file_downloading, percent)
    }
    val bytes = if (showsBytes) reading.doneBytes?.let { done -> transferBytesText(done, reading.totalBytes) } else null
    Column(
        modifier = modifier.clearAndSetSemantics { contentDescription = spoken },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs),
    ) {
        MeeshyProgressRing(
            progress = percent?.let { it / 100f },
            label = null,
            diameter = diameter,
            sweeps = percent == null,
            scrim = true,
            tone = MeeshyGlassTone.Deep,
        )
        if (bytes != null) {
            Text(
                text = bytes,
                color = MeeshyMediaChromeColors.OnMedia,
                style = MaterialTheme.typography.labelSmall,
                maxLines = 1,
                modifier = Modifier
                    .clip(CircleShape)
                    .background(MeeshyMediaChromeColors.Scrim)
                    .padding(horizontal = MeeshySpacing.xsPlus, vertical = MeeshySpacing.xxs),
            )
        }
    }
}

/**
 * L'anneau d'envoi posé sur la tuile qui le monte (au centre d'une vignette ou d'une case de grille, à gauche d'un
 * lecteur vocal : [alignment]) tant que la pièce part ; il disparaît de lui-même quand le registre l'oublie. Rien pour une pièce qui ne part pas.
 */
@Composable
internal fun BoxScope.PieceUploadOverlay(
    attachmentId: String,
    modifier: Modifier = Modifier,
    diameter: Dp = TRANSFER_RING_DIAMETER,
    alignment: Alignment = Alignment.Center,
    showsBytes: Boolean = true,
) {
    val upload = rememberPieceUpload(attachmentId) ?: return
    PieceTransferRing(
        badge = PieceBadge.Uploading(upload.sent, upload.total),
        modifier = modifier.align(alignment),
        diameter = diameter,
        showsBytes = showsBytes,
    )
}

/** « 4,8 MB / 14,2 MB », ou les seuls octets faits quand le total est inconnu. */
@Composable
@ReadOnlyComposable
internal fun transferBytesText(done: Long, total: Long?): String =
    if (total == null) formatTransferBytes(done) else formatTransferBytes(done) + " / " + formatTransferBytes(total)

@Composable
@ReadOnlyComposable
private fun formatTransferBytes(bytes: Long): String = when {
    bytes >= 1_048_576L -> stringResource(R.string.bubble_file_size_mb, "%.1f".format(bytes / 1_048_576.0))
    bytes >= 1_024L -> stringResource(R.string.bubble_file_size_kb, "%.0f".format(bytes / 1_024.0))
    else -> stringResource(R.string.bubble_file_size_bytes, bytes.toString())
}
