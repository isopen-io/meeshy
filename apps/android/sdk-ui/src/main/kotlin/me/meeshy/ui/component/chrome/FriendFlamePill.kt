package me.meeshy.ui.component.chrome

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.NumberFormat
import me.meeshy.ui.R
import me.meeshy.ui.format.rememberReaderLocale
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyFriendRowColors

/** Étiquette de test de la flamme d'amitié : absente de l'arbre sans série en cours. */
const val FriendFlamePillTestTag: String = "friend-flame-pill"

/**
 * LA FLAMME D'AMITIÉ à côté du nom (vue Amis v2, A4) : la série de notre conversation directe, en jours, sur une pastille
 * ambre (fond ambre 100, encre ambre 800). L'appelant ne la pose que tant qu'une série court ([days] > 0). Décorative :
 * la phrase de la ligne dit « Flamme de 12 jours » ([friendFlameSpoken]).
 */
@Composable
fun FriendFlamePill(days: Int, modifier: Modifier = Modifier) {
    val locale = rememberReaderLocale()
    val number = remember(days, locale) { NumberFormat.getIntegerInstance(locale).format(days) }
    Row(
        modifier = modifier
            .testTag(FriendFlamePillTestTag)
            .clearAndSetSemantics { }
            .background(MeeshyFriendRowColors.FlamePill, RoundedCornerShape(percent = 50))
            .padding(horizontal = 6.dp, vertical = 1.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(MeeshyIcons.FlameFilled, contentDescription = null, tint = MeeshyFriendRowColors.FlamePillInk, modifier = Modifier.size(11.dp))
        Text(
            text = number,
            style = TextStyle(
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                fontFeatureSettings = "tnum",
                color = MeeshyFriendRowColors.FlamePillInk,
            ),
            maxLines = 1,
        )
    }
}

/** « Flamme de 12 jours », « Flamme de 1 jour » (`achievement.streak.hold.count`, iOS). */
@Composable
fun friendFlameSpoken(days: Int): String {
    val locale = rememberReaderLocale()
    val number = remember(days, locale) { NumberFormat.getIntegerInstance(locale).format(days) }
    return if (days == 1) {
        stringResource(R.string.friend_flame_days_one, number)
    } else {
        stringResource(R.string.friend_flame_days, number)
    }
}
