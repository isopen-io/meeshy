package me.meeshy.app.chat

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AddCircle
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Edit
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import coil.compose.AsyncImage
import me.meeshy.feature.chat.R
import me.meeshy.ui.component.fullscreen.FullscreenPlayPauseButton
import me.meeshy.ui.component.kit.MeeshyGlass
import me.meeshy.ui.component.kit.MeeshyLabeledAction
import me.meeshy.ui.component.kit.MeeshyLabeledActionSize
import me.meeshy.ui.component.video.ReelVideoSurface
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMediaChromeColors
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

private val PREVIEW_MAX_HEIGHT = 360.dp

/**
 * Long-press quick look of a recent-media cell, with its actions — port of iOS
 * `RecentMediaPreview` + the cell's context menu (Ajouter / Sélectionner / Éditer / Ajouter au Kernel).
 * A photo renders full quality; a video shows its poster then plays looping WITH
 * sound, whole in its frame like its poster; a tap pauses it and the centre button resumes it.
 * The actions sit on one glass surface of the kit; Éditer only appears when the host wired an
 * editor flow ([canEdit]).
 */
@Composable
internal fun RecentMediaPreviewDialog(
    item: RecentMediaItem,
    poster: Bitmap?,
    accentColor: Color,
    isAttached: Boolean,
    isSelected: Boolean,
    canEdit: Boolean,
    onAdd: () -> Unit,
    onToggleSelect: () -> Unit,
    onEdit: () -> Unit,
    onKeepInKernel: (() -> Unit)? = null,
    onDismiss: () -> Unit,
) {
    val ratio = if (item.width > 0 && item.height > 0) item.width.toFloat() / item.height else 1f
    var paused by remember(item.uri) { mutableStateOf(false) }
    val togglePause = Modifier.pointerInput(item.uri) { detectTapGestures { paused = !paused } }
    Dialog(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            Box(
                modifier = Modifier
                    .heightIn(max = PREVIEW_MAX_HEIGHT)
                    .aspectRatio(ratio.coerceIn(0.4f, 2.5f))
                    .clip(RoundedCornerShape(MeeshyRadius.md))
                    .background(MeeshyMediaChromeColors.MediaBackdrop.copy(alpha = 0.05f))
                    .then(if (item.isVideo) togglePause else Modifier),
            ) {
                if (item.isVideo) {
                    PreviewPoster(poster)
                    ReelVideoSurface(
                        mediaUrl = item.uri.toString(),
                        isActive = true,
                        modifier = Modifier.fillMaxSize(),
                        muted = false,
                        paused = paused,
                        fit = true,
                        onAudioFocusLost = { paused = true },
                    )
                    FullscreenPlayPauseButton(
                        isPlaying = !paused,
                        visible = paused,
                        onToggle = { paused = !paused },
                        modifier = Modifier.align(Alignment.Center),
                    )
                } else {
                    AsyncImage(
                        model = item.uri,
                        contentDescription = null,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.matchParentSize(),
                    )
                }
            }
            PreviewActions(accentColor, isAttached, isSelected, onAdd, onToggleSelect, onEdit.takeIf { canEdit }, onKeepInKernel)
        }
    }
}

@Composable
private fun PreviewActions(
    accentColor: Color,
    isAttached: Boolean,
    isSelected: Boolean,
    onAdd: () -> Unit,
    onToggleSelect: () -> Unit,
    onEdit: (() -> Unit)?,
    onKeepInKernel: (() -> Unit)?,
) {
    MeeshyGlass {
        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.sm),
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            MeeshyLabeledAction(
                title = stringResource(R.string.composer_recent_add),
                icon = Icons.Filled.AddCircle,
                onClick = onAdd,
                size = MeeshyLabeledActionSize.S56,
                enabled = !isAttached,
                tint = accentColor,
            )
            MeeshyLabeledAction(
                title = stringResource(R.string.composer_recent_select),
                icon = Icons.Filled.CheckCircle,
                onClick = onToggleSelect,
                modifier = Modifier.semantics { selected = isSelected },
                size = MeeshyLabeledActionSize.S56,
                isFeatured = isSelected,
                enabled = !isAttached,
                tint = accentColor,
            )
            if (onEdit != null) {
                MeeshyLabeledAction(
                    title = stringResource(R.string.composer_recent_edit),
                    icon = Icons.Filled.Edit,
                    onClick = onEdit,
                    size = MeeshyLabeledActionSize.S56,
                    tint = accentColor,
                )
            }
            if (onKeepInKernel != null) {
                MeeshyLabeledAction(
                    title = stringResource(R.string.chat_action_keep_in_kernel),
                    icon = MeeshyIcons.Lock,
                    onClick = onKeepInKernel,
                    size = MeeshyLabeledActionSize.S56,
                    tint = accentColor,
                )
            }
        }
    }
}

@Composable
private fun PreviewPoster(poster: Bitmap?) {
    if (poster == null) return
    Image(
        bitmap = poster.asImageBitmap(),
        contentDescription = null,
        contentScale = ContentScale.Fit,
        modifier = Modifier.fillMaxSize(),
    )
}
