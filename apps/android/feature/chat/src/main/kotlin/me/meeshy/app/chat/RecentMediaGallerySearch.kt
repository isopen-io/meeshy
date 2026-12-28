package me.meeshy.app.chat

import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import java.util.Locale
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.RecentMediaFilter
import me.meeshy.sdk.model.composer.RecentMediaSearch
import me.meeshy.sdk.model.composer.RecentMediaSearchMatch

/** Ce que la grille montre une fois la recherche lue : la pellicule, ce qu'elle en garde, ou le rang où elle saute. */
internal class RecentMediaGalleryView(roll: RecentMediaRoll, private val match: RecentMediaSearchMatch?) {
    val roll: RecentMediaRoll = when (match) {
        is RecentMediaSearchMatch.Filter -> roll.among(match.filter)
        is RecentMediaSearchMatch.Album -> roll.inAlbum(match.name)
        is RecentMediaSearchMatch.Period, null -> roll
    }

    /** Ce qui fait une autre grille, donc un retour en haut ; une période défile dans la même. */
    val scope: Any get() = match.takeUnless { it is RecentMediaSearchMatch.Period } ?: Unit

    val period: RecentMediaSearchMatch.Period? get() = match as? RecentMediaSearchMatch.Period
}

/** [text], le champ du panneau (#25161, iOS `RecentMediaGridBand`). Un texte qui ne désigne rien laisse la grille où elle est. */
@Composable
internal fun rememberRecentMediaGalleryView(roll: RecentMediaRoll, text: String): RecentMediaGalleryView {
    val locale = LocalConfiguration.current.locales[0] ?: Locale.getDefault()
    val names = mapOf(
        RecentMediaFilter.FAVORITES to stringResource(R.string.composer_recent_filter_favorites),
        RecentMediaFilter.VIDEOS to stringResource(R.string.composer_recent_filter_videos),
        RecentMediaFilter.IMAGES to stringResource(R.string.composer_recent_filter_images),
    )
    val match = remember(text, roll, locale) {
        if (text.isBlank()) null else RecentMediaSearch.match(text, names, roll.albums, locale)
    }
    return remember(roll, match) { RecentMediaGalleryView(roll, match) }
}

/** La grille saute au premier média de la période, et y revient une fois quand la pellicule entière est lue. */
@Composable
internal fun JumpToPeriodEffect(view: RecentMediaGalleryView, grid: LazyGridState, leading: Int) {
    LaunchedEffect(view.period, view.roll.isWhole) {
        val rank = view.period?.let { view.roll.landing(it.endSeconds) } ?: return@LaunchedEffect
        grid.scrollToItem(rank + leading)
    }
}
