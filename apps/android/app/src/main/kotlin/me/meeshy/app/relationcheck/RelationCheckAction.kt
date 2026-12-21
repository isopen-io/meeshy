package me.meeshy.app.relationcheck

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.annotation.StringRes
import androidx.core.app.NotificationCompat
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.AndroidEntryPoint
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.app.MainActivity
import me.meeshy.app.R
import me.meeshy.app.push.IncomingPush
import me.meeshy.app.push.LaunchIntentProof
import me.meeshy.app.push.MessageNotificationId
import me.meeshy.app.push.PushActionProvider
import me.meeshy.sdk.model.push.PushPayload
import me.meeshy.sdk.model.relation.RelationCheckAnswer
import me.meeshy.sdk.model.relation.RelationCheckBannerAction
import me.meeshy.sdk.model.relation.RelationCheckBannerActions
import me.meeshy.sdk.model.relation.RelationCheckContract
import me.meeshy.sdk.model.relation.RelationCheckPush
import me.meeshy.sdk.relation.RelationCheckGateway

/** Un bouton à poser sur la bannière d'une demande, avec ce qu'il lui faut pour agir. */
data class PlannedRelationCheckAction(
    val action: RelationCheckBannerAction,
    val askId: String,
    val askerId: String?,
    val askerName: String?,
)

/**
 * Les boutons d'une bannière `wellbeing_ask` / `call_ask` (#25270), iso `RelationCheckNotificationCategory` (iOS, #25269) :
 * « Je vais bien » ; « Oui, dispo » · « Appeler » · « Pas maintenant ». Rien pour une autre notification, une réponse ou une
 * demande sans identifiant valide ; « Appeler » seulement quand le push nomme qui appeler.
 */
object RelationCheckActionPlan {
    fun of(push: IncomingPush): List<PlannedRelationCheckAction> {
        val type = push.payload.type ?: push.data["type"]
        val ask = RelationCheckPush.from(push.data + listOfNotNull(type?.let { "type" to it })) ?: return emptyList()
        return RelationCheckBannerActions.of(ask.kind)
            .filter { it != RelationCheckBannerAction.CallBack || ask.askerId != null }
            .map { PlannedRelationCheckAction(it, ask.askId, ask.askerId, ask.askerName) }
    }

    fun bannerIdOf(payload: PushPayload): Int = MessageNotificationId.of(payload.type, payload.conversationId, payload.notificationId)
}

/**
 * Les boutons contribués au pipeline par [PushActionProvider] (miroir de « Oui » / « Non » de la batterie). Une réponse vise
 * un récepteur NON exporté ; « Appeler » ouvre [MainActivity] (un récepteur ne peut pas lancer d'activité depuis une
 * notification), avec une preuve que seul Meeshy sait poser ([LaunchIntentProof.stampRelationCheckCallBack]). Chaque
 * `PendingIntent` est IMMUABLE ; balayer la bannière n'envoie RIEN.
 */
class RelationCheckActionProvider @Inject constructor(
    @ApplicationContext private val context: Context,
    private val proof: LaunchIntentProof,
) : PushActionProvider {
    override fun actions(push: IncomingPush): List<NotificationCompat.Action> {
        val plan = RelationCheckActionPlan.of(push)
        if (plan.isEmpty()) return emptyList()
        val bannerId = RelationCheckActionPlan.bannerIdOf(push.payload)
        return plan.mapNotNull { planned ->
            when (val action = planned.action) {
                is RelationCheckBannerAction.Answer -> answer(planned.askId, bannerId, action.answer)
                RelationCheckBannerAction.CallBack -> planned.askerId?.let { callBack(planned, it, bannerId) }
            }
        }
    }

    private fun answer(askId: String, bannerId: Int, answer: RelationCheckAnswer): NotificationCompat.Action {
        val intent = Intent(context, RelationCheckAnswerReceiver::class.java)
            .setAction(RelationCheckAnswerReceiver.ACTION_ANSWER)
            .putExtra(RelationCheckAnswerReceiver.EXTRA_ASK_ID, askId)
            .putExtra(RelationCheckAnswerReceiver.EXTRA_ANSWER, answer.wire)
            .putExtra(RelationCheckAnswerReceiver.EXTRA_BANNER_ID, bannerId)
        val pending = PendingIntent.getBroadcast(context, "relation-check:$askId:${answer.wire}".hashCode(), intent, FLAGS)
        return NotificationCompat.Action.Builder(0, context.getString(labelOf(answer)), pending).build()
    }

    private fun callBack(planned: PlannedRelationCheckAction, askerId: String, bannerId: Int): NotificationCompat.Action {
        val intent = Intent(context, MainActivity::class.java)
            .setAction(RelationCheckCallBackIntent.ACTION)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra(RelationCheckCallBackIntent.EXTRA_ASK_ID, planned.askId)
            .putExtra(RelationCheckCallBackIntent.EXTRA_USER_ID, askerId)
            .putExtra(RelationCheckCallBackIntent.EXTRA_BANNER_ID, bannerId)
        planned.askerName?.let { intent.putExtra(RelationCheckCallBackIntent.EXTRA_NAME, it) }
        proof.stampRelationCheckCallBack(intent)
        val pending = PendingIntent.getActivity(context, "relation-check:${planned.askId}:call-back".hashCode(), intent, FLAGS)
        return NotificationCompat.Action.Builder(0, context.getString(R.string.relation_check_answer_call_back), pending).build()
    }

    @StringRes
    private fun labelOf(answer: RelationCheckAnswer): Int = when (answer) {
        RelationCheckAnswer.FINE -> R.string.relation_check_answer_fine
        RelationCheckAnswer.AVAILABLE -> R.string.relation_check_answer_available
        RelationCheckAnswer.NOT_NOW -> R.string.relation_check_answer_not_now
    }

    private companion object {
        const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    }
}

/**
 * « Je vais bien » / « Oui, dispo » / « Pas maintenant » : `POST /relations/checks/:askId/answer`, puis la bannière se
 * retire. Un récepteur, pas une activité : rien ne s'ouvre. Une demande expirée ou déjà répondue se retire aussi ; sans
 * réseau ou sur un échec, la bannière reste pour un second geste.
 */
@AndroidEntryPoint
class RelationCheckAnswerReceiver : BroadcastReceiver() {

    @Inject
    lateinit var checks: RelationCheckGateway

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_ANSWER) return
        val askId = intent.getStringExtra(EXTRA_ASK_ID)?.takeIf(RelationCheckContract::isAskId) ?: return
        val answer = RelationCheckAnswer.of(intent.getStringExtra(EXTRA_ANSWER)) ?: return
        val bannerId = intent.getIntExtra(EXTRA_BANNER_ID, 0)
        val pending = goAsync()
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            try {
                val outcome = withTimeoutOrNull(ANSWER_BUDGET_MS) { checks.answer(askId, answer) }
                if (outcome?.retiresBanner == true) {
                    (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(bannerId)
                }
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        const val ACTION_ANSWER = "me.meeshy.app.relationcheck.action.ANSWER"
        const val EXTRA_ASK_ID = "askId"
        const val EXTRA_ANSWER = "answer"
        const val EXTRA_BANNER_ID = "bannerId"
        private const val ANSWER_BUDGET_MS = 8_000L
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface RelationCheckActionModule {
    @Binds
    @IntoSet
    fun bindRelationCheckAction(provider: RelationCheckActionProvider): PushActionProvider
}
