package me.meeshy.sdk.share

import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.share.OutgoingShare
import me.meeshy.sdk.model.share.ShareFailure

/**
 * **Ce que la passerelle ne peut pas recopier part de CET appareil** (#26305, D7 ; miroir de `ShareDeviceCopier`, iOS), sous
 * le régime de la destination. Chaque geste rend `null` quand le message est entré dans la file durable, ou la raison pour
 * laquelle rien n'est parti ; vers une conversation chiffrée, un échec n'est JAMAIS rattrapé en clair.
 */
public interface ShareDeviceSending {
    /** Une source chiffrée ouverte ici, vers une conversation que le serveur lit ([OutgoingShare.leavesFromDevice]). */
    public suspend fun copy(share: OutgoingShare, conversationId: String, sender: MeeshyUser, clientMessageId: String? = null): ShareFailure?

    /** N'importe quel message d'un partage, vers une conversation chiffrée de bout en bout. */
    public suspend fun seal(share: OutgoingShare, conversationId: String, sender: MeeshyUser, clientMessageId: String? = null): ShareFailure?

    /** Un texte et des fichiers reçus d'une autre application, en UN message chiffré. */
    public suspend fun sealIncoming(
        text: String,
        files: List<MediaUploadItem>,
        conversationId: String,
        sender: MeeshyUser,
        clientMessageId: String? = null,
    ): ShareFailure?

    public companion object {
        /** Sans E2EE : rien ne se copie ni ne se scelle, échec fermé. */
        public val None: ShareDeviceSending = object : ShareDeviceSending {
            override suspend fun copy(share: OutgoingShare, conversationId: String, sender: MeeshyUser, clientMessageId: String?) =
                ShareFailure.SEALED_SOURCE

            override suspend fun seal(share: OutgoingShare, conversationId: String, sender: MeeshyUser, clientMessageId: String?) =
                ShareFailure.SEALED_DESTINATION

            override suspend fun sealIncoming(
                text: String,
                files: List<MediaUploadItem>,
                conversationId: String,
                sender: MeeshyUser,
                clientMessageId: String?,
            ) = ShareFailure.SEALED_DESTINATION
        }
    }
}
