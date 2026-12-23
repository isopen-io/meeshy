package me.meeshy.ui.component.chrome

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import me.meeshy.sdk.model.friend.FriendRequestsBadge
import me.meeshy.sdk.model.game.FriendsAttention
import me.meeshy.sdk.model.relation.CircleAttention
import me.meeshy.sdk.model.relation.CircleSignal
import me.meeshy.sdk.model.relation.CircleSignalCause
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.circles.levelIcon
import me.meeshy.ui.component.circles.levelTitle
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionToken
import me.meeshy.ui.theme.MeeshyTheme

/** Repère de test de la pastille de coin du bouton Amis, pour le cercle [level] qu'elle montre. */
public fun friendsCircleMarkTag(level: RelationLevel): String = "friends-circle-mark-${level.wire}"

/**
 * **Ce que le bouton Amis porte** (#21604, #22737) autour de son [content] : en haut, le chiffre de ce qui attend une
 * réponse (demandes reçues, invitation en duo, nouveaux amis suggérés) ; dans le coin du bas, l'icône du cercle qui m'attend, qui change toutes
 * les trois secondes quand plusieurs cercles attendent, et rien quand aucun n'attend. Aucune flamme : la flamme est
 * l'icône du Proche. Feuille pure : les lois sont [FriendsAttention] et [CircleAttention], la phrase dite appartient au
 * bouton hôte ([friendsCircleReasons]).
 */
@Composable
public fun FriendsAttentionAnchor(attention: FriendsAttention, content: @Composable () -> Unit) {
    val badge = FriendRequestsBadge.text(attention.count)
    BadgedBox(badge = { if (badge != null) Badge { Text(badge) } }) {
        Box {
            content()
            FriendsCircleMark(attention.circles, Modifier.align(Alignment.BottomEnd))
        }
    }
}

@Composable
private fun FriendsCircleMark(signals: List<CircleSignal>, modifier: Modifier = Modifier) {
    val reduceMotion = LocalReduceMotion.current
    var step by remember { mutableIntStateOf(0) }
    val alpha = remember { Animatable(1f) }
    LaunchedEffect(signals, reduceMotion) {
        step = 0
        alpha.snapTo(1f)
        if (!CircleAttention.rotates(signals)) return@LaunchedEffect
        while (true) {
            delay(CircleAttention.ROTATION_MILLIS)
            if (!reduceMotion) alpha.animateTo(0f, MeeshyMotion.spec(MeeshyMotionToken.Morph))
            step += 1
            if (!reduceMotion) alpha.animateTo(1f, MeeshyMotion.spec(MeeshyMotionToken.Morph))
        }
    }
    val shown = CircleAttention.shown(signals, step) ?: return
    val tag = friendsCircleMarkTag(shown.level)
    Box(
        modifier
            .size(16.dp)
            .background(MeeshyTheme.tokens.backgroundPrimary, CircleShape)
            .clearAndSetSemantics { testTag = tag },
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = levelIcon(shown.level, null),
            fontSize = 10.sp,
            maxLines = 1,
            modifier = Modifier.graphicsLayer { this.alpha = alpha.value.coerceIn(0f, 1f) },
        )
    }
}

/**
 * Les raisons que la pastille de coin montre, à dire à la suite du nom du bouton : une par cercle, dans l'ordre de
 * [FriendsAttention.circles]. Chaque libellé commence par sa virgule, comme l'invitation en duo.
 */
@Composable
public fun friendsCircleReasons(circles: List<CircleSignal>): List<String> = circles.map { signal ->
    when (signal.cause) {
        CircleSignalCause.PROMOTION -> stringResource(R.string.friends_attention_acquaintance)
        CircleSignalCause.ELIGIBLE -> stringResource(R.string.friends_attention_level_eligible, levelTitle(signal.level, null))
        CircleSignalCause.REQUEST ->
            if (signal.level == RelationLevel.FRIEND) {
                stringResource(R.string.friends_attention_friend_request)
            } else {
                stringResource(R.string.friends_attention_level_request, levelTitle(signal.level, null))
            }
    }
}

/** Tout ce que le bouton Amis dit après ses demandes et l'invitation en duo : les nouveaux amis suggérés (#26118), puis les cercles. */
@Composable
public fun friendsAttentionReasons(attention: FriendsAttention): List<String> {
    val suggested = if (attention.newSuggestions <= 0) {
        emptyList()
    } else {
        listOf(stringResource(R.string.friends_attention_new_suggestions, attention.newSuggestions))
    }
    return suggested + friendsCircleReasons(attention.circles)
}
