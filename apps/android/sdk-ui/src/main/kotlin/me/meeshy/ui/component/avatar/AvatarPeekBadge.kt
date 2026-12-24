package me.meeshy.ui.component.avatar

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.theme.MeeshyTheme

/** Repère de test du 👀 d'une conversation épiée. */
public const val AvatarPeekBadgeTestTag: String = "avatar-peek-badge"

private const val PEEK_GLYPH = "👀"

/**
 * 👀 « QUELQU'UN ÉPIE CETTE CONVERSATION » (#26259) : posé EN HAUT CÔTÉ FIN de l'avatar de la conversation tant que ça
 * dure, et seulement alors. Diamètre, emoji, liseré et ancre viennent de la loi des ornements ; Compose le mire en RTL.
 * Il rebondit en paraissant, se rétracte en partant ; sous « Réduire les animations », un fondu court. Une ligne montée
 * sur une conversation déjà épiée le montre sans rebond ; une ligne que personne n'épie ne compose rien.
 *
 * [spoken] = ce que TalkBack en dit quand l'hôte ne l'écrit pas dans son propre libellé ; `null` = décoratif.
 */
@Composable
public fun AvatarBadgeScope.AvatarPeekBadge(peeked: Boolean, spoken: String? = null) {
    val frame = layout.peek ?: return
    val shown = remember { MutableTransitionState(peeked) }
    shown.targetState = peeked
    if (!shown.targetState && !shown.currentState) return
    val reduce = LocalReduceMotion.current
    AnimatedVisibility(
        visibleState = shown,
        modifier = Modifier.avatarBadge(frame),
        enter = meeshyPopIn(reduce),
        exit = meeshyPopOut(reduce),
        label = "avatar-peek",
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .fillMaxSize()
                .clearAndSetSemantics {
                    testTag = AvatarPeekBadgeTestTag
                    if (spoken != null) contentDescription = spoken
                }
                .background(MeeshyTheme.tokens.backgroundPrimary, CircleShape)
                .padding(layout.rim.dp)
                .background(MeeshyTheme.tokens.backgroundSecondary, CircleShape),
        ) {
            Text(text = PEEK_GLYPH, fontSize = with(LocalDensity.current) { layout.peekGlyph.dp.toSp() })
        }
    }
}

/**
 * Le même 👀 pour une ligne dont la conversation a un pictogramme à la place d'un avatar (un canal de communauté) :
 * à poser par-dessus, sur la même empreinte [footprint].
 */
@Composable
public fun ConversationPeekOverlay(peeked: Boolean, footprint: Dp, modifier: Modifier = Modifier, spoken: String? = null) {
    AvatarBadgeLayer(footprint = footprint, modifier = modifier) { AvatarPeekBadge(peeked, spoken) }
}

/** 👀 prêt à poser dans le créneau `badges` d'un `MeeshyAvatar` : l'hôte n'écrit ni taille ni position. */
@Composable
public fun conversationPeekSlot(peeked: Boolean, spoken: String? = null): @Composable AvatarBadgeScope.() -> Unit =
    { AvatarPeekBadge(peeked, spoken) }
