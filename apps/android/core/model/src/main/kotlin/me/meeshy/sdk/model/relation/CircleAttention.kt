package me.meeshy.sdk.model.relation

import me.meeshy.sdk.model.ApiNotification

public enum class CircleSignalCause {
    REQUEST,
    ELIGIBLE,
    PROMOTION,
}

public data class CircleSignal(val level: RelationLevel, val cause: CircleSignalCause)

public object CircleAttention {
    public const val ROTATION_MILLIS: Long = 3_000L
    public const val ACQUAINTANCE_NOTIFICATION: String = "relation_acquaintance"

    private val ORDER: List<RelationLevel> =
        listOf(RelationLevel.BLOOD, RelationLevel.CLOSE, RelationLevel.FRIEND, RelationLevel.ACQUAINTANCE)

    public fun signals(
        requested: List<RelationLevel?>,
        links: List<RelationLink>,
        awaiting: Set<String>,
        unreadAcquaintance: Boolean,
    ): List<CircleSignal> {
        val requests = requested.map { CircleSignal(requestSlot(it), CircleSignalCause.REQUEST) }
        val eligible = links
            .filterNot { it.userId in awaiting }
            .mapNotNull { (it.raiseOffer() as? RelationRaiseOffer.Available)?.target }
            .filter { it == RelationLevel.BLOOD || it == RelationLevel.CLOSE }
            .map { CircleSignal(it, CircleSignalCause.ELIGIBLE) }
        val promotion = listOfNotNull(
            CircleSignal(RelationLevel.ACQUAINTANCE, CircleSignalCause.PROMOTION).takeIf { unreadAcquaintance },
        )
        val raised = requests + eligible + promotion
        return ORDER.mapNotNull { level -> raised.firstOrNull { it.level == level } }
    }

    public fun shown(signals: List<CircleSignal>, step: Int): CircleSignal? =
        if (signals.isEmpty()) null else signals[Math.floorMod(step, signals.size)]

    public fun rotates(signals: List<CircleSignal>): Boolean = signals.size > 1

    public fun requestedLevel(targetLevel: String?): RelationLevel? {
        val served = targetLevel ?: return RelationLevel.FRIEND
        return RelationLevel.of(served).takeUnless { it == RelationLevel.PUBLIC }
    }

    public fun requestedLevels(targetLevels: List<String?>): List<RelationLevel?> = targetLevels.map(::requestedLevel)

    public fun hasUnreadAcquaintance(notifications: List<ApiNotification>): Boolean =
        notifications.any { it.type == ACQUAINTANCE_NOTIFICATION && !it.state.isRead }

    private fun requestSlot(level: RelationLevel?): RelationLevel =
        if (level == RelationLevel.BLOOD || level == RelationLevel.CLOSE) level else RelationLevel.FRIEND
}
