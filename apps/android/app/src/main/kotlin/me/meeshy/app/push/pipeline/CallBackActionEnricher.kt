package me.meeshy.app.push.pipeline

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import dagger.hilt.android.qualifiers.ApplicationContext
import me.meeshy.app.MainActivity
import me.meeshy.app.R
import me.meeshy.app.push.LaunchIntentProof
import me.meeshy.app.push.MissedCallBackIntent
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.sealsContentOf
import me.meeshy.sdk.model.push.PushCallBack
import me.meeshy.sdk.model.push.PushNotificationActions
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.session.SessionRepository
import javax.inject.Inject

/**
 * ACTIONS : « Rappeler » sur la notification d'un appel manqué (#12273), comme la catégorie `MEESHY_CALL_MISSED` d'iOS.
 * Elle ouvre l'application (un appel ne se compose jamais en arrière-plan). Jamais pour un chat à code (#26800) : elle dirait
 * qui se cache derrière la bannière neutre, en faisant sonner la personne. La décision est
 * [PushNotificationActions.offer], pure et testée.
 */
class CallBackActionEnricher @Inject constructor(
    @ApplicationContext private val context: Context,
    private val session: SessionRepository,
    private val proof: LaunchIntentProof,
    private val tokenStore: TokenStore,
    private val lockStore: ConversationLockStore,
) : NotificationEnricher {
    override val phase: EnrichmentPhase = EnrichmentPhase.ACTIONS

    override suspend fun enrich(builder: NotificationCompat.Builder, request: EnrichmentRequest) {
        val payload = request.push.payload
        val locked = payload.conversationId?.let(lockStore.forAccount(payload.recipientUserId)::sealsContentOf) ?: false
        val callBack = PushNotificationActions.offer(payload, conversationLocked = locked).callBack ?: return
        builder.addAction(
            NotificationCompat.Action.Builder(
                0,
                context.getString(R.string.push_action_call_back),
                dial(callBack, request.notificationId, payload.notificationId),
            )
                .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_CALL)
                .setShowsUserInterface(true)
                .build(),
        )
    }

    private fun dial(callBack: PushCallBack, bannerId: Int, notificationId: String?): PendingIntent {
        val intent = Intent(context, MainActivity::class.java)
            .setAction(MissedCallBackIntent.ACTION)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(MissedCallBackIntent.EXTRA_CONVERSATION_ID, callBack.conversationId)
            .putExtra(MissedCallBackIntent.EXTRA_VIDEO, callBack.isVideo)
            .putExtra(MissedCallBackIntent.EXTRA_GROUP, callBack.isGroup)
            .putExtra(MissedCallBackIntent.EXTRA_BANNER_ID, bannerId)
        callBack.name?.let { intent.putExtra(MissedCallBackIntent.EXTRA_NAME, it) }
        notificationId?.let { intent.putExtra(MissedCallBackIntent.EXTRA_NOTIFICATION_ID, it) }
        (session.currentUserId ?: tokenStore.userId)?.let { intent.putExtra(MissedCallBackIntent.EXTRA_ACCOUNT_ID, it) }
        proof.stampMissedCallBack(intent)
        return PendingIntent.getActivity(context, bannerId, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
}
