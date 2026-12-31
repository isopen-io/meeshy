package me.meeshy.ui.component.avatar

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.appearance.rememberAvatarRing
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyTheme

/** Repère de test du 👀 d'une conversation épiée. */
public const val AvatarPeekBadgeTestTag: String = "avatar-peek-badge"

/** Repère de test de la zone de toucher de 👀, présente seulement là où il s'ouvre. */
public const val AvatarPeekBadgeTouchTestTag: String = "avatar-peek-badge-touch"

private const val PEEK_GLYPH = "👀"

/**
 * 👀 « QUELQU'UN ÉPIE CETTE CONVERSATION » (#26259) : posé EN HAUT CÔTÉ FIN de l'avatar de la conversation tant que ça
 * dure, et seulement alors. Diamètre, emoji, liseré et ancre viennent de la loi des ornements ; Compose le mire en RTL.
 * Il rebondit en paraissant, se rétracte en partant ; sous « Réduire les animations », un fondu court. Une ligne montée
 * sur une conversation déjà épiée le montre sans rebond ; une ligne que personne n'épie ne compose rien.
 *
 * [spoken] = ce que TalkBack en dit quand l'hôte ne l'écrit pas dans son propre libellé ; `null` = décoratif.
 * [onTap] = ce que le TOUCHER du regard ouvre (#26295), là où l'hôte le veut : 👀 devient un bouton nommé [spoken], sur
 * 48 dp centrés sur lui. `null` (partage, transfert, communautés…) = un simple signe, sans zone ni geste.
 */
@Composable
public fun AvatarBadgeScope.AvatarPeekBadge(peeked: Boolean, spoken: String? = null, onTap: (() -> Unit)? = null) {
    val frame = layout.peek ?: return
    if (peeked && onTap != null) AvatarPeekTouchZone(spoken, onTap)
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
                    if (spoken != null && onTap == null) contentDescription = spoken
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
 * La zone de 👀 ne prend QUE son toucher : le doigt posé n'est pas consommé, donc un appui long ou un balayage reste à
 * l'avatar et à la ligne ; et un toucher plus proche du centre du visage que de 👀 reste à l'avatar
 * ([me.meeshy.sdk.model.avatar.AvatarBadgeLayout.peekOwnsTouch]).
 */
@Composable
private fun AvatarBadgeScope.AvatarPeekTouchZone(spoken: String?, onTap: () -> Unit) {
    val zone = layout.peekTouchZone(MeeshyControlSize.minTouchTarget.value) ?: return
    val haptic = LocalHapticFeedback.current
    val tapped by rememberUpdatedState(onTap)
    val law = layout
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    Box(
        modifier = Modifier
            .avatarTouchZone(zone)
            .testTag(AvatarPeekBadgeTouchTestTag)
            .semantics(mergeDescendants = true) {
                if (spoken != null) contentDescription = spoken
                role = Role.Button
                onClick { tapped(); true }
            }
            .pointerInput(law, rtl) {
                awaitEachGesture {
                    val down = awaitFirstDown()
                    val fromStart = if (rtl) size.width - down.position.x else down.position.x
                    if (!law.peekOwnsTouch(zone.x + fromStart.toDp().value, zone.y + down.position.y.toDp().value)) return@awaitEachGesture
                    val up = withTimeoutOrNull(viewConfiguration.longPressTimeoutMillis) { waitForUpOrCancellation() } ?: return@awaitEachGesture
                    up.consume()
                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                    tapped()
                }
            },
    )
}

/**
 * Le même 👀 pour une ligne dont la conversation a un pictogramme à la place d'un avatar (un canal de communauté) :
 * à poser par-dessus, sur la même empreinte [footprint]. [decorRing] = le contour de l'avatar qu'il recouvre, quand cet
 * avatar tait ses descendants à TalkBack et que 👀 se pose donc à côté de lui : il s'en écarte comme les autres badges.
 */
@Composable
public fun ConversationPeekOverlay(
    peeked: Boolean,
    footprint: Dp,
    modifier: Modifier = Modifier,
    spoken: String? = null,
    decorRing: ServedProfileDecorItem? = null,
    onTap: (() -> Unit)? = null,
) {
    val outerRadius = avatarPaintedRadius(rememberAvatarRing(decorRing), footprint)
    AvatarBadgeLayer(footprint = footprint, modifier = modifier, outerRadius = outerRadius) { AvatarPeekBadge(peeked, spoken, onTap) }
}

/** 👀 prêt à poser dans le créneau `badges` d'un `MeeshyAvatar` : l'hôte n'écrit ni taille ni position. */
@Composable
public fun conversationPeekSlot(peeked: Boolean, spoken: String? = null): @Composable AvatarBadgeScope.() -> Unit =
    { AvatarPeekBadge(peeked, spoken) }
