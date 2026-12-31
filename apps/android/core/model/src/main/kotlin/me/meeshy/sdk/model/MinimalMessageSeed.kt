package me.meeshy.sdk.model

import me.meeshy.sdk.model.push.PushPayload

/**
 * La forme APPAUVRIE d'un message, quand l'appelant n'a rien de plus riche que les champs
 * d'un data-message FCM — miroir de `MessagePersistenceActor.IncomingMessageData` (iOS).
 *
 * Elle sert à ce qu'un message poussé conversation fermée soit déjà en base à l'ouverture, pas
 * à le décrire : elle ne s'insère que si la ligne est ABSENTE, n'écrase jamais un payload riche,
 * et le message servi la complète par [MessageMergePolicy] (pièces, expéditeur, citation…).
 */
data class MinimalMessageSeed(
    val id: String,
    val conversationId: String,
    val senderId: String?,
    val content: String,
    val createdAt: String?,
    val effectFlags: Int? = null,
    val originalLanguage: String? = null,
) {
    /** Le message minimal tel qu'il s'écrit en cache, avant que le message servi ne le complète. */
    fun toApiMessage(): ApiMessage = ApiMessage(
        id = id,
        conversationId = conversationId,
        senderId = senderId,
        content = content,
        originalLanguage = originalLanguage,
        createdAt = createdAt,
        effectFlags = effectFlags,
    )

    companion object {
        /** Seuls ces types portent un message neuf de fil (`NotificationTypeEnum`, passerelle). */
        private val MESSAGE_TYPES = setOf("new_message", "message_reply", "voicemail")

        /**
         * Vrai tant que rien n'a complété la ligne : une graine ne porte aucun EXPÉDITEUR servi, quel que soit le push
         * qui l'a semée, là où la passerelle joint le sien à tout message remis. Un message remis sans expéditeur
         * passe donc pour une graine : un accusé de trop, jamais un accusé perdu.
         */
        fun isStillSeed(message: ApiMessage): Boolean = message.sender == null

        /**
         * La ligne qu'une version antérieure a semée avec le texte de la BANNIÈRE (« Message texte ») à la place de celui du
         * message (#26920). Reconnue à sa forme entière : un texte, et rien d'autre que ce qu'une graine portait, sans langue
         * d'origine. Une graine d'aujourd'hui a sa langue, un message servi son expéditeur, une ligne touchée par le direct sa trace.
         */
        fun holdsBannerText(message: ApiMessage): Boolean = message.content.isNotBlank() &&
            message == MinimalMessageSeed(
                id = message.id,
                conversationId = message.conversationId,
                senderId = message.senderId,
                content = message.content,
                createdAt = message.createdAt,
                effectFlags = message.effectFlags,
            ).toApiMessage()

        /**
         * La graine d'un push, ou `null` quand il ne porte pas le texte d'un message neuf identifiable.
         *
         * Le texte est celui du MESSAGE ([PushPayload.content]), jamais celui de la bannière ([PushPayload.body]), qui n'en dit
         * que la longueur ou la nature des pièces (#14309). Sans lui (média seul, aperçus coupés, texte trop long, message
         * protégé), rien ne s'écrit : le message entier que le même push fait rapatrier entre directement, là où une ligne sans
         * texte montrerait une bulle vide. Fail-closed : une protection déclarée l'emporte sur un texte qui voyagerait à tort.
         *
         * Sans expéditeur, rien non plus : c'est la garde que la passerelle oppose à la correction d'une notification déjà
         * annoncée (`reproducedNotificationPush.ts`), et celle de `prePersistedMessagePlan` (iOS). Ni sans date : la ligne se
         * rangerait en 1970, tout en haut du fil.
         */
        fun fromPush(payload: PushPayload): MinimalMessageSeed? {
            if (payload.type !in MESSAGE_TYPES || !payload.mediaMayTravel) return null
            return MinimalMessageSeed(
                id = payload.messageId ?: return null,
                conversationId = payload.conversationId ?: return null,
                senderId = payload.senderId ?: return null,
                content = payload.content?.takeIf(String::isNotBlank) ?: return null,
                createdAt = payload.createdAt ?: return null,
                effectFlags = payload.effectFlags,
                originalLanguage = payload.originalLanguage,
            )
        }
    }
}
