package me.meeshy.app.conversations

import me.meeshy.ui.component.chrome.syncPillDock
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.SpringSpec
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.conversationlist.ConversationSearchCommunitiesBandLaw
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.motion.meeshyEnter
import me.meeshy.ui.motion.meeshyExit
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionRecipe
import me.meeshy.ui.theme.MeeshyMotionToken

internal const val SEARCH_DOCK_BAND_TAG = "conversation-search-dock-band"
internal const val SEARCH_DOCK_SYNC_TAG = "conversation-search-dock-sync"

private const val HIDE_SLIDE_DP = 150

private fun <T> travelSpring(): SpringSpec<T> = MeeshyMotionRecipe.resolve(MeeshyMotionToken.Travel, reduce = false).let { values ->
    MeeshyMotion.springFor(requireNotNull(values.response), requireNotNull(values.damping))
}

/**
 * Le pied de la liste : emplacement amarré pour la pastille de synchro (au
 * plancher, au-dessus de la barre), puis la barre. La bande des communautés (au
 * focus, requête vide, communautés non vides) est remise à la barre comme son
 * PANNEAU : elle paraît dans la même plaque, au-dessus du champ (#25393). Le masquage glisse de 150 dp et
 * s'estompe sur le ressort `travel` de la table de mouvement, ou par le fondu
 * court sous « Réduire les animations ».
 */
/** La réclamation d'amarrage de la liste : la pastille globale se pose au-dessus du pied entier. */
private const val SEARCH_DOCK_CLAIM_ID = "conversation-search-dock"

@Composable
internal fun ConversationSearchDock(
    visible: Boolean,
    isFocused: Boolean,
    query: String,
    communityCount: Int,
    modifier: Modifier = Modifier,
    syncPill: @Composable () -> Unit = {},
    communitiesBand: @Composable () -> Unit = {},
    bar: @Composable (panel: @Composable () -> Unit) -> Unit,
) {
    val slidePx = with(LocalDensity.current) { HIDE_SLIDE_DP.dp.roundToPx() }
    val bandShown = isFocused && ConversationSearchCommunitiesBandLaw.drawsBand(communityCount, query.isEmpty())
    val reduce = LocalReduceMotion.current
    AnimatedVisibility(
        visible = visible,
        modifier = modifier,
        enter = meeshyEnter(reduce, slideInVertically(travelSpring()) { slidePx } + fadeIn(travelSpring())),
        exit = meeshyExit(reduce, slideOutVertically(travelSpring()) { slidePx } + fadeOut(travelSpring())),
    ) {
        Column(modifier = Modifier.syncPillDock(SEARCH_DOCK_CLAIM_ID)) {
            Column(modifier = Modifier.testTag(SEARCH_DOCK_SYNC_TAG)) { syncPill() }
            bar {
                AnimatedVisibility(
                    visible = bandShown,
                    enter = meeshyEnter(reduce, expandVertically(MeeshyMotion.springDefault()) + fadeIn(MeeshyMotion.springDefault())),
                    exit = meeshyExit(reduce, shrinkVertically(MeeshyMotion.springDefault()) + fadeOut(MeeshyMotion.springDefault())),
                ) {
                    Column(modifier = Modifier.testTag(SEARCH_DOCK_BAND_TAG)) { communitiesBand() }
                }
            }
        }
    }
}
