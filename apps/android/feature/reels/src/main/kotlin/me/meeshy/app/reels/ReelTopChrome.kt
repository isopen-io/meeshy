package me.meeshy.app.reels

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import me.meeshy.app.stories.StoryVideoExportMenuEntries
import me.meeshy.app.stories.StoryViewersSheet
import me.meeshy.app.feed.PublicationVisibilitySheet
import me.meeshy.app.feed.LocalPostCardImager
import me.meeshy.app.stories.rememberSceneVideoExport
import me.meeshy.feature.reels.R
import me.meeshy.feature.feed.R as FeedR
import me.meeshy.sdk.model.ReelMenu
import me.meeshy.sdk.model.fullscreen.FullscreenChromeSymbol
import me.meeshy.ui.component.chrome.FullscreenTopBar
import me.meeshy.ui.component.fullscreen.FullscreenChromeButton
import me.meeshy.ui.component.fullscreen.FullscreenChromeVisibility
import me.meeshy.ui.component.fullscreen.icon
import me.meeshy.ui.component.kernel.rememberKeepingPermission
import me.meeshy.ui.component.kernel.rememberKernelLinkKeep
import me.meeshy.ui.component.presentation.MeeshySheetPresence
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette

/**
 * La barre haute du lecteur de réels : sortie à l'extrémité de début, puis le son (seulement
 * pour un réel qui en porte : un bouton sur un réel sans piste serait du chrome mort) et le menu « … » du réel
 * affiché. Elle s'efface avec le reste du chrome en mode immersif et rend le chrome au toucher
 * (relais TalkBack compris).
 */
@Composable
internal fun ReelTopChrome(
    reel: ReelPresentation?,
    chromeHidden: Boolean,
    muted: Boolean,
    showsMute: Boolean,
    viewModel: ReelsViewModel,
    onClose: () -> Unit,
    onToggleMute: () -> Unit,
    onReveal: () -> Unit,
    onOpen: (String) -> Unit,
    onShare: (ReelPresentation) -> Unit,
    onEdit: ((String) -> Unit)? = null,
) {
    FullscreenChromeVisibility(visible = !chromeHidden, modifier = Modifier, onReveal = onReveal) {
        FullscreenTopBar(
            onClose = onClose,
            trailing = {
                if (showsMute) FullscreenChromeButton(
                    icon = if (muted) MeeshyIcons.VolumeOff else MeeshyIcons.VolumeUp,
                    label = stringResource(if (muted) R.string.reels_unmute else R.string.reels_mute),
                    onClick = onToggleMute,
                    isActive = !muted,
                    activeTint = MeeshyPalette.White,
                )
                if (reel != null) {
                    ReelMenuButton(reel = reel, viewModel = viewModel, onOpen = onOpen, onShare = onShare, onEdit = onEdit)
                }
            },
        )
    }
}

/** L'accent de marque, comme la feuille des vues ouverte depuis le détail d'un post. */
private const val VIEWERS_ACCENT = "6366F1"

@Composable
private fun ReelMenuButton(
    reel: ReelPresentation,
    viewModel: ReelsViewModel,
    onOpen: (String) -> Unit,
    onShare: (ReelPresentation) -> Unit,
    onEdit: ((String) -> Unit)?,
) {
    var reporting by remember(reel.id) { mutableStateOf(false) }
    var viewing by remember(reel.id) { mutableStateOf(false) }
    var changingVisibility by remember(reel.id) { mutableStateOf(false) }
    var expanded by remember { mutableStateOf(false) }
    val haptics = rememberMeeshyHaptics()
    val context = LocalContext.current
    val text = reel.captionOriginal ?: reel.caption
    // Le réel ENTIER, scène ou vidéo, sort par le moteur d'export des stories (#13896).
    val export = rememberSceneVideoExport { listOfNotNull(reel.export) }
    val cardImager = LocalPostCardImager.current
    val keepLink = rememberKernelLinkKeep(reel.kernelMark)
    val permission = rememberKeepingPermission(reel.id, reel.allowsKeeping, offered = reel.offersKeepingPermission)
    if (reporting) ReelReportDialog(
        onDismiss = { reporting = false },
        onPick = { reason ->
            reporting = false
            viewModel.report(reel.id, reason)
        },
    )
    if (viewing) StoryViewersSheet(storyId = reel.id, accentHex = VIEWERS_ACCENT, onDismiss = { viewing = false })
    MeeshySheetPresence(Unit.takeIf { changingVisibility }) {
        PublicationVisibilitySheet(
            visibility = viewModel.visibility(reel),
            viewerRole = viewModel.viewerRole,
            onDismiss = { changingVisibility = false },
            onAccept = { level, reason ->
                changingVisibility = false
                viewModel.changeVisibility(reel.id, level, reason)
            },
        )
    }
    Box {
        FullscreenChromeButton(
            icon = FullscreenChromeSymbol.More.icon,
            label = stringResource(R.string.reels_menu_hint),
            onClick = { expanded = true },
            isActive = expanded,
        )
        DropdownMenu(expanded = expanded && !export.busy, onDismissRequest = { expanded = false }) {
            ReelMenu.actions(
                isOwn = viewModel.isOwn(reel),
                hasText = !text.isNullOrBlank(),
                exportable = reel.export != null,
                canEdit = onEdit != null,
                commentsDisabled = reel.commentsDisabled,
                viewerRole = viewModel.viewerRole,
                canToggleComments = viewModel.canToggleComments,
                canKeepInKernel = keepLink != null,
                canAllowKeeping = permission != null,
                visibility = viewModel.visibility(reel),
            ).forEach { action ->
                if (action == ReelMenu.Action.EXPORT) {
                    StoryVideoExportMenuEntries(
                        onPick = { mode ->
                            expanded = false
                            haptics.light()
                            export.start(mode)
                        },
                        onImager = cardImager?.let { imager ->
                            reel.imagerRequest(export)?.let { request -> { expanded = false; haptics.light(); imager(request) } }
                        },
                    )
                    return@forEach
                }
                ReelMenuEntry(action, checked = permission?.isAllowed.takeIf { action == ReelMenu.Action.ALLOW_KEEPING }) {
                    expanded = false
                    when (action) {
                        ReelMenu.Action.OPEN -> onOpen(reel.id)
                        ReelMenu.Action.COPY_TEXT -> {
                            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                            clipboard.setPrimaryClip(ClipData.newPlainText(null, text.orEmpty()))
                            haptics.success()
                        }
                        ReelMenu.Action.SHARE -> {
                            haptics.light()
                            onShare(reel)
                        }
                        ReelMenu.Action.KEEP_IN_KERNEL -> {
                            haptics.light()
                            keepLink?.invoke()
                        }
                        ReelMenu.Action.PIN -> {
                            haptics.light()
                            viewModel.pin(reel.id)
                        }
                        ReelMenu.Action.DELETE -> {
                            haptics.medium()
                            viewModel.delete(reel.id)
                        }
                        ReelMenu.Action.REPORT -> {
                            haptics.medium()
                            reporting = true
                        }
                        ReelMenu.Action.VIEWS -> {
                            haptics.light()
                            viewing = true
                        }
                        ReelMenu.Action.CHANGE_VISIBILITY -> {
                            haptics.medium()
                            changingVisibility = true
                        }
                        ReelMenu.Action.EDIT -> {
                            haptics.light()
                            onEdit?.invoke(reel.id)
                        }
                        ReelMenu.Action.DISABLE_COMMENTS, ReelMenu.Action.ENABLE_COMMENTS -> {
                            haptics.light()
                            viewModel.toggleComments(reel.id)
                        }
                        ReelMenu.Action.ALLOW_KEEPING -> {
                            haptics.light()
                            permission?.toggle()
                        }
                        ReelMenu.Action.EXPORT -> Unit
                    }
                }
            }
        }
    }
}

/** Une entrée du menu, son icône et son libellé ; l'export y pose ses trois sorties à part ([StoryVideoExportMenuEntries]). */
@Composable
private fun ReelMenuEntry(action: ReelMenu.Action, checked: Boolean? = null, onClick: () -> Unit) {
    val label = stringResource(
        when (action) {
            ReelMenu.Action.OPEN -> R.string.reels_menu_open
            ReelMenu.Action.COPY_TEXT -> R.string.reels_menu_copy_text
            ReelMenu.Action.SHARE -> R.string.reels_action_send
            ReelMenu.Action.EXPORT -> R.string.reels_menu_share
            ReelMenu.Action.KEEP_IN_KERNEL -> me.meeshy.ui.R.string.viewer_keep_in_kernel
            ReelMenu.Action.PIN -> R.string.reels_menu_pin
            ReelMenu.Action.EDIT -> R.string.reels_menu_edit
            ReelMenu.Action.DISABLE_COMMENTS -> FeedR.string.feed_action_disable_comments
            ReelMenu.Action.ENABLE_COMMENTS -> FeedR.string.feed_action_enable_comments
            ReelMenu.Action.ALLOW_KEEPING -> me.meeshy.ui.R.string.publication_keeping_allow
            ReelMenu.Action.DELETE -> R.string.reels_menu_delete
            ReelMenu.Action.REPORT -> R.string.reels_menu_report
            ReelMenu.Action.VIEWS -> FeedR.string.post_detail_viewers
            ReelMenu.Action.CHANGE_VISIBILITY -> FeedR.string.publication_visibility_entry
        },
    )
    val destructive = action == ReelMenu.Action.DELETE
    DropdownMenuItem(
        leadingIcon = {
            Icon(
                imageVector = when (action) {
                    ReelMenu.Action.OPEN -> MeeshyIcons.OpenExternal
                    ReelMenu.Action.COPY_TEXT -> MeeshyIcons.Copy
                    ReelMenu.Action.SHARE -> MeeshyIcons.Send
                    ReelMenu.Action.EXPORT -> MeeshyIcons.Share
                    ReelMenu.Action.KEEP_IN_KERNEL -> MeeshyIcons.Lock
                    ReelMenu.Action.PIN -> MeeshyIcons.Pin
                    ReelMenu.Action.EDIT -> MeeshyIcons.Edit
                    ReelMenu.Action.DISABLE_COMMENTS -> MeeshyIcons.Lock
                    ReelMenu.Action.ENABLE_COMMENTS -> MeeshyIcons.ChatBubbleOutline
                    ReelMenu.Action.ALLOW_KEEPING -> MeeshyIcons.Lock
                    ReelMenu.Action.DELETE -> MeeshyIcons.Delete
                    ReelMenu.Action.REPORT -> MeeshyIcons.Warning
                    ReelMenu.Action.VIEWS -> MeeshyIcons.Eye
                    ReelMenu.Action.CHANGE_VISIBILITY -> MeeshyIcons.Lock
                },
                contentDescription = null,
                tint = if (destructive) MeeshyPalette.Error else androidx.compose.material3.LocalContentColor.current,
            )
        },
        text = { Text(text = label, color = if (destructive) MeeshyPalette.Error else androidx.compose.ui.graphics.Color.Unspecified) },
        trailingIcon = if (checked == true) ({ Icon(MeeshyIcons.Check, contentDescription = null) }) else null,
        modifier = Modifier.semantics { checked?.let { selected = it } },
        onClick = onClick,
    )
}
