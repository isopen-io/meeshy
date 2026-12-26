package me.meeshy.ui.component.bubble

import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.motion.MeeshyAnimatedVisibility
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.theme.MeeshyMotion

/**
 * La colonne posée AU-DESSUS de la bulle, sur le fond de conversation, alignée du côté de la bulle : épingle,
 * « Généré par IA », puis « Transféré ». Un message supprimé n'en porte aucun. Emplacement unique du chrome de protection et de la carte
 * de story à venir.
 */
@Composable
internal fun BubbleTopChrome(content: BubbleContent, modifier: Modifier = Modifier) {
    val badges = BubbleTopBadges.of(content)
    Column(
        horizontalAlignment = if (content.isOutgoing) Alignment.End else Alignment.Start,
        modifier = modifier,
    ) {
        AnimatedPinBadge(pinned = badges.pinned)
        if (badges.agentGenerated) AgentGeneratedLabel()
        if (badges.forwarded) BubbleForwardBadge(content.forwardAttribution)
    }
}

/** L'épingle posée ou retirée depuis le menu arrive et repart au rebond Meeshy, la bulle glissant sur le ressort. */
@Composable
internal fun AnimatedPinBadge(pinned: Boolean, modifier: Modifier = Modifier) {
    val reduce = LocalReduceMotion.current
    MeeshyAnimatedVisibility(
        value = Unit.takeIf { pinned },
        enter = meeshyPopIn(reduce) + expandVertically(MeeshyMotion.springDefault()),
        exit = meeshyPopOut(reduce) + shrinkVertically(MeeshyMotion.springDefault()),
        modifier = modifier,
        label = "pin-badge",
    ) { BubblePinBadge() }
}

/** Quels badges la colonne montre, dans cet ordre : épingle, intelligence artificielle, transfert ; aucun sur un message supprimé. */
internal data class BubbleTopBadges(val pinned: Boolean, val forwarded: Boolean, val agentGenerated: Boolean = false) {
    companion object {
        fun of(content: BubbleContent): BubbleTopBadges = BubbleTopBadges(
            pinned = content.pinnedAtIso != null && !content.isDeleted,
            forwarded = content.isForwarded && !content.isDeleted,
            agentGenerated = content.isAgentGenerated,
        )
    }
}
