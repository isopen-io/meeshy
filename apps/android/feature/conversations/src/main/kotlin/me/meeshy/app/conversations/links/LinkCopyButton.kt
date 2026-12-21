package me.meeshy.app.conversations.links

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.delay
import me.meeshy.feature.conversations.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyGlassButton
import me.meeshy.ui.component.kit.MeeshyGlassButtonKind
import me.meeshy.ui.component.kit.MeeshyGlassButtonSize
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyTheme

/** Combien de temps le retour « Copié » reste à côté du bouton touché. */
internal const val LINK_COPIED_FEEDBACK_MILLIS = 2_000L

/** Vrai pendant [LINK_COPIED_FEEDBACK_MILLIS] après chaque copie : le retour vit À CÔTÉ du bouton, pas dans un toast. */
@Composable
internal fun rememberLinkCopied(): MutableState<Boolean> {
    val copied = remember { mutableStateOf(false) }
    LaunchedEffect(copied.value) {
        if (copied.value) {
            delay(LINK_COPIED_FEEDBACK_MILLIS)
            copied.value = false
        }
    }
    return copied
}

/** Le glyphe d'une copie : la copie, puis la coche du succès qui rebondit en place le temps du retour. */
@Composable
internal fun LinkCopyGlyph(copied: Boolean, tint: Color, modifier: Modifier = Modifier) {
    val reduce = LocalReduceMotion.current
    val success = MeeshyTheme.tokens.success
    AnimatedContent(
        targetState = copied,
        modifier = modifier,
        transitionSpec = {
            meeshyContentTransform(
                reduce,
                (scaleIn(MeeshyMotion.springBouncy(), initialScale = 0.6f) + fadeIn(MeeshyMotion.springBouncy())) togetherWith
                    fadeOut(MeeshyMotion.springFast()),
            )
        },
        label = "link-copy-glyph",
    ) { isCopied ->
        Icon(
            imageVector = if (isCopied) MeeshyIcons.Check else MeeshyIcons.Copy,
            contentDescription = null,
            tint = if (isCopied) success else tint,
        )
    }
}

/** Copier une adresse depuis une rangée : bouton de verre du kit, coche en place et « Copié » annoncé, sans toast. */
@Composable
internal fun LinkCopyButton(
    label: String,
    onCopy: () -> Unit,
    tint: Color,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    var copied by rememberLinkCopied()
    val copiedWord = stringResource(R.string.shareLink_a11y_copied)
    MeeshyGlassButton(
        label = label,
        onClick = {
            onCopy()
            copied = true
        },
        modifier = modifier.semantics { liveRegion = LiveRegionMode.Polite },
        value = if (copied) copiedWord else null,
        kind = MeeshyGlassButtonKind.Soft,
        size = MeeshyGlassButtonSize.S36,
        tint = tint,
        enabled = enabled,
    ) { glyphSize ->
        LinkCopyGlyph(copied = copied, tint = tint, modifier = Modifier.size(glyphSize))
    }
}
