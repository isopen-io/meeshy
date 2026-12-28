package me.meeshy.core.e2ee.content

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.ContentOrigin

/**
 * Ce que libsignal chiffre (spec § 4.2) : pas le texte nu, une structure versionnée. Miroir à l'octet près de
 * `E2EEContent` (`packages/MeeshySDK/Sources/MeeshyE2EE/E2EEContent.swift`) : mêmes clés, même JSON canonique (clés
 * triées, aucun champ absent écrit). Ce qui part À CÔTÉ du corps et dit quelque chose du contenu (langue détectée,
 * message cité) voyage DEDANS, jamais en champ libre du message (#12526).
 *
 * Les propriétés sont déclarées dans l'ordre alphabétique de leurs clés : c'est l'ordre dans lequel
 * `kotlinx.serialization` les écrit, donc le `sortedKeys` de l'encodeur Swift.
 *
 * Les pièces jointes ([attachments], #13047) et le lieu fixe ([location], #12526) sont des clés facultatives de la VERSION 1 :
 * un appareil déjà publié acquitte puis perd une version qu'il ne lit pas (#13048), alors qu'il ignore une clé inconnue. [text]
 * est alors un repli OBLIGATOIRE qui dit à ce lecteur ce qu'il ne montre pas, et [caption] porte ce que l'auteur a écrit. Ce
 * qui s'affiche se lit par [displayText], jamais par [text].
 */
@Serializable
public data class E2eeContent(
    /** Les pièces chiffrées sur l'appareil ; absent d'un contenu sans pièce, jamais une liste vide. */
    val attachments: List<E2eeAttachmentPointer>? = null,
    /** L'appareil auteur, posé par le scelleur (#12976). Absent chez un client plus ancien. */
    val authorDeviceId: Int? = null,
    val authorUserId: String? = null,
    /** Le texte de l'auteur, quand le contenu porte des pièces ou un lieu ; absent s'il n'a rien écrit. */
    val caption: String? = null,
    /** L'identifiant client du message, DANS le chiffré : libsignal ne lie pas le chiffré au message que le serveur lui associe. */
    val clientMessageId: String? = null,
    /** La conversation, DANS le chiffré : un serveur compromis ne range pas un message dans une autre conversation. */
    val conversationId: String? = null,
    val language: String? = null,
    /** Le lieu fixe, DANS le chiffré ; jamais à côté. */
    val location: E2eeSealedPlace? = null,
    /**
     * L'origine du texte déclarée par l'auteur (D8, #22890), DANS le chiffré : `suggested` n'existe en conversation chiffrée
     * de bout en bout que là, jamais en clair à côté. Lue tolérante : une origine que l'auteur ne peut pas déclarer tombe.
     */
    val origin: String? = null,
    val replyTo: String? = null,
    /** L'instant de composition, en millisecondes depuis 1970. */
    val sentAt: Long,
    /** La story ou l'humeur à laquelle ce message répond (#26120), lue tolérante ; elle l'emporte sur celle que le serveur annonce. */
    val storyReplyTo: String? = null,
    val text: String? = null,
    /** Requise à la lecture, comme chez iOS : un objet sans `v` n'est pas un contenu. */
    @SerialName("v") val version: Int,
) {
    /** Le même contenu, signé de son auteur avant d'être chiffré. */
    public fun authoredBy(userId: String, deviceId: Int): E2eeContent = copy(authorUserId = userId, authorDeviceId = deviceId)

    /** L'auteur porté dans le chiffré est-il l'expéditeur annoncé ? Un contenu sans auteur (client plus ancien) n'en dit rien. */
    public fun isAuthoredBy(userId: String, deviceId: Int): Boolean {
        if (authorUserId == null || authorDeviceId == null) return authorUserId == null && authorDeviceId == null
        return authorUserId == userId && authorDeviceId == deviceId
    }

    /** Un contenu qui ne nomme pas sa conversation ne se range nulle part. */
    public fun belongsTo(conversationId: String): Boolean = this.conversationId == conversationId

    /** Ce que ce contenu porte à côté du texte et que cet appareil sait lire : des pièces, ou un lieu. */
    public val carriesPieces: Boolean get() = attachments != null || location != null

    /** Le texte à AFFICHER : la légende d'un contenu dont on montre les pièces ou le lieu, sinon le texte (repli compris). */
    public val displayText: String? get() = if (carriesPieces) caption else text

    /** Le même contenu, l'auteur ayant réécrit son texte : la légende change, le repli des anciens lecteurs reste. */
    public fun rewritten(text: String): E2eeContent = if (carriesPieces) copy(caption = text) else copy(text = text)

    /**
     * JSON canonique, UTF-8. Refuse d'écrire ce qu'un lecteur ferait tomber, ou des pièces et un lieu sans leur texte de
     * repli : un lecteur antérieur, qui les ignore, n'afficherait qu'une bulle vide.
     */
    public fun encoded(): ByteArray {
        requireWritable()
        return encodedUnchecked()
    }

    private fun requireWritable() {
        require(caption == null || carriesPieces) { "a caption accompanies attachments or a place" }
        require(attachments == null || attachments.isNotEmpty()) { "attachments are absent, never empty" }
        require(!carriesPieces || !text.isNullOrBlank()) { "attachments and places carry a fallback text for older readers" }
        require(location == null || location.isWithinContract) { "place outside the sealed contract" }
        require(origin == null || ContentOrigin.fromDeclaredWire(origin) != null) { "origin outside the sealed contract" }
        attachments.orEmpty().flatMap { listOfNotNull(it.key, it.digest, it.thumbnail?.key, it.thumbnail?.digest) }
            .forEach { require(isStandardBase64(it)) { "attachment key or digest outside the sealed contract" } }
    }

    private fun encodedUnchecked(): ByteArray = canonicalJson.encodeToString(serializer(), this).toByteArray(Charsets.UTF_8)

    public companion object {
        public const val CURRENT_VERSION: Int = 1

        /** Un contenu de la version courante, à sceller. */
        public fun compose(
            text: String?,
            language: String?,
            replyTo: String?,
            conversationId: String?,
            clientMessageId: String?,
            sentAtMillis: Long,
            attachments: List<E2eeAttachmentPointer> = emptyList(),
            caption: String? = null,
            origin: ContentOrigin? = null,
        ): E2eeContent = E2eeContent(
            attachments = attachments.takeIf { it.isNotEmpty() },
            caption = caption?.takeIf { attachments.isNotEmpty() && it.isNotBlank() },
            clientMessageId = clientMessageId,
            conversationId = conversationId,
            language = language,
            origin = origin?.declaredWire,
            replyTo = replyTo,
            sentAt = sentAtMillis,
            text = text,
            version = CURRENT_VERSION,
        )

        /**
         * Lit un contenu par la lecture STRICTE du contrat commun ([E2eePlaintextReader], #18944) et refuse une version que
         * cet appareil ne sait pas lire : un message d'une version future ne s'affiche jamais à moitié.
         */
        public fun decoded(bytes: ByteArray): E2eeContent = when (val reading = E2eePlaintextReader.read(bytes)) {
            is E2eeOpening.Message -> reading.content
            is E2eeOpening.FutureVersion -> throw E2eeContentException.UnsupportedVersion(reading.version.toInt())
            else -> throw E2eeContentException.Malformed(IllegalArgumentException("e2ee content unreadable"))
        }
    }
}

/** Les refus d'un contenu déchiffré : ils JUGENT l'enveloppe (verdict), jamais « pas maintenant ». */
public sealed class E2eeContentException(message: String, cause: Throwable? = null) : Exception(message, cause) {
    public class UnsupportedVersion(public val version: Int) : E2eeContentException("unsupported content version $version")
    public class Malformed(cause: Throwable) : E2eeContentException("malformed content", cause)

    /** Le serveur présente ce chiffré dans une autre conversation que la sienne. */
    public class Misattributed : E2eeContentException("content belongs to another conversation")

    /** Le serveur présente ce chiffré sous un autre expéditeur que son auteur. */
    public class MisattributedAuthor : E2eeContentException("content authored by another device")
}

/** L'encodeur canonique : aucun champ nul écrit, aucune valeur par défaut omise (`v` s'écrit toujours). */
internal val canonicalJson: Json = Json {
    explicitNulls = false
    encodeDefaults = true
}
