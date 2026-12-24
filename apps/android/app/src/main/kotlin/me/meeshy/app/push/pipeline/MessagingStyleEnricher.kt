package me.meeshy.app.push.pipeline

import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.graphics.drawable.IconCompat
import dagger.hilt.android.qualifiers.ApplicationContext
import me.meeshy.app.R
import me.meeshy.app.push.media.CircularAvatar
import me.meeshy.app.push.media.PushMediaFetcher
import me.meeshy.sdk.model.push.ConversationShortcutId
import me.meeshy.sdk.model.push.PushConversationLockSeal
import me.meeshy.sdk.model.push.PushNotificationActions
import me.meeshy.sdk.model.push.PushPresentationText
import javax.inject.Inject

/**
 * STYLE : la bannière d'un message de conversation dit QUI écrit, comme la NSE iOS
 * (`INSendMessageIntent`) — un `MessagingStyle` avec l'expéditeur, sa photo en rond, le nom de la
 * conversation pour un groupe, et l'historique des messages déjà posés dans ce fil (une
 * conversation = une bannière, [me.meeshy.app.push.MessageNotificationId]).
 *
 * Le TEXTE est celui que la passerelle a servi (Prisme résolu serveur, corps de la bannière) :
 * jamais recalculé ici. Un message PROTÉGÉ (éphémère, vue unique, flouté, chiffré) garde le
 * placeholder servi et ne télécharge pas la photo de l'expéditeur. Un média image garde sa grande image (phase MEDIA, plus tard).
 */
class MessagingStyleEnricher @Inject constructor(
    @ApplicationContext private val context: Context,
    private val fetcher: PushMediaFetcher,
) : NotificationEnricher {
    override val phase: EnrichmentPhase = EnrichmentPhase.STYLE

    override suspend fun enrich(builder: NotificationCompat.Builder, request: EnrichmentRequest) {
        if (!appliesTo(request)) return
        val payload = request.push.payload
        val text = request.push.notificationBody ?: payload.body ?: return
        val posted = postedConversation(request, text)
        val conversation = posted?.takeIf { payload.isCorrection }?.corrected(payload.messageId, text)
            ?: arrivingConversation(request, text, posted)
            ?: run {
                builder.setStyle(NotificationCompat.BigTextStyle().bigText(text))
                builder.addExtras(ConversationBanner.identities(listOf(payload.messageId)))
                return
            }
        conversation.applyTo(builder)
        ConversationShortcutId.of(payload.conversationId)?.let(builder::setShortcutId)
    }

    /**
     * La conversation d'un message qui ARRIVE : l'historique déjà posé puis ce message, sous l'expéditeur servi. Une
     * CORRECTION qui n'a rien à corriger n'empile aucun historique : son texte devient le seul message. `null` sans
     * expéditeur connu — la bannière se rend alors en texte simple.
     */
    private suspend fun arrivingConversation(request: EnrichmentRequest, text: String, posted: ConversationBanner?): ConversationBanner? {
        val payload = request.push.payload
        val servedName = PushNotificationActions.senderName(payload) ?: return null
        val showName = request.preferences.showSenderName
        val senderName = if (showName) servedName else context.getString(R.string.push_someone)
        val sender = Person.Builder()
            .setName(senderName)
            .setKey(if (showName) payload.senderId ?: servedName else "anonymous")
            .apply { if (showName) avatarOf(request)?.let(::setIcon) }
            .build()
        val fresh = BannerBubble(
            payload.messageId,
            NotificationCompat.MessagingStyle.Message(text, PushNotificationActions.timestampMillis(payload, System.currentTimeMillis()), sender),
        )
        val history = if (payload.isCorrection) emptyList() else posted?.bubbles.orEmpty().takeLast(ConversationBanner.MAX_HISTORY - 1)
        val isGroup = !payload.isDirectConversation
        val title = payload.conversationTitle
            ?.let { "${PushPresentationText.groupMarker(payload.conversationType)} $it".trim() }
            ?: request.push.notificationTitle
        return ConversationBanner(
            user = Person.Builder().setName(context.getString(R.string.push_message_you)).build(),
            title = title.takeIf { isGroup },
            isGroup = isGroup,
            bubbles = history + fresh,
        )
    }

    /**
     * La conversation déjà posée sous cet index. Sous le scellé d'un verrou PIN, seuls les messages identiques au libellé
     * survivent : une bannière posée AVANT le verrou porte du texte en clair qui ne doit pas être recopié.
     */
    private fun postedConversation(request: EnrichmentRequest, served: String): ConversationBanner? {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return null
        val previous = runCatching { manager.activeNotifications }.getOrNull()
            ?.firstOrNull { it.id == request.notificationId && it.tag == null }
            ?.notification ?: return null
        val conversation = ConversationBanner.of(previous) ?: return null
        if (!PushConversationLockSeal.isSealed(request.push.payload)) return conversation
        return conversation.copy(bubbles = conversation.bubbles.filter { it.message.text.toString() == served })
    }

    /** La photo de l'expéditeur ne voyage jamais avec un message protégé : seul son nom est dit, comme le titre servi. */
    private suspend fun avatarOf(request: EnrichmentRequest): IconCompat? {
        val payload = request.push.payload
        if (!payload.mediaMayTravel) return null
        val url = payload.senderAvatar ?: return null
        val budget = minOf(AVATAR_BUDGET_MILLIS, request.deadlineMillis - System.currentTimeMillis())
        val file = fetcher.fetch(url = url, mimeType = AVATAR_MIME, declaredSize = null, data = emptyMap(), budgetMillis = budget) ?: return null
        return try {
            CircularAvatar.decode(file)?.let(IconCompat::createWithBitmap)
        } finally {
            file.delete()
        }
    }

    companion object {
        private const val AVATAR_BUDGET_MILLIS = 2_500L
        private const val AVATAR_MIME = "image/jpeg"

        /**
         * Un message de conversation (texte servi + expéditeur connu) : le seul cas où le style de conversation vaut. Une
         * CORRECTION aussi, même sans expéditeur (la passerelle n'en sert pas) : elle réécrit la conversation déjà posée.
         */
        fun appliesTo(request: EnrichmentRequest): Boolean {
            val payload = request.push.payload
            return PushNotificationActions.isMessage(payload) &&
                (request.push.notificationBody ?: payload.body) != null &&
                (payload.isCorrection || PushNotificationActions.senderName(payload) != null)
        }
    }
}
