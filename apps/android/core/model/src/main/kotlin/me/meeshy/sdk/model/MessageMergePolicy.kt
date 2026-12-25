package me.meeshy.sdk.model

import me.meeshy.sdk.model.sync.ServedEdit

/**
 * Les mutations locales encore dans l'outbox, par identifiant de message — miroir de
 * `APIMessageUpsert.PendingMutations` (iOS). Un instantané serveur ne doit annuler ni une
 * édition, ni une suppression, ni une réaction, ni un épinglage qui n'ont pas encore atteint
 * la passerelle : il les ignorerait, et la bulle reviendrait en arrière sous les yeux du lecteur.
 */
data class PendingMessageMutations(
    val edits: Set<String> = emptySet(),
    val deletes: Set<String> = emptySet(),
    val reactions: Set<String> = emptySet(),
    val pins: Set<String> = emptySet(),
) {
    /** Les gardes qui s'appliquent au message [messageId]. */
    fun guardsFor(messageId: String): MessageMergeGuards = MessageMergeGuards(
        pendingEdit = messageId in edits,
        pendingDelete = messageId in deletes,
        pendingReaction = messageId in reactions,
        pendingPin = messageId in pins,
    )

    companion object {
        val NONE: PendingMessageMutations = PendingMessageMutations()
    }
}

/** Ce que la fusion doit protéger sur UN message (miroir de `APIMessageUpsert.MergeGuards`). */
data class MessageMergeGuards(
    val pendingEdit: Boolean = false,
    val pendingDelete: Boolean = false,
    val pendingReaction: Boolean = false,
    val pendingPin: Boolean = false,
    /**
     * La conversation est apprise chiffrée de bout en bout : les réactions et l'épingle de TOUTES ses lignes, celles écrites
     * avant l'activation comprises, voyagent en signaux (#24343, iso iOS `MergeGuards.signalsAreLocal`).
     */
    val signalsAreLocal: Boolean = false,
)

/**
 * Le message fusionné et le fait qu'il diffère de la copie locale : `false` ⇒ aucune écriture. [disavowed] : la fusion a
 * tenu à l'écart des réactions ou un épinglage que la charge servait ([MessageMergePolicy.mergeOverFlightWrite]).
 */
data class MessageMergeOutcome(
    val message: ApiMessage,
    val changed: Boolean,
    val disavowed: Boolean = false,
)

/**
 * Fusion CHAMP PAR CHAMP d'un message servi (REST, socket, notification) dans la copie déjà en
 * cache — miroir de `APIMessageUpsert+Merge.swift` et de `upsertMutatedFieldsEqual` (iOS).
 *
 * Trois lois, qui rendent la fusion idempotente (`merge(x, x)` rend `x`, `changed = false`) et
 * indépendante de l'ordre d'arrivée des trois canaux :
 *  1. **Rien ne régresse** : une édition plus ancienne (`editedAt`) ne remplace jamais une plus
 *     récente ; les compteurs de remise et de lecture ne descendent jamais ; une suppression,
 *     une vue unique ouverte, une échéance d'éphémère ne s'effacent jamais.
 *  2. **Un canal allégé n'efface pas un canal riche** : l'écho socket et la charge minimale d'une
 *     notification omettent des blocs (expéditeur, citation, pièces, lieu, métadonnées…) ; un bloc
 *     absent de la charge reçue garde la valeur en cache au lieu de la vider. Une seule exception : la citation
 *     dont la charge dit qu'il n'y a plus rien à montrer ([ApiMessage.quoteWithdrawn], #26334). Nommer le message cité sans le
 *     montrer ne le dit pas : la recherche et une trame rejouée le font aussi.
 *  3. **L'outbox a le dernier mot** tant qu'elle n'a pas livré : édition, suppression, réaction et
 *     épinglage en file gardent leur valeur locale ([MessageMergeGuards]).
 *  4. **Une vue unique ouverte par ce lecteur reste scellée** : dès que le fusionné est une vue unique et
 *     porte `consumedByMe` (gardé du cache ou servi), il sort par [ConversationEventDeltas.sealedIfOpened] — une page partie
 *     avant l'ouverture ne remet rien du contenu, et un cache rempli avant une ouverture faite ailleurs
 *     ne survit pas à la page qui la sert (iso iOS `APIMessageUpsert+Merge`, #15897).
 *
 * Restent faisant autorité dans la charge servie, parce qu'ils se vident légitimement : le
 * résumé des réactions et l'épinglage (hors garde). La garde vaut aussi pour une ligne qu'une autre
 * écriture a touchée pendant le vol d'une page ([mergeOverFlightWrite], #18915).
 */
object MessageMergePolicy {

    /** Fusionne [incoming] dans [existing] sous [guards]. */
    fun merge(
        existing: ApiMessage,
        incoming: ApiMessage,
        guards: MessageMergeGuards = MessageMergeGuards(),
    ): MessageMergeOutcome {
        val kept = if (guards.signalsAreLocal || signalsAreLocal(existing, incoming)) guards.copy(pendingReaction = true, pendingPin = true) else guards
        var next = incoming
        next = mergedEdit(next, existing, incoming, guards)
        next = mergedDeletion(next, existing, incoming, guards)
        next = mergedReceipts(next, existing, incoming)
        next = mergedReactions(next, existing, kept)
        next = mergedPin(next, existing, kept)
        next = mergedLightFields(next, existing, incoming)
        next = mergedLifetime(next, existing, incoming)
        next = next.copy(attachments = mergedAttachments(existing.attachments, incoming.attachments))
        next = ConversationEventDeltas.sealedIfOpened(next, openedHere = false)
        return MessageMergeOutcome(message = next, changed = next != existing)
    }

    /**
     * Un message chiffré de bout en bout : ses réactions et son épinglage voyagent en signaux chiffrés (#13142), la passerelle
     * n'en sait rien. Une page servie ne les efface donc jamais (iso iOS `MergeGuards.signalsAreLocal`).
     */
    private fun signalsAreLocal(existing: ApiMessage, incoming: ApiMessage): Boolean =
        EndToEndRegime.sealsRow(existing) || EndToEndRegime.sealsRow(incoming)

    /**
     * #18915 — [merge] d'une page servie dans une ligne qu'une AUTRE écriture a touchée pendant le vol de cette page (une
     * réaction, un épinglage arrivés par la socket) : la page a été bâtie avant, la ligne garde donc ses réactions et son
     * épinglage, les deux champs que la charge servie a sinon autorité à vider. [MessageMergeOutcome.disavowed] dit si
     * la page en servait d'autres : elle ne décrit alors plus la ligne, et son validateur ne doit pas la confirmer (un 304
     * figerait pour de bon les valeurs gardées).
     */
    fun mergeOverFlightWrite(
        existing: ApiMessage,
        incoming: ApiMessage,
        guards: MessageMergeGuards = MessageMergeGuards(),
    ): MessageMergeOutcome {
        val kept = merge(existing, incoming, guards.copy(pendingReaction = true, pendingPin = true))
        return kept.copy(disavowed = kept.message != merge(existing, incoming, guards).message)
    }

    /**
     * Une édition plus récente déjà en cache, ou une édition encore en file, garde le texte, ses
     * traductions et son horodatage. Sinon le texte servi l'emporte, et ses traductions s'unissent
     * aux traductions arrivées par la socket (la charge servie gagne langue par langue).
     */
    private fun mergedEdit(
        next: ApiMessage,
        existing: ApiMessage,
        incoming: ApiMessage,
        guards: MessageMergeGuards,
    ): ApiMessage {
        if (guards.pendingEdit || guards.pendingDelete || isOlderEdit(incoming, existing)) {
            return next.copy(
                content = existing.content,
                isEdited = existing.isEdited,
                editedAt = existing.editedAt,
                translations = existing.translations,
            )
        }
        val sameRevision = incoming.editedAt == existing.editedAt && incoming.content == existing.content
        val translations = if (sameRevision) {
            unionTranslations(incoming.translations, existing.translations)
        } else {
            incoming.translations
        }
        return next.copy(isEdited = incoming.isEdited || (sameRevision && existing.isEdited), translations = translations)
    }

    /** `true` quand la charge reçue porte une révision antérieure à celle en cache ([ServedEdit.revisionIso]). */
    private fun isOlderEdit(incoming: ApiMessage, existing: ApiMessage): Boolean {
        val held = isoToEpochMillisOrNull(ServedEdit.revisionIso(existing)) ?: return false
        val served = isoToEpochMillisOrNull(ServedEdit.revisionIso(incoming)) ?: return true
        return served < held
    }

    /** Une ligne que la passerelle complète sur place : sa révision la plus récente apporte tout son sens. */
    private fun isStaleRewrite(incoming: ApiMessage, existing: ApiMessage): Boolean =
        ServedEdit.isCompletedInPlace(existing) && isOlderEdit(incoming, existing)

    /**
     * Gravée à l'envoi, une durée de vie ne se perd pas, ni l'échéance commune une fois servie (#26334). Une ligne
     * réécrite par la passerelle suit au contraire le réglage du moment, retiré compris.
     */
    private fun mergedLifetime(next: ApiMessage, existing: ApiMessage, incoming: ApiMessage): ApiMessage {
        if (isStaleRewrite(incoming, existing)) {
            return next.copy(lifetimeSeconds = existing.lifetimeSeconds, lifetimeEndsAt = existing.lifetimeEndsAt)
        }
        if (ServedEdit.isRewritten(existing, incoming)) return next
        return next.copy(
            lifetimeSeconds = incoming.lifetimeSeconds ?: existing.lifetimeSeconds,
            lifetimeEndsAt = incoming.lifetimeEndsAt ?: existing.lifetimeEndsAt,
        )
    }

    private fun unionTranslations(
        served: List<ApiTextTranslation>,
        cached: List<ApiTextTranslation>,
    ): List<ApiTextTranslation> {
        if (cached.isEmpty()) return served
        val servedLanguages = served.map { it.targetLanguage.lowercase() }.toSet()
        return served + cached.filter { it.targetLanguage.lowercase() !in servedLanguages }
    }

    /** Une suppression ne s'annule jamais ; une suppression en file garde la pierre tombale locale. */
    private fun mergedDeletion(
        next: ApiMessage,
        existing: ApiMessage,
        incoming: ApiMessage,
        guards: MessageMergeGuards,
    ): ApiMessage {
        val deletedAt = if (guards.pendingDelete) {
            existing.deletedAt ?: incoming.deletedAt
        } else {
            incoming.deletedAt ?: existing.deletedAt
        }
        if (deletedAt == null) return next
        if (incoming.deletedAt != null && !guards.pendingDelete) return next.copy(deletedAt = deletedAt)
        // La pierre tombale locale l'emporte sur une charge qui l'ignore encore : ni texte ni
        // traduction ne ressuscitent (la rétention est un invariant de sécurité).
        return next.copy(deletedAt = deletedAt, content = existing.content, translations = existing.translations)
    }

    /** Remise et lecture : jamais en arrière, quel que soit le canal le plus lent. */
    private fun mergedReceipts(next: ApiMessage, existing: ApiMessage, incoming: ApiMessage): ApiMessage {
        val counters = ReceiptMergePolicy.merged(ReceiptMergePolicy.countersOf(existing), ReceiptMergePolicy.countersOf(incoming))
        return ReceiptMergePolicy.withCounters(next, counters).copy(
            viewOnceCount = maxOf(existing.viewOnceCount, incoming.viewOnceCount),
            consumedByMe = if (existing.consumedByMe == true) true else incoming.consumedByMe ?: existing.consumedByMe,
        )
    }

    private fun mergedReactions(next: ApiMessage, existing: ApiMessage, guards: MessageMergeGuards): ApiMessage =
        if (!guards.pendingReaction) {
            next.copy(reactionRows = ReactionLedger.reconciled(next.reactionRows ?: existing.reactionRows, next.reactionSummary, null))
        } else {
            next.copy(
                reactionRows = existing.reactionRows,
                reactionSummary = existing.reactionSummary,
                currentUserReactions = existing.currentUserReactions,
                reactionCount = existing.reactionCount,
            )
        }

    private fun mergedPin(next: ApiMessage, existing: ApiMessage, guards: MessageMergeGuards): ApiMessage =
        if (!guards.pendingPin) next else next.copy(pinnedAt = existing.pinnedAt, pinnedBy = existing.pinnedBy)

    /** Les blocs qu'un canal allégé omet : absent de la charge ⇒ la valeur en cache reste. */
    private fun mergedLightFields(next: ApiMessage, existing: ApiMessage, incoming: ApiMessage): ApiMessage =
        next.copy(
            senderId = incoming.senderId ?: existing.senderId,
            sender = incoming.sender ?: existing.sender,
            messageType = if (incoming.messageType == DEFAULT_TYPE) existing.messageType else incoming.messageType,
            originalLanguage = incoming.originalLanguage ?: existing.originalLanguage,
            createdAt = incoming.createdAt ?: existing.createdAt,
            updatedAt = latestInstant(incoming.updatedAt, existing.updatedAt),
            replyToId = incoming.replyToId ?: existing.replyToId,
            replyTo = incoming.replyTo ?: existing.replyTo.takeUnless { incoming.quoteWithdrawn },
            quoteWithdrawn = false,
            storyReplyToId = incoming.storyReplyToId ?: existing.storyReplyToId,
            postReplyTo = incoming.postReplyTo ?: existing.postReplyTo,
            clientMessageId = incoming.clientMessageId ?: existing.clientMessageId,
            forwardedFromId = incoming.forwardedFromId ?: existing.forwardedFromId,
            forwardedFromConversationId = incoming.forwardedFromConversationId
                ?: existing.forwardedFromConversationId,
            forwardedFromConversation = incoming.forwardedFromConversation ?: existing.forwardedFromConversation,
            forwardedFrom = incoming.forwardedFrom ?: existing.forwardedFrom,
            effectFlags = incoming.effectFlags ?: existing.effectFlags,
            isBlurred = incoming.isBlurred ?: existing.isBlurred,
            isViewOnce = incoming.isViewOnce ?: existing.isViewOnce,
            expiresAt = incoming.expiresAt ?: existing.expiresAt,
            ephemeralDuration = incoming.ephemeralDuration ?: existing.ephemeralDuration,
            messageSource = incoming.messageSource ?: existing.messageSource,
            location = incoming.location ?: existing.location,
            sticker = incoming.sticker ?: existing.sticker,
            isEncrypted = incoming.isEncrypted ?: existing.isEncrypted,
            encryptionMode = incoming.encryptionMode ?: existing.encryptionMode,
            encryptedContent = incoming.encryptedContent ?: existing.encryptedContent,
            mentionedUsers = incoming.mentionedUsers ?: existing.mentionedUsers,
            metadata = newestOf(incoming, existing) { it.metadata },
            systemEvent = newestOf(incoming, existing) { it.systemEvent },
            trackingLinks = incoming.trackingLinks ?: existing.trackingLinks,
        )

    /** Ce que dit la révision la plus récente d'une ligne, ou l'autre quand un canal allégé l'a tu. */
    private fun <T : Any> newestOf(incoming: ApiMessage, existing: ApiMessage, field: (ApiMessage) -> T?): T? =
        if (isStaleRewrite(incoming, existing)) field(existing) ?: field(incoming) else field(incoming) ?: field(existing)

    /**
     * Les pièces servies l'emportent ; une charge sans pièce garde celles du cache. Une pièce servie
     * sans adresse (fichier ou vignette) reprend l'adresse locale de sa jumelle en cache — le chemin
     * du fichier que l'envoi optimiste a posé — par identifiant, sinon par rang à nombre égal. Une page servie AVANT
     * Whisper ne retire jamais la transcription ni les pistes parlées que la jumelle porte déjà
     * ([AttachmentAudioMetadata.mergedAttachment], le serveur l'emportant quand il re-sert un texte).
     */
    private fun mergedAttachments(
        cached: List<ApiMessageAttachment>,
        served: List<ApiMessageAttachment>,
    ): List<ApiMessageAttachment> {
        if (served.isEmpty()) return cached
        if (cached.isEmpty()) return served
        val cachedById = cached.associateBy { it.id }
        return served.mapIndexed { index, attachment ->
            val twin = cachedById[attachment.id] ?: cached.getOrNull(index)?.takeIf { cached.size == served.size }
            if (twin == null) {
                attachment
            } else {
                AttachmentAudioMetadata.mergedAttachment(twin, attachment, forceOverwrite = true).copy(
                    fileUrl = attachment.fileUrl.takeUnless { it.isNullOrBlank() } ?: twin.fileUrl,
                    thumbnailUrl = attachment.thumbnailUrl.takeUnless { it.isNullOrBlank() } ?: twin.thumbnailUrl,
                )
            }
        }
    }

    private fun latestInstant(served: String?, cached: String?): String? {
        val servedMillis = isoToEpochMillisOrNull(served) ?: return cached ?: served
        val cachedMillis = isoToEpochMillisOrNull(cached) ?: return served
        return if (servedMillis >= cachedMillis) served else cached
    }

    private const val DEFAULT_TYPE = "text"
}
