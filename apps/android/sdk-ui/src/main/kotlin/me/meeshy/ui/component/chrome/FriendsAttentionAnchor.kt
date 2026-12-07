package me.meeshy.ui.component.chrome

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.friend.FriendRequestsBadge
import me.meeshy.sdk.model.game.FriendsAttention
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyPalette

/** Repère de test de la flamme « à jouer » du bouton Amis. */
public const val FRIENDS_PLAY_MARK_TAG: String = "friends-play-mark"

/** Repère de test de la flamme d'amitié à tenir aujourd'hui (vue Amis v2, D2). */
public const val FRIENDS_STREAK_MARK_TAG: String = "friends-streak-mark"

/**
 * **Ce que le bouton Amis porte** (#21604) autour de son [content] : en haut, le chiffre de ce qui attend une réponse
 * (demandes reçues, invitation en duo) ou, quand rien n'en attend, une flamme ambre SANS chiffre si une flamme d'amitié
 * est à tenir aujourd'hui (D2) ; en bas, une flamme SANS chiffre quand un duo attend ma part. Feuille pure : la loi est
 * [FriendsAttention], la phrase dite appartient au bouton hôte.
 */
@Composable
public fun FriendsAttentionAnchor(attention: FriendsAttention, content: @Composable () -> Unit) {
    val badge = FriendRequestsBadge.text(attention.count)
    BadgedBox(
        badge = {
            when {
                badge != null -> Badge { Text(badge) }
                attention.showsStreakFlame -> Icon(
                    imageVector = MeeshyIcons.FlameFilled,
                    contentDescription = null,
                    tint = MeeshyPalette.Amber500,
                    modifier = Modifier.size(14.dp).testTag(FRIENDS_STREAK_MARK_TAG),
                )
            }
        },
    ) {
        Box {
            content()
            if (attention.play) {
                Icon(
                    imageVector = MeeshyIcons.FlameFilled,
                    contentDescription = null,
                    tint = MeeshyPalette.Warning,
                    modifier = Modifier.align(Alignment.BottomEnd).size(14.dp).testTag(FRIENDS_PLAY_MARK_TAG),
                )
            }
        }
    }
}
