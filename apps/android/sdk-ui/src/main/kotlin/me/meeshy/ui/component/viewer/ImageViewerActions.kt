package me.meeshy.ui.component.viewer

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import me.meeshy.core.kernel.keep.KernelKeepRequest
import me.meeshy.sdk.model.fullscreen.AudioFullscreenOffer
import me.meeshy.sdk.model.fullscreen.FullscreenChromeSymbol
import me.meeshy.sdk.model.fullscreen.MediaGalleryAction
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.ReactionStripChrome
import me.meeshy.ui.component.chrome.MeeshyGlassSurface
import me.meeshy.ui.component.fullscreen.FullscreenActionButton
import me.meeshy.ui.component.fullscreen.FullscreenActionRail
import me.meeshy.ui.component.fullscreen.FullscreenActionStyle
import me.meeshy.ui.component.fullscreen.FullscreenChromeTone
import me.meeshy.ui.component.fullscreen.FullscreenForwardAction
import me.meeshy.ui.component.fullscreen.FullscreenImagerAction
import me.meeshy.ui.component.fullscreen.FullscreenReactAction
import me.meeshy.ui.component.fullscreen.FullscreenReactionStrip
import me.meeshy.ui.component.fullscreen.FullscreenReplyAction
import me.meeshy.ui.component.fullscreen.icon
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.theme.DarkMeeshyTokens
import me.meeshy.ui.theme.LocalMeeshyTokens
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing

/**
 * **Ce que l'hôte d'un plein écran image sait faire d'une page** (iOS `onReactToMedia`, `onReplyToMedia`,
 * `onForwardMedia`, `onImagerMedia` de `ConversationMediaGalleryView`, #21926). La page est l'index de la visionneuse ;
 * l'hôte sait quel message et quelle pièce elle montre. [offer] juge, une fois, ce que la page permet (pièce protégée,
 * conversation chiffrée, porteur inconnu ⇒ rien) ; les gestes le rejugent avant d'agir.
 *
 * Répondre, Transférer et Imager ouvrent une feuille de la conversation : la visionneuse se referme pour la laisser voir.
 * Réagir se fait sur place, par la rangée d'émojis.
 */
public interface ImageViewerActions {
    public fun offer(page: Int): AudioFullscreenOffer
    public fun quickReactions(): List<String>
    public fun ownReactions(page: Int): Set<String>
    public fun react(page: Int, emoji: String)
    public fun reply(page: Int)
    public fun forward(page: Int)
    public fun imager(page: Int)

    /**
     * « Ajouter au Kernel » de la page (#24445, iOS `KernelKeepMenuEntry` du menu ⋯) : l'adresse EN CLAIR de sa pièce,
     * jugée par l'hôte ; `null` — le verbe n'existe pas. La visionneuse ajoute que le Kernel est là et que la page se garde.
     */
    public fun kernelKeepRequest(page: Int): KernelKeepRequest? = null
}

/**
 * La colonne de droite (iOS `cadreActionColumn`) : des disques de verre adaptatifs, dans l'ordre de
 * [me.meeshy.sdk.model.fullscreen.MediaGalleryActions.rail]. Une colonne vide ne pose rien.
 */
@Composable
internal fun ImageViewerActionRail(
    actions: List<MediaGalleryAction>,
    reactionsOpen: Boolean,
    isBusy: Boolean,
    onAction: (MediaGalleryAction) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (actions.isEmpty()) return
    val style = FullscreenActionStyle.Disc(FullscreenChromeTone.Adaptive)
    FullscreenActionRail(modifier = modifier) {
        actions.forEach { action ->
            when (action) {
                MediaGalleryAction.REACT -> FullscreenReactAction(
                    isOpen = reactionsOpen,
                    onClick = { onAction(action) },
                    label = stringResource(R.string.media_react_title),
                    hint = stringResource(R.string.media_react_hint),
                    style = style,
                )

                MediaGalleryAction.REPLY -> FullscreenReplyAction(
                    onClick = { onAction(action) },
                    label = stringResource(R.string.media_reply_title),
                    hint = stringResource(R.string.media_reply_a11y_thread),
                    style = style,
                )

                MediaGalleryAction.SAVE -> FullscreenActionButton(
                    icon = FullscreenChromeSymbol.Save.icon,
                    label = stringResource(if (isBusy) R.string.viewer_saving else R.string.viewer_save),
                    onClick = { if (!isBusy) onAction(action) },
                    style = style,
                )

                MediaGalleryAction.FORWARD -> FullscreenForwardAction(
                    onClick = { onAction(action) },
                    label = stringResource(R.string.a11y_message_actions_forward),
                    hint = stringResource(R.string.media_forward_rail_hint),
                    style = style,
                )

                MediaGalleryAction.IMAGER -> FullscreenImagerAction(
                    onClick = { onAction(action) },
                    label = stringResource(R.string.media_imager_title),
                    style = style,
                )

                MediaGalleryAction.SHARE, MediaGalleryAction.KEEP_IN_KERNEL -> Unit
            }
        }
    }
}

/** La rangée d'émojis, sur un verre sombre, en bas de la visionneuse ; le choix réagit à la page puis la referme. */
@Composable
internal fun BoxScope.ImageViewerReactionStrip(
    visible: Boolean,
    quickEmojis: List<String>,
    ownReactions: Set<String>,
    onReact: (String) -> Unit,
) {
    val reduce = LocalReduceMotion.current
    AnimatedVisibility(
        visible = visible,
        enter = meeshyPopIn(reduce, initialScale = REACTION_STRIP_ENTER_SCALE),
        exit = meeshyPopOut(reduce, targetScale = REACTION_STRIP_ENTER_SCALE),
        modifier = Modifier
            .align(Alignment.BottomCenter)
            .navigationBarsPadding()
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.lg),
    ) {
        CompositionLocalProvider(LocalMeeshyTokens provides DarkMeeshyTokens) {
            MeeshyGlassSurface(shape = RoundedCornerShape(MeeshyRadius.pill)) {
                FullscreenReactionStrip(
                    onReact = onReact,
                    modifier = Modifier.background(MeeshyPalette.Ink.copy(alpha = GLASS_TINT_ALPHA)),
                    quickEmojis = quickEmojis,
                    ownReactions = ownReactions,
                    accentColor = MeeshyPalette.Indigo400,
                    chrome = ReactionStripChrome.None,
                )
            }
        }
    }
}

private const val REACTION_STRIP_ENTER_SCALE = 0.85f
private const val GLASS_TINT_ALPHA = 0.35f
