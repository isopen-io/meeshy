package me.meeshy.app.chat

import me.meeshy.sdk.conversation.LocalMessage
import me.meeshy.sdk.lang.LanguageCodeNormalizer
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.isAudio
import me.meeshy.sdk.model.ApiTextTranslation
import me.meeshy.sdk.model.ObjectIdGuard
import me.meeshy.sdk.model.translation.DeviceTranslationEligibility
import me.meeshy.sdk.model.translation.ServerTranslationAdmission
import me.meeshy.sdk.translation.TranslationOffer
import me.meeshy.sdk.translation.TranslationUnderWay

/**
 * **Qui a le droit de traduire un message de ce fil (#26314)** : l'appareil quand il sait, Meeshy quand le serveur a le droit
 * de lire, personne sinon. Fail-closed en conversation chiffrée de bout en bout (#11214). Jumeau de `MessageTranslationDesk.swift`.
 */
internal data class ChatTranslationAccess(
    val encryptionMode: String? = null,
    /** Le fil MONTRE un message scellé, même servi sans mode. */
    val isEndToEnd: Boolean = false,
    /** Un compte est connecté : lui seul peut demander à Meeshy. */
    val isAccount: Boolean = false,
    /** Langue d'origine → les langues que l'appareil traduit tout de suite, sans rien télécharger. */
    val deviceTargets: Map<String, Set<String>> = emptyMap(),
) {
    fun mayTranslate(message: ApiMessage, language: String): Boolean =
        DeviceTranslationEligibility.isUnprotected(message) &&
            (message.content.isNotBlank() || message.attachments.any { it.isAudio }) &&
            (serverReads(message) || deviceTranslates(message, language))

    fun serverReads(message: ApiMessage): Boolean =
        isAccount && !isEndToEnd && !ObjectIdGuard.isLocalId(message.id) && ServerTranslationAdmission.admits(message, encryptionMode)

    fun deviceTranslates(message: ApiMessage, language: String): Boolean {
        val source = message.originalLanguage?.let(LanguageCodeNormalizer::normalizeForDedup) ?: return false
        return message.content.isNotBlank() && LanguageCodeNormalizer.normalizeForDedup(language) in deviceTargets[source].orEmpty() &&
            (serverReads(message) || !DeviceTranslationEligibility.looksLikeCiphertext(message.content))
    }
}

/** **Ce que la personne lit dans ce fil** : ses choix, ce qui est en route, et ce qu'elle peut faire traduire. */
internal data class ChatReading(
    /** Message → la langue choisie ; sa langue d'origine vaut « l'original ». */
    val choices: Map<String, String> = emptyMap(),
    val underWay: Map<String, TranslationUnderWay> = emptyMap(),
    /** Les textes traduits sur l'appareil que le serveur n'a pas le droit de lire : en mémoire, jamais rangés. */
    val deviceTexts: Map<String, Map<String, String>> = emptyMap(),
    /** `null` : aucun geste de traduction. */
    val offer: TranslationOffer? = null,
    val access: ChatTranslationAccess = ChatTranslationAccess(),
) {
    fun offerFor(message: ApiMessage): TranslationOffer? {
        val news = underWay[message.id]
        return offer?.copy(
            canRequest = access.mayTranslate(message, offer.interfaceLanguage),
            requests = news?.requests?.filter { it.speaksOfText(message.editedAt) }.orEmpty(),
            isOnline = news?.isOnline ?: true,
        )
    }

    fun read(local: LocalMessage): LocalMessage {
        val texts = deviceTexts[local.message.id] ?: return local
        return local.copy(message = read(local.message, texts))
    }

    fun read(message: ApiMessage): ApiMessage = deviceTexts[message.id]?.let { read(message, it) } ?: message

    private fun read(message: ApiMessage, texts: Map<String, String>): ApiMessage = message.copy(
        translations = message.translations + texts.map { (language, text) ->
            ApiTextTranslation(targetLanguage = language, translatedContent = text, sourceLanguage = message.originalLanguage.orEmpty())
        },
    )
}
