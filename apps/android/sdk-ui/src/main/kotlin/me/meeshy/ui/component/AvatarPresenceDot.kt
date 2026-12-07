package me.meeshy.ui.component

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.testTag
import me.meeshy.sdk.model.PresenceLabel
import me.meeshy.sdk.model.PresenceLabels
import me.meeshy.sdk.model.PresenceState
import me.meeshy.sdk.model.avatar.AvatarBadgeLayout
import me.meeshy.sdk.model.avatar.AvatarPresenceDot
import me.meeshy.sdk.model.avatar.AvatarPresenceTransition
import me.meeshy.sdk.model.avatar.ConversationHere
import me.meeshy.sdk.model.avatar.PresenceHereWave
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.motion.pulse
import me.meeshy.ui.theme.MeeshyTheme

/** Etiquette de test du point : absent de l'arbre quand rien ne se rend. */
public const val AvatarPresenceDotTestTag: String = "avatar-presence-dot"

/**
 * Le point de presence LIBELLE, hors d'un avatar (miroir du point de `MeeshyAvatar` iOS) : « ici » ([isHere]) prime sur
 * la presence et se rend meme sans presence servie ; hors ligne ou presence absente = AUCUN noeud. Son diametre et son
 * lisere sont ceux que la loi des ornements donne a une EMPREINTE de [avatarSize] dp ; l'appelant le pose. Sur un
 * avatar, le point est monte par [MeeshyAvatar] dans sa couche de badges. Parametres primitifs : le point ne se
 * recompose pas quand sa ligne parente se recompose.
 */
@Composable
public fun AvatarPresenceDot(
    presence: PresenceState?,
    avatarSize: Float,
    modifier: Modifier = Modifier,
    isHere: Boolean = false,
    here: ConversationHere = ConversationHere.ABSENT,
) {
    val dot = AvatarPresenceDot.resolve(presence, isHere)
    if (dot == null) return
    val reduceMotion = LocalReduceMotion.current
    val layout = remember(avatarSize) { AvatarBadgeLayout(avatarSize) }
    var transition by remember { mutableStateOf(AvatarPresenceTransition.initial(dot)) }
    LaunchedEffect(dot.transitionKey) { transition = transition.observe(dot) }
    val label = stringResource(presenceLabelRes(dot))
    Box(modifier = modifier.semantics { contentDescription = label }) {
        AvatarPresenceDotGlyph(
            dot = dot,
            layout = layout,
            pulses = dot.pulses,
            wave = PresenceHereWave.forHere(here),
            arrives = transition.showsArrivalRipple(dot, reduceMotion),
            reduceMotion = reduceMotion,
        )
    }
}

private fun presenceLabelRes(dot: AvatarPresenceDot): Int = when (dot) {
    AvatarPresenceDot.Here -> R.string.presence_here
    is AvatarPresenceDot.Presence -> when (PresenceLabels.label(dot.state)) {
        PresenceLabel.ONLINE -> R.string.presence_online
        PresenceLabel.AWAY -> R.string.presence_away
        PresenceLabel.IDLE -> R.string.presence_idle
        PresenceLabel.OFFLINE -> R.string.presence_offline
        PresenceLabel.HERE -> R.string.presence_here
    }
}

/**
 * Le disque, ses ondes et son liseré — la brique que [MeeshyAvatar] monte dans sa couche de badges. Le disque coloré
 * fait le diamètre de la loi ; le liseré l'ENTOURE, à la couleur du fond, sans l'entamer. Sous Reduire les animations :
 * ni pulsation ni onde, point statique. Le placement est à l'appelant ([modifier]) : ce composant ne décale rien.
 */
@Composable
internal fun AvatarPresenceDotGlyph(
    dot: AvatarPresenceDot,
    layout: AvatarBadgeLayout,
    pulses: Boolean,
    wave: PresenceHereWave?,
    arrives: Boolean,
    reduceMotion: Boolean,
    modifier: Modifier = Modifier,
) {
    val isHere = dot == AvatarPresenceDot.Here
    val diameter = layout.presenceDiameter(isHere).dp
    val side = layout.presence(isHere).width.dp
    val color = meeshyDotToneColor(dot.tone)
    val liveWave = wave.takeIf { isHere && !reduceMotion }
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier.testTag(AvatarPresenceDotTestTag),
    ) {
        if (liveWave != null) PresenceHereWaveView(color, diameter, liveWave)
        if (arrives && !reduceMotion) PresenceArrivalRipple(color, diameter)
        Box(
            Modifier
                .then(if (dot is AvatarPresenceDot.Presence) Modifier.testTag(presenceDotTag(dot.state)) else Modifier)
                .size(side)
                .then(if (pulses && !reduceMotion) Modifier.pulse(ONLINE_PULSE_INTENSITY) else Modifier)
                .background(MeeshyTheme.tokens.backgroundPrimary, CircleShape)
                .padding(layout.rim.dp)
                .background(color, CircleShape),
        )
    }
}

/** L'amplitude de la respiration du point « en ligne ». */
private const val ONLINE_PULSE_INTENSITY = 0.12f
