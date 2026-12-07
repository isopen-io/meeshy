package me.meeshy.app.contacts.circles

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PageSize
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.UnifiedMapCardRow
import me.meeshy.sdk.model.relation.UnifiedMapRail
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.theme.MeeshyTheme

/**
 * LA RANGÉE DE FICHES PAR-DESSUS LA CARTE (#22647), iso `UnifiedMapPersonCardRow` (iOS, vues A2 et A3) : une fiche par
 * personne localisée, dans l'ordre du rail, toutes de même largeur, les voisines dépassant des bords. La fiche arrêtée
 * choisit la personne et la carte s'y déplace ([onSettle]) ; choisir ailleurs (épingle, rail) fait défiler la rangée, sans
 * animation sous « Réduire les animations ». La rangée rebondit en bout sans boucler ; la tirer vers le bas désélectionne
 * ([onDismiss]). Au lecteur d'écran, elle s'ajuste : « Personne suivante », « Personne précédente ».
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun PersonCardRow(
    people: List<SharedLocationPin>,
    selectedId: String,
    onSettle: (String) -> Unit,
    onDismiss: () -> Unit,
    card: @Composable (SharedLocationPin) -> Unit,
) {
    val reduceMotion = LocalReduceMotion.current
    val ids = people.map { it.userId }
    val currentIds by rememberUpdatedState(ids)
    val settle by rememberUpdatedState(onSettle)
    val dismiss by rememberUpdatedState(onDismiss)
    val pager = rememberPagerState(initialPage = UnifiedMapCardRow.index(selectedId, ids)) { people.size }
    LaunchedEffect(selectedId, ids) {
        val target = UnifiedMapCardRow.index(selectedId, ids)
        if (pager.currentPage == target) return@LaunchedEffect
        if (reduceMotion) pager.scrollToPage(target) else pager.animateScrollToPage(target)
    }
    LaunchedEffect(pager) {
        snapshotFlow { pager.settledPage }.collect { page -> currentIds.getOrNull(page)?.let(settle) }
    }
    val nextLabel = stringResource(R.string.map_card_next_person)
    val previousLabel = stringResource(R.string.map_card_previous_person)
    BoxWithConstraints(
        Modifier.fillMaxSize().navigationBarsPadding().padding(bottom = 16.dp),
        contentAlignment = Alignment.BottomCenter,
    ) {
        val metrics = UnifiedMapCardRow.metrics(containerWidth = maxWidth.value.toDouble())
        HorizontalPager(
            state = pager,
            modifier = Modifier
                .fillMaxWidth()
                .pointerInput(Unit) {
                    var pulled = 0f
                    detectVerticalDragGestures(
                        onDragStart = { pulled = 0f },
                        onDragEnd = { if (UnifiedMapCardRow.dismisses(0.0, (pulled / density).toDouble())) dismiss() },
                        onVerticalDrag = { _, amount -> pulled += amount },
                    )
                }
                .semantics {
                    customActions = listOf(
                        CustomAccessibilityAction(nextLabel) {
                            UnifiedMapRail.neighbor(selectedId, currentIds, UnifiedMapRail.Direction.NEXT)?.let(settle) != null
                        },
                        CustomAccessibilityAction(previousLabel) {
                            UnifiedMapRail.neighbor(selectedId, currentIds, UnifiedMapRail.Direction.PREVIOUS)?.let(settle) != null
                        },
                    )
                },
            contentPadding = PaddingValues(horizontal = metrics.inset.dp),
            pageSize = PageSize.Fixed(metrics.cardWidth.dp),
            beyondViewportPageCount = UnifiedMapCardRow.MOUNTED_NEIGHBORS,
            pageSpacing = metrics.spacing.dp,
            verticalAlignment = Alignment.Bottom,
            key = { page -> currentIds.getOrElse(page) { page.toString() } },
        ) { page ->
            Box(
                Modifier
                    .clip(RoundedCornerShape(CARD_RADIUS_DP.dp))
                    .background(MeeshyTheme.tokens.backgroundPrimary)
                    .padding(16.dp),
            ) {
                people.getOrNull(page)?.let { card(it) }
            }
        }
    }
}

private const val CARD_RADIUS_DP = 24
