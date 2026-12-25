package me.meeshy.app.chat

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.tween
import androidx.compose.foundation.lazy.LazyListLayoutInfo
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import me.meeshy.sdk.model.chat.ThreadRowFrame
import me.meeshy.sdk.model.chat.ThreadSettle
import me.meeshy.sdk.model.chat.ThreadSettleCurve
import me.meeshy.sdk.model.chat.ThreadSettlePlan
import me.meeshy.sdk.model.isoToEpochMillisOrNull
import me.meeshy.ui.component.bubble.offersTranslation

/**
 * La POSE du fil (#25181), côté écran. La décision est la loi pure [ThreadSettle] ; ce type ne fait que
 * l'armer quand les rangées changent, lire la géométrie de la liste avant et après, et tenir l'horloge.
 *
 * La liste pose ses rangées SANS animation pendant une pose : chaque rangée repart du décalage que la loi
 * lui rend et rejoint sa place en rendu seul ([threadSettle]), sur une seule horloge. La géométrie d'après
 * se lit dès que la liste l'a posée, dans l'image même où elle change : la pose ne montre jamais une image
 * à sa place finale. Tant qu'elle n'est pas posée ([ThreadSettle.resolves]), rien ne se déplace.
 */
@Stable
internal class ThreadSettleState(private val listState: LazyListState) {

    var isSettling: Boolean by mutableStateOf(false)
        private set

    var arrivalKey: String? by mutableStateOf(null)
        private set

    var playKey: Int by mutableIntStateOf(0)
        private set

    private var fraction: Float by mutableFloatStateOf(1f)

    private var seenRows: List<String>? = null
    private var seenCarriers: Set<String> = emptySet()
    private var before: List<ThreadRowFrame> = emptyList()
    private var armedLayout: LazyListLayoutInfo? = null
    private var composerBandPx: Float = 0f
    private var reduceMotion: Boolean = false
    private var plan: ThreadSettlePlan = ThreadSettlePlan.REST
    private var plannedKey: Int = -1

    /** Le message qui arrive se cale par la pose : le fil le rejoint d'un coup, la pose fait le mouvement. */
    val landsArrival: Boolean get() = isSettling && arrivalKey != null

    fun observe(
        items: List<ChatListItem>,
        rowKeys: List<String>,
        flatRows: Boolean,
        composerBandPx: Float,
        reduceMotion: Boolean,
        nowMillis: Long,
    ) {
        val carriers = rowKeys.filterIndexedTo(HashSet<String>()) { index, _ -> carriesGroupTranslation(items.getOrNull(index)) }
        val trigger = ThreadSettle.trigger(
            previousRows = seenRows,
            rows = rowKeys,
            previousCarriers = seenCarriers,
            carriers = carriers,
            createdAtMillis = { key -> createdAtMillis(items.getOrNull(rowKeys.indexOf(key))) },
            nowMillis = nowMillis,
            flatRows = flatRows,
        )
        seenRows = rowKeys
        seenCarriers = carriers
        if (trigger == null) return
        val layout = Snapshot.withoutReadObservation { listState.layoutInfo }
        armedLayout = layout
        before = frames(layout)
        this.composerBandPx = composerBandPx
        this.reduceMotion = reduceMotion
        arrivalKey = trigger.arrival
        fraction = 0f
        isSettling = true
        playKey += 1
    }

    /** Le fil vient de sauter au message arrivé : la pose se résout sur cette géométrie, et l'horloge repart. */
    fun remeasured() {
        if (isSettling) playKey += 1
    }

    suspend fun play() {
        if (!isSettling) return
        val played = playKey
        fraction = 0f
        try {
            animate(
                initialValue = 0f,
                targetValue = 1f,
                animationSpec = tween(durationMillis = ThreadSettleCurve.DURATION_MILLIS, easing = LinearEasing),
            ) { value, _ -> fraction = value }
        } finally {
            if (played == playKey) {
                isSettling = false
                arrivalKey = null
            }
        }
    }

    fun translation(rowKey: String): Float = if (isSettling) planFor(playKey).translation(rowKey, fraction) else 0f

    fun alpha(rowKey: String): Float = if (isSettling) planFor(playKey).alpha(rowKey, fraction) else 1f

    fun traveled(rowKey: String): Float = if (isSettling) planFor(playKey).traveled(rowKey, fraction) else 0f

    private fun planFor(key: Int): ThreadSettlePlan {
        if (plannedKey == key) return plan
        val layout = listState.layoutInfo
        val after = frames(layout)
        if (!ThreadSettle.resolves(arrivalKey, after, layoutChanged = layout !== armedLayout)) return ThreadSettlePlan.REST
        plan = ThreadSettle.plan(
            before = before,
            after = after,
            arrival = arrivalKey,
            viewportHeight = layout.viewportSize.height.toFloat(),
            composerBand = composerBandPx,
            reduceMotion = reduceMotion,
        )
        plannedKey = key
        return plan
    }

    private fun frames(layout: LazyListLayoutInfo): List<ThreadRowFrame> =
        layout.visibleItemsInfo.map { row ->
            ThreadRowFrame(
                key = row.key.toString(),
                top = ThreadSettle.rowTop(offset = row.offset, size = row.size, reverseLayout = layout.reverseLayout),
                height = row.size.toFloat(),
            )
        }

    private fun carriesGroupTranslation(item: ChatListItem?): Boolean {
        val bubble = (item as? ChatListItem.Message)?.bubble ?: return false
        return bubble.bearsGroupTranslation && bubble.offersTranslation
    }

    private fun createdAtMillis(item: ChatListItem?): Long? =
        (item as? ChatListItem.Message)?.bubble?.createdAtIso?.let(::isoToEpochMillisOrNull)
}

/** La rangée pendant une pose : décalée et révélée en rendu seul, aucune mesure ni mise en page ne change. */
internal fun Modifier.threadSettle(settle: ThreadSettleState, rowKey: String): Modifier = graphicsLayer {
    translationY = settle.translation(rowKey)
    alpha = settle.alpha(rowKey)
}
