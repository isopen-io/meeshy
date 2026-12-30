package me.meeshy.sdk.conversation

import androidx.room.withTransaction
import java.time.Instant
import javax.inject.Inject
import javax.inject.Singleton
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.dao.MessageDao
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.e2ee.PlaintextErasureLedger
import me.meeshy.sdk.mediahub.ConversationMediaHubIndex
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.AttachmentLiveDeltas
import me.meeshy.sdk.model.AttachmentReactionUpdateEvent
import me.meeshy.sdk.model.AttachmentReadyEvent
import me.meeshy.sdk.model.AttachmentStatusUpdatedEvent
import me.meeshy.sdk.model.ConversationEventDeltas
import me.meeshy.sdk.model.ConversationSocketEvent
import me.meeshy.sdk.model.ConversationVaultErasure
import me.meeshy.sdk.model.MessageAttachmentUpdatedEvent
import me.meeshy.sdk.model.MessageCitedPostWithdrawnEvent
import me.meeshy.sdk.model.MessageConsumedEvent
import me.meeshy.sdk.model.MessageCountdownStartedEvent
import me.meeshy.sdk.model.MessageHiddenForMeEvent
import me.meeshy.sdk.model.MessagePinChanged
import me.meeshy.sdk.model.PendingTombstone
import me.meeshy.sdk.model.MessageRemoved
import me.meeshy.sdk.model.MessageViewOncePurgedEvent
import me.meeshy.sdk.model.SealedCacheRetention
import me.meeshy.sdk.model.ServedSignalAdmission
import me.meeshy.sdk.model.SharedTranslationDeltas
import me.meeshy.sdk.model.translation.SharedTranslation
import me.meeshy.sdk.net.MeeshyApi

/**
 * Applique à Room, SANS appel réseau, les événements du fil qui modifient un message déjà en cache
 * (miroir des écritures `MessagePersistenceActor` déclenchées par `ConversationSocketHandler`, iOS) :
 * suppression, expiration, épingle, échéance servie, masquage personnel, consommation et purge d'une
 * vue unique, réactions d'une pièce, retrait du post cité, accusé de consommation d'une pièce
 * (`attachment-status:updated`), pièce modifiée ou prête (`message:attachment-updated`, `attachment:ready`) et
 * traduction partagée par un membre.
 *
 * La ligne est modifiée SUR PLACE (même clé, même rang) : la bulle ne saute pas. Une transformation
 * inerte ([ConversationEventDeltas] rend l'instance reçue) n'écrit rien, donc le fil ne recompose pas.
 * Les règles elles-mêmes vivent dans `:core:model` ; cette classe ne fait que lire, transformer, écrire.
 *
 * **Une annonce de la passerelle ne vide jamais le coffre E2EE** (#24341, iso iOS #13060) : [apply] MASQUE la ligne
 * (pierre tombale, retrait, scellement) et laisse le clair où il est — un masquage personnel annoncé ne retire pas même
 * la ligne scellée (#24493) ; seuls un signal chiffré jugé par
 * `E2eeSignalAuthority` ([applyAuthenticated]) et un geste de CET appareil ([expireLocally], [erasePlaintexts]) inscrivent
 * son effacement. Une épingle ou une réaction de pièce annoncée en clair n'atteint ni une ligne scellée, ni une ligne d'une
 * conversation apprise chiffrée. Modèle de menace :
 * serveur compromis, qui annoncerait une suppression pour détruire la seule copie d'un clair, ou fabriquerait une épingle.
 */
@Singleton
class MessageDeltaApplier internal constructor(
    private val database: MeeshyDatabase,
    private val updater: CachedMessageUpdater,
    private val clock: CacheClock,
    /** Les événements arrivés avant leur message (suppression, expiration) : gardés ici, rejoués par l'ingestion. */
    private val events: MessageEventBuffer? = null,
    /** Le clair E2EE d'un message parti s'inscrit dans la file durable qui vide le coffre (#14633, #14655). */
    private val erasures: PlaintextErasureLedger? = null,
    /** L'index des médias de la conversation : un message retiré ou expiré quitte TOUS les genres. */
    private val mediaIndex: ConversationMediaHubIndex? = null,
    /** Les conversations apprises chiffrées de bout en bout : leurs lignes, même écrites avant l'activation, sont scellées (#24493). */
    private val regime: EndToEndRegimeLedger? = null,
    /** Les fichiers des pièces d'un message parti quittent les caches de l'appareil (#26863). */
    files: DeletedAttachmentFilePurger = DeletedAttachmentFilePurger.None,
) {
    @Inject
    constructor(
        database: MeeshyDatabase,
        messageDao: MessageDao,
        clock: CacheClock,
        fence: me.meeshy.sdk.session.AccountFence?,
        events: MessageEventBuffer,
        erasures: PlaintextErasureLedger,
        mediaIndex: ConversationMediaHubIndex,
        regime: EndToEndRegimeLedger,
        files: DeletedAttachmentFilePurger,
    ) : this(database, CachedMessageUpdater(database, messageDao, fence), clock, events, erasures, mediaIndex, regime, files)

    private val tombstones = MessageTombstoneWriter(updater, null, events, mediaIndex)
    private val departed = DepartedMessageFiles(updater, files)

    /**
     * Applique [event] s'il est un delta local et rend `true` ; rend `false` pour un événement qui
     * n'est pas un delta de message (le consommateur le traite autrement). [viewerId] est l'utilisateur
     * courant : il départage l'échéance d'un éphémère (expéditeur ou destinataire) et la consommation
     * d'une vue unique (soi ou un autre).
     */
    suspend fun apply(event: ConversationSocketEvent, viewerId: String?): Boolean = applied(event, viewerId, authenticated = false)

    /**
     * [apply] pour un signal chiffré AUTHENTIFIÉ, ou un geste scellé de cet appareil que la passerelle a accepté (#14618) :
     * le clair du message parti quitte le coffre, une vue unique supprimée pour tous se dit supprimée, et l'épingle
     * atteint la ligne chiffrée.
     */
    internal suspend fun applyAuthenticated(event: ConversationSocketEvent, viewerId: String?): Boolean =
        applied(event, viewerId, authenticated = true)

    private suspend fun applied(event: ConversationSocketEvent, viewerId: String?, authenticated: Boolean): Boolean {
        when (event) {
            is MessageRemoved -> erasing(listOf(event.messageId), authenticated) { remove(event, sparingOpenedViewOnce = !authenticated) }
            is MessagePinChanged -> transform(event.messageId) { message ->
                if (authenticated || ServedSignalAdmission.applies(inSealedConversation(message), message)) pin(message, event) else message
            }
            is MessageCountdownStartedEvent -> transform(event.messageId) { message ->
                ConversationEventDeltas.servedDeadline(message, event.expiresAt, viewerIsSender = message.isFrom(viewerId))
            }
            is MessageHiddenForMeEvent -> hide(event, authenticated)
            is MessageConsumedEvent -> consumed(event, viewerId, authenticated)
            is MessageViewOncePurgedEvent -> erasing(listOf(event.messageId), authenticated) {
                transform(event.messageId) { ConversationEventDeltas.viewOncePurged(it) }
            }
            is MessageCitedPostWithdrawnEvent -> withdrawCitedPost(event)
            is AttachmentReactionUpdateEvent -> transform(event.messageId) { message ->
                if (authenticated || ServedSignalAdmission.applies(inSealedConversation(message), message)) pieceReaction(message, event, viewerId) else message
            }
            is AttachmentStatusUpdatedEvent -> transform(event.messageId) { AttachmentLiveDeltas.status(it, event, viewerId) }
            is MessageAttachmentUpdatedEvent -> enrich(event.messageId, event.conversationId, event.servedAttachmentId, event.attachment)
            is AttachmentReadyEvent -> readyPiece(event)
            else -> return false
        }
        return true
    }

    private fun inSealedConversation(message: ApiMessage): Boolean = regime?.isSealed(message.conversationId) == true

    /**
     * `message:hidden-for-me` n'est signé par personne : il retire une ligne en clair, jamais une ligne scellée ni une
     * ligne d'une conversation apprise chiffrée ([SealedCacheRetention]). Celles-là restent en cache avec leur clair au
     * coffre ; le magasin des masqués (`ReactionMarksApplier`) les sort du fil, et `message:restored-for-me` les y rend.
     */
    private suspend fun hide(event: MessageHiddenForMeEvent, authenticated: Boolean) {
        val origin = if (authenticated) ConversationVaultErasure.Origin.OWN_GESTURE else ConversationVaultErasure.Origin.SERVER_ANNOUNCEMENT
        val dropped = event.messages.filter { ref ->
            val row = updater.find(ref.messageId)
            val conversationSealed = regime?.isSealed(row?.conversationId ?: ref.conversationId) == true
            SealedCacheRetention.dropsRow(origin, conversationSealed, row)
        }.map { it.messageId }
        erasing(dropped, authenticated) { purge(dropped) }
    }

    /** Le résumé servi remplace le local ; « ma réaction » suit quand l'auteur est ce lecteur. */
    private fun pieceReaction(message: ApiMessage, event: AttachmentReactionUpdateEvent, viewerId: String?): ApiMessage =
        ConversationEventDeltas.attachmentReactions(
            message, event.attachmentId, event.reactionSummary,
            ownEmoji = event.emoji.takeIf { viewerId != null && event.userId == viewerId },
            ownAdding = !event.isRemoval,
        )

    /**
     * Réaction OPTIMISTE de ce lecteur sur une pièce ; [adding] opposé est son retour arrière. Rend
     * `false` (rien d'écrit) quand le message est inconnu ou encore une bulle locale non acquittée.
     */
    suspend fun toggleAttachmentReaction(messageId: String, attachmentId: String, emoji: String, adding: Boolean): Boolean =
        updater.update(messageId, requireSynced = true) { message ->
            ConversationEventDeltas.attachmentReactionToggled(message, attachmentId, emoji, adding)
        } != null

    /**
     * La traduction qu'un membre a PARTAGÉE (`message:translation-shared`) rejoint les traductions du message en cache :
     * l'enveloppe s'ouvre avec le texte de la ligne ([SharedTranslationDeltas]). [readerLanguages] est le prisme du lecteur
     * (rangs 1 à 4) ; sans message en cache, rien n'est écrit — la prochaine ouverture du fil la lira.
     */
    suspend fun mergeSharedTranslation(shared: SharedTranslation, readerLanguages: List<String>) {
        transform(shared.messageId) { SharedTranslationDeltas.merge(it, shared, readerLanguages) }
    }

    /** Le média prêt d'un MESSAGE (jamais celui d'un post) : même enrichissement que `message:attachment-updated`. */
    private suspend fun readyPiece(event: AttachmentReadyEvent) {
        if (!event.isMessageAttachment) return
        enrich(event.messageId.orEmpty(), event.conversationId.orEmpty(), event.attachmentId, event.servedAttachment(MeeshyApi.json))
    }

    private suspend fun enrich(messageId: String, conversationId: String, attachmentId: String?, piece: ApiMessageAttachment?) {
        if (attachmentId.isNullOrBlank() || piece == null) return
        transform(messageId) { AttachmentLiveDeltas.enriched(it, conversationId, attachmentId, piece) }
    }

    /** Chaque message du fil qui cite le post retiré devient « Story indisponible » (#7969, #13296), en une seule écriture. */
    private suspend fun withdrawCitedPost(event: MessageCitedPostWithdrawnEvent) {
        CitedPostWithdrawn(database, updater).apply(event.conversationId, event.postId)
    }

    private suspend fun transform(messageId: String, delta: (ApiMessage) -> ApiMessage) {
        updater.update(messageId, requireSynced = false, openedAt = clock.nowMillis(), transform = delta)
    }

    /**
     * Une suppression pour tous laisse une pierre tombale ; une expiration retire la ligne. [sparingOpenedViewOnce] tombe
     * pour une suppression AUTHENTIFIÉE : son auteur l'a voulue, la vue unique se dit « supprimée » comme sur iOS (#24343).
     */
    private suspend fun remove(event: MessageRemoved, sparingOpenedViewOnce: Boolean) {
        database.editRevisionDao().deleteForMessage(event.messageId)
        val deletedAt = event.deletedAt ?: nowIso()
        // Annoncée par le serveur, une vue unique ouverte garde son enveloppe (« déjà ouverte ») : il la détruit quand tous
        // l'ont ouverte, ce n'est pas une suppression pour qui la voit passer. Un message encore inconnu
        // garde sa pierre tombale, rejouée à l'arrivée de sa ligne ; une expiration retire la ligne.
        if (event.expired) {
            if (!purgeKnown(event.messageId)) {
                events?.rememberTombstone(event.messageId, PendingTombstone(deletedAt, sparingOpenedViewOnce = true, expired = true))
            }
        } else {
            tombstones.markDeleted(event.messageId, deletedAt, sparingOpenedViewOnce = sparingOpenedViewOnce)
        }
    }

    private suspend fun purgeKnown(messageId: String): Boolean {
        val known = updater.find(messageId) != null
        if (known) purge(listOf(messageId))
        return known
    }

    private fun pin(message: ApiMessage, event: MessagePinChanged): ApiMessage =
        if (event.pinned) {
            ConversationEventDeltas.pinned(message, event.pinnedAt ?: message.pinnedAt ?: nowIso(), event.pinnedBy ?: message.pinnedBy)
        } else {
            ConversationEventDeltas.pinned(message, null, null)
        }

    /**
     * La flamme-œil consommée par CE lecteur (#13995) : le même effet local qu'un `message:expired`
     * servi — la ligne quitte le cache, ses révisions avec elle.
     */
    suspend fun expireLocally(messageIds: List<String>) = erasing(messageIds, authenticated = true) { purge(messageIds) }

    /**
     * La vue unique que CE lecteur vient de refermer : son clair E2EE quitte le coffre sans attendre l'écho (#14633), et
     * la ligne Room se scelle comme à un `message:consumed` par soi (contenu, traductions, pièces vidés, #15897).
     */
    suspend fun erasePlaintexts(messageIds: List<String>) = erasing(messageIds, authenticated = true) {
        messageIds.forEach { id -> transform(id) { ConversationEventDeltas.sealedAsOpened(it) } }
    }

    /**
     * Une vue unique ouverte par CE lecteur (ici ou sur un autre de ses appareils) : la ligne se scelle. Son clair ne quitte
     * le coffre que si l'ouverture est authentifiée — le signal d'un de MES appareils, jamais l'annonce de la passerelle.
     */
    private suspend fun consumed(event: MessageConsumedEvent, viewerId: String?, authenticated: Boolean) {
        val openedByViewer = viewerId != null && (event.userId == viewerId || event.participantId == viewerId)
        val update: suspend () -> Unit = { transform(event.messageId) { ConversationEventDeltas.consumed(it, event, viewerId) } }
        if (openedByViewer) erasing(listOf(event.messageId), authenticated, update) else update()
    }

    /**
     * Inscrit l'effacement dans la file durable DANS la transaction de [change], et AVANT lui : une expiration retire la
     * ligne, et avec elle le `cid_` et l'auteur de mon envoi. Le coffre se vide ensuite pour le compte de la session
     * (`EndToEndPlaintextJanitor`), fil ouvert ou non, coffre verrouillé ou non. Sans [authenticated], rien ne s'inscrit :
     * [change] masque la ligne, le clair reste au coffre (#24341). Les fichiers des pièces retirées partent ensuite.
     */
    private suspend fun erasing(messageIds: List<String>, authenticated: Boolean, change: suspend () -> Unit) = departed.after(messageIds) {
        val ledger = erasures?.takeIf { authenticated } ?: return@after change()
        database.withTransaction {
            ledger.recordNamed(messageIds)
            change()
        }
    }

    /** Retire les lignes nommées (par l'une ou l'autre de leurs deux clés) et leurs traductions retenues, en une transaction. */
    private suspend fun purge(messageIds: List<String>) {
        if (messageIds.isEmpty()) return
        val ticket = updater.ticket()
        val known = if (mediaIndex == null) emptyList() else messageIds.mapNotNull { id -> updater.find(id)?.let { it.conversationId to id } }
        database.withTransaction { CachedMessageUpdater.purgeInTransaction(database, messageIds) }
        known.forEach { (conversationId, id) -> mediaIndex?.forgetMessage(conversationId, id, ticket) }
    }

    private fun ApiMessage.isFrom(userId: String?): Boolean =
        userId != null && (senderId ?: sender?.resolvedUserId) == userId

    private fun nowIso(): String = Instant.ofEpochMilli(clock.nowMillis()).toString()
}
