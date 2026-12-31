package me.meeshy.app.push.pipeline

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.os.Bundle
import androidx.core.app.NotificationCompat
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import me.meeshy.app.R
import me.meeshy.app.push.BannerAddressee
import me.meeshy.app.push.PushInteraction
import me.meeshy.app.push.PushDisplayGate
import me.meeshy.app.push.PushInteractionBus
import me.meeshy.app.push.PushTapIntentFactory
import me.meeshy.app.push.ConversationBannerExtra
import me.meeshy.app.push.IncomingPush
import me.meeshy.app.push.MessageNotificationId
import me.meeshy.app.push.NotificationChannelIds
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.sealsContentOf
import me.meeshy.sdk.model.FocusFilterSnapshot
import me.meeshy.sdk.model.UserNotificationPreferences
import me.meeshy.sdk.model.callavailability.CallAvailabilityContract
import me.meeshy.sdk.model.push.PushBadgePolicy
import me.meeshy.sdk.model.push.PushConversationLockSeal
import me.meeshy.sdk.model.push.PushDelivery
import me.meeshy.sdk.model.push.PushDeliveryContext
import me.meeshy.sdk.model.push.PushDeliveryGate
import me.meeshy.sdk.model.push.PushGrouping
import me.meeshy.sdk.model.push.PushPayload
import me.meeshy.sdk.notification.ActiveConversationStore
import me.meeshy.sdk.notification.NotificationPreferencesStore
import me.meeshy.ui.R as UiR
import timber.log.Timber
import java.time.LocalDateTime
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Renders every non-call, non-revocation push — data-only (app in background or killed)
 * and legacy `notification + data` (foreground) alike — the Android counterpart of the iOS
 * Notification Service Extension :
 *  0. **seal** (conversation locked by PIN : a neutral title and a label, no name, no text, no media, no avatar, no action) ;
 *  1. **dedup** on `notificationId` (a push delivered twice posts once) — except a CORRECTION (message edited,
 *     [me.meeshy.sdk.model.push.PushPayload.isCorrection]) : it is never a first delivery, it is rendered silently and only when
 *     the banner it corrects is still shown (never a second alert for a message already seen) ;
 *  2. **gate** ([PushDeliveryGate]) with the HYDRATED preferences (a cold process reads the
 *     persisted ones, not the defaults), the system interruption filter read at reception ;
 *  3. **build** on the category channel (or the silent one for a passive delivery), under
 *     the index revocation cancels ([MessageNotificationId]) ;
 *  4. **enrich** phase by phase ([NotificationEnricher], `@IntoSet`), each step cut at the
 *     FCM deadline and isolated — a failure or a timeout still posts the text banner ;
 *  5. **post**, replacing `replacesNotificationId`, then the group summary.
 */
@Singleton
class PushNotificationPipeline @Inject constructor(
    @ApplicationContext private val context: Context,
    private val preferencesStore: NotificationPreferencesStore,
    private val activeConversationStore: ActiveConversationStore,
    private val environment: PushEnvironment,
    enrichers: Set<@JvmSuppressWildcards NotificationEnricher>,
    private val summaryNotifier: PushSummaryNotifier,
    private val interactions: PushInteractionBus = PushInteractionBus(),
    private val displayGates: Set<@JvmSuppressWildcards PushDisplayGate> = emptySet(),
    private val lockStore: ConversationLockStore = InMemoryConversationLockStore(),
) {
    private val tapIntents = PushTapIntentFactory(context)

    private val enrichers: List<NotificationEnricher> =
        enrichers.sortedWith(compareBy<NotificationEnricher> { it.phase }.thenBy { it.javaClass.name })

    private val rendered = LinkedHashSet<String>()

    /** Blocking entry point for the FCM worker thread. */
    fun render(push: IncomingPush, addressee: BannerAddressee? = null) {
        runBlocking { renderNow(push, addressee) }
    }

    /**
     * `true` when a notification was posted. With an [addressee] (#21303), the banner belongs to ANOTHER saved account :
     * its own index and group (never merged with the active account's banner of the same conversation), the
     * addressee's name in the header, no action (it would act under the active session), and neither the active
     * account's open conversation nor its socket silences it.
     */
    suspend fun renderNow(received: IncomingPush, addressee: BannerAddressee? = null): Boolean {
        // A data push with nothing to show is a silent sync : the observers handle it.
        if ((received.notificationTitle ?: received.payload.title) == null && (received.notificationBody ?: received.payload.body) == null) return false
        val locks = lockStore.forAccount(addressee?.accountId ?: received.payload.recipientUserId)
        val isLocked = received.payload.conversationId?.let(locks::sealsContentOf) ?: false
        val incoming = if (isLocked) sealed(received) else received
        val payload = incoming.payload
        if (displayGates.any { gate -> !runCatching { gate.allows(incoming) }.getOrDefault(true) }) return false
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val ephemeral = (payload.ephemeralDuration ?: 0) > 0
        val notificationId = (CallAvailabilityContract.bannerKey(payload)?.hashCode() ?: MessageNotificationId.of(payload.type, payload.conversationId, payload.notificationId, ephemeral))
            .let { index -> addressee?.let { MessageNotificationId.forAccount(index, it.accountId) } ?: index }
        val correction = payload.isCorrection
        if (correction) {
            if (postedBanner(manager, notificationId) == null) return false
        } else if (!firstDelivery(payload.notificationId)) return false

        val deadline = environment.nowMillis() + DEADLINE_MILLIS
        val preferences = hydratedPreferences()
        val push = PushBannerText.apply(context, incoming, preferences)
        val title = push.notificationTitle ?: payload.title
        val body = push.notificationBody ?: payload.body
        val decision = PushDeliveryGate.decide(
            payload,
            PushDeliveryContext(
                appInForeground = environment.isAppInForeground(),
                socketConnected = addressee == null && environment.isSocketConnected(),
                activeConversationId = activeConversationStore.conversationId.value.takeIf { addressee == null },
                preferences = preferences,
                focus = FocusFilterSnapshot.fromInterruptionFilter(environment.interruptionFilter()),
                now = LocalDateTime.now(),
                isConversationProtected = isLocked,
            ),
        )
        val passive = decision is PushDelivery.Passive
        val playSound = when (decision) {
            PushDelivery.Suppress -> return false
            PushDelivery.Passive -> false
            is PushDelivery.Alert -> decision.playSound
        }

        val channelId = if (passive) {
            NotificationChannelIds.CHANNEL_SILENT
        } else {
            NotificationChannelIds.forPayload(payload)
        }
        val groupKey = PushGrouping.groupKey(payload, preferences)?.let { key -> addressee?.let { "$key:${it.accountId}" } ?: key }
        val badge = PushBadgePolicy.bannerCount(
            preferences,
            previous = postedBanner(manager, notificationId)?.number,
            addsMessage = !correction,
        )

        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_meeshy)
            .setContentTitle(title ?: DEFAULT_TITLE)
            .setContentText(body.orEmpty())
            .setAutoCancel(true)
            .setContentIntent(tapIntents.contentIntent(push.data, notificationId))
            .setDeleteIntent(tapIntents.deleteIntent(payload.notificationId, notificationId))
            .setPriority(if (passive) NotificationCompat.PRIORITY_LOW else NotificationCompat.PRIORITY_HIGH)
            // « Sons » coupé, livraison passive ou correction d'un message déjà vu ⇒ ni son ni vibration.
            .setSilent(!playSound || correction)
            .setOnlyAlertOnce(correction)
        builder.addExtras(traces(payload, addressee))

        val request = EnrichmentRequest(push, preferences, channelId, groupKey, badge, passive, deadline, notificationId)
        enrich(builder, request)
        addressee?.let { addressTo(builder, it) }

        val isProtectedSince = { !isLocked && payload.conversationId?.let(locks::sealsContentOf) == true }
        if (!posts(builder, notificationId, manager, payload, isProtectedSince)) return false
        interactions.emit(PushInteraction.Displayed(payload.notificationId))
        groupKey?.let { summaryNotifier.post(it, channelId) }
        return true
    }

    /** `false` : un code posé pendant la composition. La bannière qui nomme encore ce chat ne paraît pas, ou ne reste pas. */
    private fun posts(
        builder: NotificationCompat.Builder,
        notificationId: Int,
        manager: NotificationManager,
        payload: PushPayload,
        isProtectedSince: () -> Boolean,
    ): Boolean {
        if (isProtectedSince()) return false
        payload.replacesNotificationId?.let { manager.cancel(MessageNotificationId.forNotification(it)) }
        manager.notify(notificationId, builder.build())
        if (!isProtectedSince()) return true
        manager.cancel(notificationId)
        return false
    }

    /** Ce qui retrouve cette bannière plus tard : le fil qu'elle annonce, le chat dont elle parle, et le compte à qui elle est. */
    private fun traces(payload: PushPayload, addressee: BannerAddressee?): Bundle = Bundle().apply {
        ConversationBannerExtra.of(payload.type, payload.conversationId)
            ?.takeIf { addressee == null }
            ?.let { putString(ConversationBannerExtra.KEY, it) }
        payload.conversationId?.takeIf { it.isNotBlank() }?.let { putString(ConversationBannerExtra.ABOUT_KEY, it) }
        (addressee?.accountId ?: payload.recipientUserId)?.let { putString(ConversationBannerExtra.ACCOUNT_KEY, it) }
        putBoolean(ConversationBannerExtra.SEALED_KEY, PushConversationLockSeal.isSealed(payload))
    }

    /** La bannière d'un autre compte dit à qui elle s'adresse, et n'agit pour personne : son toucher ouvre ce compte. */
    private fun addressTo(builder: NotificationCompat.Builder, addressee: BannerAddressee) {
        builder.clearActions()
        builder.setSubText(context.getString(R.string.push_banner_addressee, addressee.name))
    }

    /**
     * La charge d'une conversation verrouillée est scellée AVANT toute lecture (iOS `NSEAttachmentPolicy`) — noms, texte,
     * avatar et média n'existent plus pour les étapes suivantes, qui ne rendent qu'un titre neutre et un libellé. Un verrou
     * illisible scelle (fail-closed) : mieux vaut une bannière muette qu'un secret en clair.
     */
    private fun sealed(push: IncomingPush): IncomingPush = IncomingPush.of(
        data = PushConversationLockSeal.seal(push.data),
        notificationTitle = context.getString(UiR.string.conversation_protected_name),
        notificationBody = context.getString(R.string.push_placeholder_locked),
        hasNotificationBlock = push.hasNotificationBlock,
    )

    private suspend fun enrich(builder: NotificationCompat.Builder, request: EnrichmentRequest) {
        for (enricher in enrichers) {
            val remaining = request.deadlineMillis - environment.nowMillis()
            if (remaining <= 0) {
                Timber.w("Push enrichment cut at the FCM deadline before %s", enricher.javaClass.name)
                return
            }
            try {
                withTimeoutOrNull(remaining) { enricher.enrich(builder, request) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                Timber.e(failure, "NotificationEnricher %s failed", enricher.javaClass.name)
            }
        }
    }

    private suspend fun hydratedPreferences(): UserNotificationPreferences {
        val persisted = try {
            withTimeoutOrNull(PREFERENCES_BUDGET_MILLIS) { preferencesStore.awaitHydrated() }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            Timber.w(failure, "Persisted notification preferences unreadable, using the live ones")
            null
        }
        return persisted ?: preferencesStore.preferences.value
    }

    private fun postedBanner(manager: NotificationManager, notificationId: Int): Notification? =
        runCatching { manager.activeNotifications }.getOrNull()
            ?.firstOrNull { it.id == notificationId && it.tag == null }
            ?.notification

    private fun firstDelivery(notificationId: String?): Boolean {
        if (notificationId == null) return true
        synchronized(rendered) {
            if (!rendered.add(notificationId)) return false
            if (rendered.size > DEDUP_CAPACITY) rendered.remove(rendered.first())
        }
        return true
    }

    internal companion object {
        /** FCM grants ~10 s to `onMessageReceived` ; the pipeline keeps a margin to post. */
        const val DEADLINE_MILLIS: Long = 8_000L
        const val PREFERENCES_BUDGET_MILLIS: Long = 1_000L
        const val DEDUP_CAPACITY: Int = 128
        const val DEFAULT_TITLE: String = "Meeshy"
    }
}
