package me.meeshy.ui.component.audio

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.unit.coerceAtLeast
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.fullscreen.AudioFullscreenOffer
import me.meeshy.sdk.model.fullscreen.FullscreenChromeState
import me.meeshy.sdk.model.fullscreen.FullscreenOverlay
import me.meeshy.sdk.model.piece.MediaPieceAction
import me.meeshy.sdk.model.piece.MediaPieceActionLaw
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.EmojiFullPicker
import me.meeshy.ui.component.ReactionStripChrome
import me.meeshy.ui.component.chrome.MeeshyGlassSurface
import me.meeshy.ui.component.fullscreen.MediaPieceRail
import me.meeshy.ui.component.fullscreen.MediaPieceRailState
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.component.fullscreen.FullscreenReactionStrip
import me.meeshy.ui.component.kernel.LocalKernelKeep
import me.meeshy.ui.component.kernel.kernelKeepOffered
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.theme.DarkMeeshyTokens
import me.meeshy.ui.theme.LocalMeeshyTokens
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import androidx.compose.runtime.CompositionLocalProvider
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionToken

/**
 * **Le rail d'actions du plein écran audio** (iOS `AudioFullscreenPage.actionRail`) : la liste et l'ordre de toute pièce
 * ([MediaPieceActionLaw.actions], #25206) — Réagir, Répondre, Transférer, Imager, Kernel, Post it — et SEULEMENT ce que
 * l'[offer] permet. « Kernel » (#24445) n'est là que si [onKeepInKernel] l'est, et fait exister le rail à lui seul. « Enregistrer »
 * reste au bouton de la barre haute.
 */
@Composable
public fun AudioFullscreenActionRail(
    offer: AudioFullscreenOffer,
    isReactionOpen: Boolean,
    isReplyOpen: Boolean,
    onReact: () -> Unit,
    onReply: () -> Unit,
    onForward: () -> Unit,
    onCompose: () -> Unit,
    modifier: Modifier = Modifier,
    onImager: () -> Unit = {},
    onKeepInKernel: (() -> Unit)? = null,
) {
    MediaPieceRail(
        actions = MediaPieceActionLaw.actions(offer.pieceOffers(keepInKernel = onKeepInKernel != null)),
        onAction = { action ->
            when (action) {
                MediaPieceAction.REACT -> onReact()
                MediaPieceAction.REPLY -> onReply()
                MediaPieceAction.FORWARD -> onForward()
                MediaPieceAction.IMAGER -> onImager()
                MediaPieceAction.KEEP_IN_KERNEL -> onKeepInKernel?.invoke()
                MediaPieceAction.POST_IT -> onCompose()
                MediaPieceAction.SAVE, MediaPieceAction.SHARE -> Unit
            }
        },
        modifier = modifier,
        state = MediaPieceRailState(
            isReactionOpen = isReactionOpen,
            isReplyOpen = isReplyOpen,
            replyHint = R.string.media_reply_hint_inPlace,
            kernelHint = R.string.viewer_keep_in_kernel_audio_hint,
        ),
    )
}

/** Le rail posé en bas de la page, côté fin ; il se lève d'une bande de réactions quand celle-ci est ouverte. */
@Composable
internal fun AudioFullscreenActionRailSlot(
    actions: AudioFullscreenActionPort,
    source: AudioFullscreenSource,
    chrome: FullscreenChromeState,
    onChrome: (FullscreenChromeState) -> Unit,
    onClose: () -> Unit,
) {
    val reactionsOpen = chrome.isOpen(FullscreenOverlay.Reactions)
    val replyOpen = chrome.isOpen(FullscreenOverlay.Reply)
    val lift by animateDpAsState(
        targetValue = if (reactionsOpen) REACTION_STRIP_LIFT else 0.dp,
        animationSpec = MeeshyMotion.spec(MeeshyMotionToken.Rise, reduce = LocalReduceMotion.current),
        label = "audioFullscreenRailLift",
    )
    val reduce = LocalReduceMotion.current
    val kernelKeep = LocalKernelKeep.current
    val kernelOffered = kernelKeepOffered()
    val keepRequest = if (kernelOffered) actions.kernelKeepRequest(source) else null
    AnimatedVisibility(visible = !replyOpen, enter = meeshyPopIn(reduce), exit = meeshyPopOut(reduce)) {
        AudioFullscreenActionRail(
            offer = actions.offer(source),
            isReactionOpen = reactionsOpen,
            isReplyOpen = replyOpen,
            onReact = { onChrome(chrome.toggling(FullscreenOverlay.Reactions)) },
            onReply = { onChrome(chrome.opening(FullscreenOverlay.Reply)) },
            onForward = { actions.forward(source) },
            onCompose = {
                actions.compose(source)
                onClose()
            },
            modifier = Modifier.padding(bottom = lift.coerceAtLeast(0.dp)),
            onImager = {
                actions.imager(source)
                onClose()
            },
            // La feuille du Kernel se présente sous le plein écran : celui-ci se referme pour la laisser voir.
            onKeepInKernel = keepRequest?.let { request ->
                {
                    kernelKeep.keep(listOf(request))
                    onClose()
                }
            },
        )
    }
}

/**
 * Ce que les actions montent AU-DESSUS de la page : la bande de réactions sur un verre (un vocal n'a pas d'image pour lui
 * servir de fond), la barre de réponse ancrée au bas, au-dessus du clavier, et la feuille du sélecteur complet.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BoxScope.AudioFullscreenActionOverlays(
    actions: AudioFullscreenActionPort,
    source: AudioFullscreenSource,
    chrome: FullscreenChromeState,
    accent: Color,
    onChrome: (FullscreenChromeState) -> Unit,
) {
    val haptics = rememberMeeshyHaptics()
    var pickerOpen by remember { mutableStateOf(false) }
    val offer = actions.offer(source)
    AnimatedVisibility(
        visible = chrome.isOpen(FullscreenOverlay.Reactions) && offer.react,
        enter = meeshyPopIn(LocalReduceMotion.current, initialScale = REACTION_STRIP_ENTER_SCALE),
        exit = meeshyPopOut(LocalReduceMotion.current, targetScale = REACTION_STRIP_ENTER_SCALE),
        modifier = Modifier
            .align(Alignment.BottomCenter)
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.lg),
    ) {
        CompositionLocalProvider(LocalMeeshyTokens provides DarkMeeshyTokens) {
            MeeshyGlassSurface(shape = RoundedCornerShape(MeeshyRadius.pill)) {
                FullscreenReactionStrip(
                    onReact = { emoji ->
                        actions.react(source, emoji)
                        haptics.success()
                        onChrome(chrome.closingOverlay())
                    },
                    modifier = Modifier.background(MeeshyPalette.Ink.copy(alpha = GLASS_TINT_ALPHA)),
                    quickEmojis = actions.quickReactions(),
                    ownReactions = actions.ownReactions(source),
                    accentColor = accent,
                    onExpandFullPicker = {
                        onChrome(chrome.closingOverlay())
                        pickerOpen = true
                    },
                    chrome = ReactionStripChrome.None,
                )
            }
        }
    }
    AnimatedVisibility(
        visible = chrome.isOpen(FullscreenOverlay.Reply) && offer.reply,
        enter = meeshyPopIn(LocalReduceMotion.current, transformOrigin = REPLY_BAR_ORIGIN),
        exit = meeshyPopOut(LocalReduceMotion.current, transformOrigin = REPLY_BAR_ORIGIN),
        modifier = Modifier
            .align(Alignment.BottomCenter)
            .fillMaxWidth()
            .navigationBarsPadding()
            .imePadding(),
    ) {
        actions.ReplyBar(source = source, accent = accent, onClose = { onChrome(chrome.closingOverlay()) })
    }
    if (pickerOpen) {
        MeeshyModalSheet(
            onDismissRequest = { pickerOpen = false },
            sheetState = rememberModalBottomSheetState(),
            containerColor = MeeshyTheme.tokens.backgroundPrimary,
        ) {
            EmojiFullPicker(
                onSelect = { emoji ->
                    actions.react(source, emoji)
                    haptics.success()
                    dismiss()
                },
                accentColor = accent,
                quickReactions = actions.quickReactions(),
                modifier = Modifier.navigationBarsPadding(),
            )
        }
    }
}

/** La hauteur dont le rail se lève quand la bande de réactions occupe le bas : la bande, plus sa gouttière. */
private val REACTION_STRIP_LIFT = 72.dp

private const val REACTION_STRIP_ENTER_SCALE = 0.85f

private const val GLASS_TINT_ALPHA = 0.35f
private val REPLY_BAR_ORIGIN = TransformOrigin(0.5f, 1f)
