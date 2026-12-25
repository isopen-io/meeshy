package me.meeshy.app.kernel

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.core.kernel.kept.KernelKeptShape
import me.meeshy.core.kernel.kept.KernelKeptSubject
import me.meeshy.feature.kernel.R
import me.meeshy.ui.component.kit.MeeshyMedallion
import me.meeshy.ui.component.kit.MeeshyMedallionShape
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private val PICTURE = 44.dp
private const val PREVIEW_EDGE = 256

/**
 * Sous le code, le message qu'on garde (#26055, miroir de `KernelKeepLine(parcel)` d'iOS) : une seule ligne, quel que soit
 * le nombre de ses fichiers, puis où il va. [hasOwnCode] : le dossier d'un de ses fichiers a son propre code.
 */
@Composable
internal fun KernelKeepMessage(message: KernelKeptSubject.Message, hasOwnCode: Boolean, modifier: Modifier = Modifier) {
    val author = message.author.ifBlank { stringResource(R.string.kernel_kept_author_unknown) }
    val excerpt = message.excerpt ?: stringResource(keptKind(message.messageType))
    val shape = message.shape
    val goes = if (shape is KernelKeptShape.Several) stringResource(keptGoesTo(shape), shape.count) else stringResource(keptGoesTo(shape))
    val ownCode = if (hasOwnCode) stringResource(R.string.kernel_kept_opensWithKernelCode) else null
    val said = "$author, $excerpt. ${listOfNotNull(goes, ownCode).joinToString(" ")}"
    Column(
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        modifier = modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.lg).clearAndSetSemantics { contentDescription = said },
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md)) {
            val picture = keptPreview(message.thumbnail)
            if (picture != null) {
                Image(picture, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(PICTURE).clip(RoundedCornerShape(MeeshyRadius.sm)))
            } else {
                MeeshyMedallion(icon = keptIcon(message.messageType), shape = MeeshyMedallionShape.Squircle)
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = author,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                    color = MeeshyTheme.tokens.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                KeepNote(excerpt.replace('\n', ' '), maxLines = 1)
            }
        }
        KeepNote(goes)
        ownCode?.let { KeepNote(it) }
    }
}

@Composable
private fun KeepNote(text: String, maxLines: Int = Int.MAX_VALUE) {
    Text(text = text, style = MaterialTheme.typography.bodySmall, color = MeeshyTheme.tokens.textSecondary, maxLines = maxLines, overflow = TextOverflow.Ellipsis)
}

/** La petite image d'un message, décodée en mémoire ; ses pixels s'effacent avec elle. */
@Composable
internal fun keptPreview(jpeg: ByteArray?): ImageBitmap? {
    val holder = remember(jpeg) { KernelPlainHolder() }
    DisposableEffect(holder) { onDispose { holder.wipe() } }
    val image by produceState<ImageBitmap?>(null, holder) {
        val bitmap = jpeg?.let { decodeErasingOnCancel(it, PREVIEW_EDGE) } ?: return@produceState
        if (holder.keep(bitmap)) value = bitmap.asImageBitmap()
    }
    return image
}
