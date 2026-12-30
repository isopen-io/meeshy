package me.meeshy.app.push

import android.content.Intent
import me.meeshy.app.navigation.CallRoute
import me.meeshy.app.navigation.Routes

/** L'intent de « Rappeler » sous un appel manqué (#12273) : il vise `MainActivity`, prouvé par Meeshy. */
object MissedCallBackIntent {
    const val ACTION = "me.meeshy.app.push.action.CALL_BACK"
    const val EXTRA_CONVERSATION_ID = "me.meeshy.app.callback.extra.CONVERSATION_ID"
    const val EXTRA_NAME = "me.meeshy.app.callback.extra.NAME"
    const val EXTRA_VIDEO = "me.meeshy.app.callback.extra.VIDEO"
    const val EXTRA_GROUP = "me.meeshy.app.callback.extra.GROUP"
    const val EXTRA_ACCOUNT_ID = "me.meeshy.app.callback.extra.ACCOUNT_ID"
    const val EXTRA_BANNER_ID = "me.meeshy.app.callback.extra.BANNER_ID"
    const val EXTRA_NOTIFICATION_ID = "me.meeshy.app.callback.extra.NOTIFICATION_ID"

    val EXTRAS: List<String> = listOf(
        EXTRA_CONVERSATION_ID, EXTRA_NAME, EXTRA_VIDEO, EXTRA_GROUP, EXTRA_ACCOUNT_ID, EXTRA_BANNER_ID, EXTRA_NOTIFICATION_ID,
        LaunchIntentProof.EXTRA_MISSED_CALL_BACK_PROOF,
    )
}

/** Ce que « Rappeler » ouvre : la route d'appel, et la notification serveur à consommer une fois la route suivie. */
data class MissedCallBackLaunch(val route: String, val consumedNotificationId: String?)

/**
 * Un « Rappeler » à honorer. `MainActivity` est exportée : l'intent n'est admis que PROUVÉ
 * ([LaunchIntentProof.admitsMissedCallBack]), jamais rejoué depuis les récents, et seulement s'il nomme une conversation.
 * Le bouton porte le compte connecté au moment du rendu : un autre compte ne compose jamais à sa place.
 */
data class MissedCallBackRequest(
    val conversationId: String,
    val name: String?,
    val isVideo: Boolean,
    val isGroup: Boolean,
    val accountId: String?,
    val bannerId: Int,
    val notificationId: String?,
) {
    /**
     * L'appel sortant à ouvrir, ou `null` quand le compte du bouton n'est plus celui connecté. La composition elle-même
     * attend la session (la route de lancement) puis la socket (`CallSignalManager.emitInitiate`), app fermée comprise.
     * Comme iOS (`handleCallBack` → `consumeTapped`), la notification de l'appel manqué est consommée.
     *
     * [isProtected] (#26800) : le bouton d'une bannière posée avant le code n'appelle plus, il mène au fil, derrière son code.
     */
    fun launch(fallbackName: String, activeUserId: String?, isProtected: Boolean): MissedCallBackLaunch? {
        if (accountId != null && accountId != activeUserId) return null
        return MissedCallBackLaunch(
            route = if (isProtected) Routes.chat(conversationId) else CallRoute.path(conversationId, name ?: fallbackName, isVideo, isGroup),
            consumedNotificationId = notificationId,
        )
    }

    companion object {
        /** Lit l'intent puis retire ses extras : une restauration ou une relecture ne rappelle jamais. */
        fun take(intent: Intent, proven: (Intent) -> Boolean): MissedCallBackRequest? {
            if (intent.action != MissedCallBackIntent.ACTION) return null
            val request = runCatching { read(intent, proven) }.getOrNull()
            MissedCallBackIntent.EXTRAS.forEach(intent::removeExtra)
            intent.action = null
            return request
        }

        private fun read(intent: Intent, proven: (Intent) -> Boolean): MissedCallBackRequest? {
            val replayed = (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0
            if (replayed || !proven(intent)) return null
            val conversationId = intent.getStringExtra(MissedCallBackIntent.EXTRA_CONVERSATION_ID)
                ?.takeIf { it.isNotBlank() } ?: return null
            return MissedCallBackRequest(
                conversationId = conversationId,
                name = intent.getStringExtra(MissedCallBackIntent.EXTRA_NAME)?.trim()?.takeIf { it.isNotEmpty() },
                isVideo = intent.getBooleanExtra(MissedCallBackIntent.EXTRA_VIDEO, false),
                isGroup = intent.getBooleanExtra(MissedCallBackIntent.EXTRA_GROUP, false),
                accountId = intent.getStringExtra(MissedCallBackIntent.EXTRA_ACCOUNT_ID),
                bannerId = intent.getIntExtra(MissedCallBackIntent.EXTRA_BANNER_ID, 0),
                notificationId = intent.getStringExtra(MissedCallBackIntent.EXTRA_NOTIFICATION_ID)?.takeIf { it.isNotBlank() },
            )
        }
    }
}
