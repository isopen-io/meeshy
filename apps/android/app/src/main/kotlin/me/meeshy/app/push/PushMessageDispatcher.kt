package me.meeshy.app.push

import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.app.battery.BatteryAskActionProvider
import me.meeshy.app.battery.BatteryPushHandler
import me.meeshy.app.bring.BringPushHandler
import me.meeshy.app.callavailability.CallAvailabilityPushHandler
import me.meeshy.app.fall.FallPushHandler
import me.meeshy.app.inactivity.InactivityPushHandler
import me.meeshy.app.phonereachability.PhoneReachabilityPushHandler
import me.meeshy.app.talkie.TalkieWakeHandler
import me.meeshy.app.unwell.CircleSignalPushHandler
import me.meeshy.sdk.call.CallFreshnessChecker
import me.meeshy.sdk.model.call.CallFreshness
import me.meeshy.sdk.model.call.CallStopPush
import me.meeshy.sdk.model.call.IncomingCallPushRoute
import me.meeshy.sdk.auth.SavedAccountsStore
import me.meeshy.sdk.model.auth.SavedAccounts
import me.meeshy.sdk.model.push.OtherAccountBanner
import me.meeshy.sdk.call.RingIceServers
import me.meeshy.sdk.model.push.PushRecipient
import me.meeshy.sdk.net.TokenStore
import me.meeshy.sdk.session.SessionRepository
import me.meeshy.sdk.socket.CallSignalManager
import timber.log.Timber
import javax.inject.Inject
import javax.inject.Singleton

/**
 * The thin dispatcher behind [MeeshyFcmService] : renders each push through ONE presenter
 * then hands it to every [PushObserver].
 *
 * Rendering priority (first match wins), unchanged from the former service :
 *  1. an incoming **call** ring ([IncomingCallNotificationPresenter.show]) ;
 *  2. a **stop-ring** (`call_cancel` / `call_answered_elsewhere`) ([IncomingCallNotificationPresenter.cancel]) ;
 *  3. a **revocation** (`notification_revoked`) ([RevocationPushHandler]) ;
 *  4. a **Bring** ring or stop (`bring` / `bring_stopped`, #13936) ([BringPushHandler]) — before the message path,
 *     which would render it as an ordinary banner ;
 *  5. a **talkie wake** (`talkie_incoming`, #17144) ([TalkieWakeHandler]) — a foreground service, never a banner ;
 *  6. a **battery** push (`battery_pull`, `device_battery` app open — #14147 ; `device_battery_ask` app open, « Tu as la
 *     charge ? ») ([BatteryPushHandler]) — a silent reading, the SyncPill, or the in-app ask sheet instead of the banner ;
 *     app closed, `device_battery_ask` reaches the pipeline, which adds « Oui » / « Non » ([BatteryAskActionProvider]) ;
 *  7. a **phone reachability** push (`device_probe`, `device_unreachable` app open — #18737)
 *     ([PhoneReachabilityPushHandler]) — a silent `POST /me/device/alive`, or the SyncPill instead of the banner ;
 *  8. an **inactivity alert** (`inactivity_alert` app open — #18738) ([InactivityPushHandler]) — the SyncPill instead of
 *     the banner ; `wellness_check` always reaches the pipeline, which adds « Je vais bien » ;
 *  9. a **safety alert** (`safety_alert`, `safety_alert_cleared` — the fall detected, #18748) ([FallPushHandler]) — the
 *     clearing always removes the state ; app open, neither makes a banner ;
 * 10. a **circle signal** (`circle_signal`, `circle_signal_cleared` — « je ne me sens pas bien », #18749)
 *     ([CircleSignalPushHandler]) — the clearing always removes the state ; app open, neither makes a banner ;
 * 11. a **call availability** push (`call_availability`, `call_availability_ended` — « dispo pour un appel », #18743)
 *     ([CallAvailabilityPushHandler]) — the end always removes the state ; app open, neither makes a banner and the end
 *     retires the delivered one ; app closed, the end's banner replaces it under the same per-person index ;
 * 12. anything else : the message pipeline ([MessageNotificationPresenter]).
 *
 * A push naming ANOTHER account saved on the device (#21303) only becomes a banner addressed to it
 * ([MessageNotificationPresenter.presentForAccount]) ; a push naming an unknown account is dropped.
 *
 * Each stage is isolated (the async EventEmitter rule) : a rendering failure never deprives
 * the observers, an observer failure never deprives the others.
 */
@Singleton
class PushMessageDispatcher @Inject constructor(
    private val ringStore: IncomingCallRingStore,
    private val session: SessionRepository,
    private val tokenStore: TokenStore,
    private val callPresenter: IncomingCallNotificationPresenter,
    private val revocationHandler: RevocationPushHandler,
    private val bringHandler: BringPushHandler,
    private val talkieHandler: TalkieWakeHandler,
    private val batteryHandler: BatteryPushHandler,
    private val phoneReachabilityHandler: PhoneReachabilityPushHandler,
    private val inactivityHandler: InactivityPushHandler,
    private val fallHandler: FallPushHandler,
    private val circleSignalHandler: CircleSignalPushHandler,
    private val callAvailabilityHandler: CallAvailabilityPushHandler,
    private val messagePresenter: MessageNotificationPresenter,
    private val freshness: CallFreshnessChecker,
    private val callSignals: CallSignalManager,
    observers: Set<@JvmSuppressWildcards PushObserver>,
    private val savedAccounts: SavedAccountsStore,
    private val ringIceServers: RingIceServers = RingIceServers(),
) {
    private val observers: List<PushObserver> =
        observers.sortedWith(compareBy<PushObserver> { it.order }.thenBy { it.javaClass.name })

    fun dispatch(push: IncomingPush, nowMillis: Long = System.currentTimeMillis()) {
        when (recipientOf(push)) {
            PushRecipient.FOREIGN -> {
                Timber.d("Push destine a un compte inconnu de l'appareil : ignore")
                return
            }
            PushRecipient.OTHER_ACCOUNT -> {
                presentForOtherAccount(push)
                return
            }
            PushRecipient.SELF, PushRecipient.UNNAMED -> Unit
        }
        try {
            render(push, nowMillis)
        } catch (failure: Exception) {
            Timber.e(failure, "Push rendering failed")
        }
        observers.forEach { observer ->
            try {
                observer.onPush(push)
            } catch (failure: Exception) {
                Timber.e(failure, "PushObserver %s failed", observer.javaClass.name)
            }
        }
    }

    /**
     * #13567 : le compte connecté est lu sur son miroir PERSISTÉ — un processus réveillé à froid par FCM n'a pas encore
     * restauré la session en mémoire ; à défaut, l'identité de la session courante. Une identité introuvable est
     * fail-closed : un push qui NOMME un destinataire est étranger ; seul un push qui ne nomme personne (passerelle
     * antérieure) garde le chemin d'avant.
     *
     * Un push ÉTRANGER n'a aucun effet, retraits compris : la fin de session a déjà retiré toutes les bannières
     * (`PostedNotificationsTeardown`), donc un arrêt de sonnerie ou une révocation du compte quitté ne peut viser
     * que des bannières du compte CONNECTÉ (même appel de groupe, même conversation) — et passer par
     * [IncomingCallRingStore.route] y inscrirait l'appel comme déjà vu, faisant taire la sonnerie du compte connecté.
     */
    private fun recipientOf(push: IncomingPush): PushRecipient {
        val signedIn = (tokenStore.userId ?: session.currentUserId).takeIf { tokenStore.isAuthenticated }
        return PushRecipient.of(push.payload.recipientUserId, signedIn, savedAccounts.accounts.value.map { it.id })
    }

    /**
     * #21303 : le push d'un AUTRE compte enregistré devient une bannière à son nom — rien d'autre. Ni sonnerie, ni retrait,
     * ni observateur (pré-enregistrement, badge, présence…) : tout cela écrirait dans la session active.
     */
    private fun presentForOtherAccount(push: IncomingPush) {
        val recipient = push.payload.recipientUserId ?: return
        val account = SavedAccounts.find(savedAccounts.accounts.value, recipient) ?: return
        if (!OtherAccountBanner.shows(push.data)) return
        try {
            messagePresenter.presentForAccount(push, BannerAddressee(account.id, account.shortName))
        } catch (failure: Exception) {
            Timber.e(failure, "Other-account push rendering failed")
        }
    }

    private fun render(push: IncomingPush, nowMillis: Long) {
        when (val route = ringStore.route(push.data, nowMillis, selfUserId = session.currentUserId)) {
            is IncomingCallPushRoute.Ring -> if (isStillLive(route.push.callId)) {
                // #13815 : les relais du push attendent l'écran d'appel, qui les remet à l'aperçu avant le décroché.
                ringIceServers.remember(route.push.callId, route.push.iceServers)
                callPresenter.show(route.push)
            } else {
                ringStore.remember(route.push.callId, nowMillis)
                Timber.d("Call push for an already finished call: no ring")
            }
            is IncomingCallPushRoute.StopRing -> stopRinging(route.push)
            is IncomingCallPushRoute.Suppress -> Timber.d("Suppressed call push: ${route.reason}")
            IncomingCallPushRoute.NotACallPush -> when {
                revocationHandler.handle(push.data) -> Unit
                bringHandler.handle(push.data, nowMillis) -> Unit
                talkieHandler.handle(push.data) -> Unit
                batteryHandler.handle(push) -> Unit
                phoneReachabilityHandler.handle(push) -> Unit
                inactivityHandler.handle(push) -> Unit
                fallHandler.handle(push) -> Unit
                circleSignalHandler.handle(push) -> Unit
                callAvailabilityHandler.handle(push) -> Unit
                else -> messagePresenter.present(push)
            }
        }
    }

    /** La bannière part ; un refus donné ailleurs (#25581) éteint aussi la sonnerie que l'app tient, sans manqué. */
    private fun stopRinging(push: CallStopPush) {
        callPresenter.cancel(push)
        if (push.type == CallStopPush.Type.DECLINED_ELSEWHERE) callSignals.noteDeclinedElsewhere(push.callId)
    }

    /** Contrôle de fraîcheur borné : push livrée après la fin de l'appel = pas de sonnerie ; doute = sonner. */
    private fun isStillLive(callId: String): Boolean {
        val verdict = runCatching {
            runBlocking { withTimeoutOrNull(FRESHNESS_TIMEOUT_MS) { freshness.check(callId) } }
        }.getOrNull()
        return verdict != CallFreshness.Finished
    }

    private companion object {
        const val FRESHNESS_TIMEOUT_MS = 3_000L
    }
}
