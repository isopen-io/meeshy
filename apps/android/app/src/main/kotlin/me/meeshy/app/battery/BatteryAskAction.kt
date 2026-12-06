package me.meeshy.app.battery

import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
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
import me.meeshy.app.push.IncomingPush
import me.meeshy.app.push.MessageNotificationId
import me.meeshy.app.push.PushActionProvider
import me.meeshy.sdk.battery.BatteryAskGateway
import me.meeshy.sdk.model.battery.BatteryAskAnswer
import me.meeshy.sdk.model.battery.BatteryAskAnswerOutcome
import me.meeshy.sdk.model.battery.BatteryAskContract
import me.meeshy.sdk.model.battery.BatteryAskPush
import me.meeshy.sdk.model.push.PushPayload
import me.meeshy.ui.R

/** Qui porte « Oui » / « Non » : la notification `device_battery_ask` qui nomme une demande valide, et elle seule. */
object BatteryAskActionPlan {
    fun askIdOf(push: IncomingPush): String? =
        push.data["askId"]?.trim()?.takeIf {
            (push.payload.type ?: push.data["type"]) == BatteryAskContract.NOTIFICATION_TYPE && BatteryAskContract.isAskId(it)
        }

    fun bannerIdOf(payload: PushPayload): Int = MessageNotificationId.of(payload.type, payload.conversationId, payload.notificationId)
}

/**
 * Les boutons « Oui » / « Non » de « X demande si tu as la charge », contribués au pipeline par [PushActionProvider]
 * (miroir de « Je vais bien », [me.meeshy.app.inactivity.WellnessActionProvider]). Chaque `PendingIntent` est IMMUABLE,
 * vise un récepteur NON exporté et ne porte que la demande, la réponse et l'index de la bannière. Balayer la
 * notification n'envoie RIEN : aucune intention de suppression n'est posée.
 */
class BatteryAskActionProvider @Inject constructor(@ApplicationContext private val context: Context) : PushActionProvider {
    override fun actions(push: IncomingPush): List<NotificationCompat.Action> {
        val askId = BatteryAskActionPlan.askIdOf(push) ?: return emptyList()
        val bannerId = BatteryAskActionPlan.bannerIdOf(push.payload)
        return listOf(
            action(askId, bannerId, BatteryAskAnswer.YES, R.string.battery_ask_yes),
            action(askId, bannerId, BatteryAskAnswer.NO, R.string.battery_ask_no),
        )
    }

    private fun action(askId: String, bannerId: Int, answer: BatteryAskAnswer, label: Int): NotificationCompat.Action {
        val intent = Intent(context, BatteryAskAnswerReceiver::class.java)
            .setAction(BatteryAskAnswerReceiver.ACTION_ANSWER)
            .putExtra(BatteryAskAnswerReceiver.EXTRA_ASK_ID, askId)
            .putExtra(BatteryAskAnswerReceiver.EXTRA_ANSWER, answer.wire)
            .putExtra(BatteryAskAnswerReceiver.EXTRA_BANNER_ID, bannerId)
        val pending = PendingIntent.getBroadcast(
            context,
            "battery-ask:$askId:${answer.wire}".hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Action.Builder(0, context.getString(label), pending).build()
    }
}

/**
 * « Oui » / « Non » : `POST /relations/battery/asks/:askId/answer` avec mon niveau, puis la bannière se retire. Un
 * récepteur, pas une activité : rien ne s'ouvre. Une demande déjà partie (410) se retire aussi ; sans réseau, la bannière
 * reste pour un second geste.
 */
@AndroidEntryPoint
class BatteryAskAnswerReceiver : BroadcastReceiver() {

    @Inject
    lateinit var asks: BatteryAskGateway

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_ANSWER) return
        val askId = intent.getStringExtra(EXTRA_ASK_ID)?.takeIf(BatteryAskContract::isAskId) ?: return
        val answer = BatteryAskAnswer.of(intent.getStringExtra(EXTRA_ANSWER)) ?: return
        val bannerId = intent.getIntExtra(EXTRA_BANNER_ID, 0)
        val pending = goAsync()
        CoroutineScope(SupervisorJob() + Dispatchers.IO).launch {
            try {
                val outcome = withTimeoutOrNull(ANSWER_BUDGET_MS) { asks.answerFromNotification(askId, answer) }
                if (outcome == BatteryAskAnswerOutcome.DONE) {
                    (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(bannerId)
                }
            } finally {
                pending.finish()
            }
        }
    }

    companion object {
        const val ACTION_ANSWER = "me.meeshy.app.battery.action.ASK_ANSWER"
        const val EXTRA_ASK_ID = "askId"
        const val EXTRA_ANSWER = "answer"
        const val EXTRA_BANNER_ID = "bannerId"
        private const val ANSWER_BUDGET_MS = 8_000L
    }
}

/**
 * Le toucher de « X demande si tu as la charge » ouvre l'app ET la modale de la demande (avatar de X, son glyphe,
 * Oui / Non) ; une demande déjà close ou périmée ne s'ouvre pas.
 */
class BatteryAskTapRoute @Inject constructor(private val asks: BatteryAskGateway) {
    fun onTap(data: Map<String, String>) {
        BatteryAskPush.from(data)?.let(asks::offer)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface BatteryAskActionModule {
    @Binds
    @IntoSet
    fun bindBatteryAskAction(provider: BatteryAskActionProvider): PushActionProvider
}
