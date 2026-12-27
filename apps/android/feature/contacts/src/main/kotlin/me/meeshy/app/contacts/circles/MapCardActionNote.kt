package me.meeshy.app.contacts.circles

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.sp
import me.meeshy.sdk.model.relation.UnifiedMapDensity
import me.meeshy.ui.theme.MeeshyTheme

public const val MAP_CARD_ACTION_NOTE_TAG: String = "map.action.note"

/**
 * CE QUI ARRIVE À L'INSTANT SOUS UNE ACTION DE FICHE (#24074, #26590) : « Tu parles à Léo », « Ça sonne chez Léo », un refus.
 * L'[action] reste celle du kit (K32 dense) ; la [note] s'écrit dessous en 11 sp et s'annonce poliment. Sans note, l'action
 * seule. Une note n'est pas un bouton : elle ne prend aucun geste.
 */
@Composable
public fun MapCardActionWithNote(note: String?, modifier: Modifier = Modifier, action: @Composable () -> Unit) {
    Column(modifier, horizontalAlignment = Alignment.CenterHorizontally) {
        action()
        if (note != null) {
            Text(
                text = note,
                color = MeeshyTheme.tokens.textSecondary,
                fontSize = UnifiedMapDensity.ACTION_LABEL_SP.sp,
                textAlign = TextAlign.Center,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.testTag(MAP_CARD_ACTION_NOTE_TAG).semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
    }
}

/**
 * Ce que la VOIX seule garde d'une action de fiche (le compte des Bring restants, le geste du Talkie) : l'état dit à
 * TalkBack, sans rien écrire. L'hôte ne le pose que lorsque l'action du kit n'a rien à dire, ou qu'elle dit la même chose.
 */
public fun Modifier.mapActionSpoken(said: String?): Modifier =
    if (said.isNullOrEmpty()) this else this.semantics { stateDescription = said }
