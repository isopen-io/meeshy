package me.meeshy.app.push

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import me.meeshy.app.calls.BackgroundCallDecline
import me.meeshy.app.calls.CallDeclineMessenger
import me.meeshy.app.calls.CallEndReconciler
import me.meeshy.sdk.socket.CallSignalManager
import timber.log.Timber
import javax.inject.Inject

/**
 * Le bouton « Refuser » de la notification CallStyle. Trois devoirs :
 *
 *  1. Couper la sonnerie locale — cancel de la notification (id = hash du
 *     callId, le même que [MeeshyFcmService.showIncomingCallNotification]).
 *  2. Taire une redélivrance : le callId est mémorisé dans le
 *     [IncomingCallRingStore], donc un ring push retardataire/retenté du même
 *     appel ne re-sonne pas un appel déjà refusé.
 *  3. Prévenir le CORRESPONDANT — sans quoi il sonne 60 s dans le vide : le
 *     refus part par le [CallEndReconciler], comme celui de l'écran d'appel, et
 *     reste dû jusqu'à l'accusé de la passerelle. Le process vient d'être
 *     réveillé par FCM et la socket est en général froide : [BackgroundCallDecline]
 *     l'envoie alors tout de suite par REST.
 */
@AndroidEntryPoint
class DeclineCallReceiver : BroadcastReceiver() {

    @Inject
    lateinit var signalManager: CallSignalManager

    @Inject
    lateinit var callEnds: CallEndReconciler

    @Inject
    lateinit var backgroundDecline: BackgroundCallDecline

    @Inject
    lateinit var ringStore: IncomingCallRingStore

    @Inject
    lateinit var declineMessenger: CallDeclineMessenger

    override fun onReceive(context: Context, intent: Intent) {
        val callId = intent.getStringExtra(MeeshyFcmService.EXTRA_CALL_ID)
            ?.takeIf { it.isNotBlank() } ?: return
        Timber.d("Call declined from notification: $callId")

        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.cancel(callId.hashCode())
        ringStore.remember(callId, System.currentTimeMillis())
        // #25299 : la relecture des appels en cours, à la reconnexion, ne doit pas resonner ce refus — socket froide ou non.
        signalManager.noteDeclined(callId)

        callEnds.decline(callId)
        deliverWithoutSocket(callId)

        // Le refus part d'abord ; le message ensuite, par l'outbox : il n'attend jamais l'envoi.
        val reply = IncomingCallNotificationFactory.replyText(intent)?.takeIf { it.isNotBlank() } ?: return
        declineMessenger.sendInBackground(
            peerId = intent.getStringExtra(MeeshyFcmService.EXTRA_CALLER_ID).orEmpty(),
            conversationId = intent.getStringExtra(MeeshyFcmService.EXTRA_CONVERSATION_ID).orEmpty(),
            text = reply,
        )
    }

    private fun deliverWithoutSocket(callId: String) {
        val pending = goAsync()
        CoroutineScope(SupervisorJob() + Dispatchers.Default).launch {
            try {
                backgroundDecline.deliver(callId)
            } finally {
                pending.finish()
            }
        }
    }
}
