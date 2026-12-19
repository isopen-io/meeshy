package me.meeshy.app.navigation

import androidx.lifecycle.ViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/**
 * Ramasse, à l'arrivée sur le Flux, le composeur qu'un autre écran a demandé (iOS `consumePendingFeedComposer`) et le
 * post sur lequel le fil doit s'ouvrir (iOS `consumePendingFeedFocus`, #21338).
 */
@HiltViewModel
class FeedArrivalViewModel @Inject constructor(
    private val requests: NavigationRequests,
) : ViewModel() {
    fun consumeComposerRequest(): Boolean = requests.consumeFeedComposer()

    fun consumeFeedFocus(): String? = requests.consumeFeedFocus()
}
