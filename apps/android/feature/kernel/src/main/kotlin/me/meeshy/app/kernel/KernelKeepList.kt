package me.meeshy.app.kernel

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import java.time.ZoneId
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import me.meeshy.core.kernel.keep.isPieceOnly
import me.meeshy.core.kernel.vault.KernelIncoming
import me.meeshy.feature.kernel.R
import me.meeshy.sdk.model.KeepProvenance
import me.meeshy.ui.format.RelativeTimeLongText
import me.meeshy.ui.format.rememberRelativeTimeLongStrings
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

internal const val KERNEL_KEEP_LIST_TAG = "kernel.keep.list"

private val TOUCH = 48.dp
private val PICTURE = 36.dp
private val ROW = 56.dp
private val COUNT = 28.dp
private const val PICTURE_EDGE = 128
private const val PICTURE_MAX_BYTES = 16L * 1024 * 1024
private const val STACKS_FROM = 1.3f

/**
 * Ce que la liste garde toujours à l'écran : l'élément seul, plus haut quand un grand texte empile ce qu'il dit de la pièce
 * d'un message, ou le nombre et une rangée et demie, qu'on voit défiler.
 */
@Composable
internal fun keepListFloor(items: List<KernelIncoming>): Dp {
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    val tall = ROW * scale * 1.6f
    return when {
        items.size > 1 -> COUNT * scale + tall
        scale > STACKS_FROM && items.any { it.isPieceOnly } -> tall
        else -> ROW * scale
    }
}

/**
 * **Ce qu'on ajoute, sous le code** (#26100, miroir de `KernelKeepList` d'iOS) : vignette, nom, dossier d'arrivée, et tout
 * à droite la croix qui retire l'élément de l'ajout, sans toucher à l'original. Un appui long en montre l'aperçu. La pièce
 * d'un message gardée sans lui le dit, sous son nom et au lecteur d'écran (#26551).
 */
@Composable
internal fun KernelKeepList(items: List<KernelIncoming>, onPreview: (KernelIncoming) -> Unit, onRemove: (KernelIncoming) -> Unit, modifier: Modifier = Modifier) {
    Column(modifier = modifier.fillMaxWidth().testTag(KERNEL_KEEP_LIST_TAG)) {
        if (items.size > 1) {
            Text(
                text = stringResource(R.string.kernel_keep_mediaCount, items.size),
                style = MaterialTheme.typography.labelLarge,
                color = MeeshyTheme.tokens.textSecondary,
                modifier = Modifier.padding(horizontal = MeeshySpacing.lg).semantics { heading() },
            )
        }
        LazyColumn {
            items(items, key = { it.clientItemId }) { item -> KeepLine(item, { onPreview(item) }, { onRemove(item) }) }
        }
    }
}

@Composable
private fun KeepLine(item: KernelIncoming, onPreview: () -> Unit, onRemove: () -> Unit) {
    val haptics = rememberMeeshyHaptics()
    val preview by rememberUpdatedState(onPreview)
    val folder = categoryTitle(item.category)
    val provenance = item.cameFrom?.let { keepProvenanceLine(it) }
    val limit = if (item.isPieceOnly) stringResource(R.string.kernel_kept_goes_pieceOnly) else null
    val named = "${listOfNotNull(item.name, provenance).joinToString(", ")}."
    val spoken = listOfNotNull(named, limit, stringResource(R.string.kernel_keep_filedIn, folder)).joinToString(" ")
    val previewLabel = stringResource(R.string.kernel_keep_line_preview)
    val removeLabel = stringResource(R.string.kernel_keep_line_remove)
    val removeNamed = stringResource(R.string.kernel_keep_line_removeNamed, item.name)
    val stacked = LocalDensity.current.fontScale > STACKS_FROM
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.xs)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
            modifier = Modifier
                .weight(1f)
                .heightIn(min = ROW)
                .pointerInput(item.clientItemId) {
                    detectTapGestures(onLongPress = {
                        haptics.light()
                        preview()
                    })
                }
                .clearAndSetSemantics {
                    contentDescription = spoken
                    customActions = listOf(
                        CustomAccessibilityAction(previewLabel) { onPreview(); true },
                        CustomAccessibilityAction(removeLabel) { onRemove(); true },
                    )
                },
        ) {
            KeepPicture(item)
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = item.name,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                    color = MeeshyTheme.tokens.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                provenance?.let { KeepDetail(it) }
                limit?.let { KeepDetail(it, maxLines = Int.MAX_VALUE) }
                if (stacked) KeepDetail(folder)
            }
            if (!stacked) KeepDetail(folder)
        }
        IconButton(onClick = onRemove, modifier = Modifier.size(TOUCH)) {
            Icon(MeeshyIcons.Close, contentDescription = removeNamed, tint = MeeshyTheme.tokens.textSecondary)
        }
    }
}

/** « de Awa · il y a 2 h » ; sans auteur connu, la date seule (#24654, `KernelProvenance.line` d'iOS). */
@Composable
private fun keepProvenanceLine(provenance: KeepProvenance): String {
    val strings = rememberRelativeTimeLongStrings()
    val said = remember(provenance, strings) {
        RelativeTimeLongText.long(provenance.atMillis, System.currentTimeMillis(), ZoneId.systemDefault(), Locale.getDefault(), strings)
    }
    return provenance.author?.let { stringResource(R.string.kernel_keep_from, it, said) } ?: said
}

@Composable
private fun KeepDetail(text: String, maxLines: Int = 1) {
    Text(text = text, style = MaterialTheme.typography.bodySmall, color = MeeshyTheme.tokens.textSecondary, maxLines = maxLines, overflow = TextOverflow.Ellipsis)
}

/** La vignette se tire des octets déjà lus en mémoire, et ses pixels s'effacent avec la rangée. */
@Composable
private fun KeepPicture(item: KernelIncoming) {
    val image = rememberKeepPicture(item)
    val shape = RoundedCornerShape(MeeshyRadius.sm)
    if (image != null) {
        Image(bitmap = image, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.size(PICTURE).clip(shape))
        return
    }
    Box(contentAlignment = Alignment.Center, modifier = Modifier.size(PICTURE).background(MeeshyTheme.tokens.surfaceFill, shape)) {
        Icon(categoryIcon(item.category), contentDescription = null, tint = MeeshyPalette.Indigo400)
    }
}

@Composable
private fun rememberKeepPicture(item: KernelIncoming): ImageBitmap? {
    val holder = remember(item.clientItemId) { KernelPlainHolder() }
    DisposableEffect(holder) { onDispose { holder.wipe() } }
    val image by produceState<ImageBitmap?>(null, item.clientItemId) {
        if (!kernelShowsPicture(item.mimeType) || item.size > PICTURE_MAX_BYTES) return@produceState
        val bitmap: Bitmap = item.readPlain()?.takeIf(holder::keep)?.let { decodeErasingOnCancel(it, PICTURE_EDGE) } ?: return@produceState holder.wipePlain()
        holder.wipePlain()
        if (holder.keep(bitmap)) value = bitmap.asImageBitmap()
    }
    return image
}

/** Une COPIE des octets que la garde tient déjà : ni réseau, ni disque, et l'élément à garder reste intact quand elle s'efface. */
internal suspend fun KernelIncoming.readPlain(): ByteArray? = withContext(Dispatchers.Default) {
    try {
        source?.let { it.read(0, it.size.toInt()) }
    } catch (_: OutOfMemoryError) {
        null
    }
}
