import Foundation
import Combine
import UIKit
import MeeshySDK
import MeeshyUI
import os

// Extrait de `ConversationViewModel.swift` (#4942, D-MAINT-01), qui portait
// 4 832 lignes — quatre fois le plafond DUR de 1 200 de la directive
// 2026-09-02, que `FileSizeBudgetGuardTests` mesure et qui interdit d'AJOUTER
// à un fichier hors budget. Un chantier de fluidité qui doit toucher le
// chargement, l'envoi et l'observation du magasin ne pouvait pas commencer
// avant : on extrait d'abord, on ajoute ensuite. Le découpage suit une
// RESPONSABILITÉ, jamais une tranche de lignes, et ne change AUCUN
// comportement — les corps sont déplacés à l'identique.
//
// `private` est de portée FICHIER en Swift : les membres de l'hôte que cette
// extension consomme se sont élargis en interne par la découpe, pas par un
// choix de visibilité. Les propriétés STOCKÉES restent chez l'hôte — une
// extension ne peut pas en déclarer.
//
// Responsabilité tenue ici : le PRISME LINGUISTIQUE côté conversation — le type
// `MessageTranslation`, l'extraction des traductions et des transcriptions des
// réponses REST, les demandes de traduction à la volée (texte et audio), la
// relance de transcription quand Whisper n'avait pas fini, et la RÉSOLUTION de
// la traduction préférée. Cette dernière garde sa règle intacte : aucune
// traduction ne matche le prisme ⇒ `nil` ⇒ on sert l'ORIGINAL, jamais
// `translations.first`.

// MARK: - Real-time Translation Type (text translations, not in SDK)

nonisolated struct MessageTranslation: Identifiable, Equatable, Sendable {
    let id: String
    let messageId: String
    let sourceLanguage: String
    let targetLanguage: String
    let translatedContent: String
    /// FACULTATIF — le fil ne garantit pas le modèle (audit iOS ↔ passerelle): une entrée de `Message.translations` écrite par une version
    /// antérieure n'en porte pas, et le schéma wire ne la déclare pas
    /// `nullable`, donc elle arrive absente. Aucune surface ne l'affiche ; la
    /// rendre obligatoire ne protégeait rien et coûtait la traduction entière.
    let translationModel: String?
    let confidenceScore: Double?
}

// MessageTranscription, MessageTranscriptionSegment, MessageTranslatedAudio
// are defined in MeeshySDK.TranscriptionModels — use those directly.

extension ConversationViewModel {

    // MARK: - Extract Text Translations from REST Responses

    func extractTextTranslations(from apiMessages: [APIMessage]) {
        let prism = MessageTranslationMerge.prism(of: preferredLanguages)
        absorbTranslations(apiMessages.compactMap { msg in
            guard let translations = msg.translations, !translations.isEmpty else { return nil }
            return (msg.id, MessageTranslationMerge.translations(from: translations, originalLanguage: msg.originalLanguage))
        }, prism: prism)
    }

    /// Fusionne un LOT de traductions et le publie d'une seule affectation (#24171) : une publication par
    /// message réveillait la liste autant de fois, et chacune vidait le cache de résolution du Prisme.
    func absorbTranslations(_ batch: [(messageId: String, translations: [MessageTranslation])], prism: Set<String>) {
        guard !batch.isEmpty else { return }
        let merged = MessageTranslationMerge.absorbing(batch, into: messageTranslations, prism: prism)
        guard merged != messageTranslations else { return }
        messageTranslations = merged
    }

    func hydrateTranslationsFromCache(messageIds: [String]? = nil) async {
        let msgIds = messageIds ?? messages.map(\.id)
        let prism = MessageTranslationMerge.prism(of: preferredLanguages)

        let cached = await translationSource.cached(for: msgIds)
        absorbTranslations(cached.map { ($0.key, MessageTranslationMerge.translations(from: $0.value)) }, prism: prism)

        let uncoveredIds = msgIds.filter { messageTranslations[$0] == nil || messageTranslations[$0]?.isEmpty == true }
        guard !uncoveredIds.isEmpty else { return }
        let persisted = await translationSource.persisted(for: uncoveredIds)
        absorbTranslations(persisted.map { ($0.key, MessageTranslationMerge.translations(from: $0.value, messageId: $0.key)) }, prism: prism)
    }

    /// Éviction des traductions d'un message dont le CONTENU vient de changer.
    ///
    /// Le gateway invalide les siennes à l'ÉCRITURE (`translations: null` posé
    /// dans le même `updateMany` que `content`) ; ceci en est le jumeau client.
    /// Une traduction d'un contenu périmé n'est pas une traduction.
    ///
    /// Les QUATRE caches tombent ensemble, et c'est le point : vider le seul
    /// dictionnaire en mémoire range le message parmi les « non couverts » de
    /// `hydrateTranslationsFromCache`, qui le RÉINJECTE depuis le
    /// CacheCoordinator puis depuis GRDB — le texte périmé survivrait alors au
    /// redémarrage. Pendant la fenêtre, l'ORIGINAL est servi (règle 1 du
    /// Prisme) jusqu'à la prochaine `translation:completed`, qui réalimente le
    /// dictionnaire langue par langue.
    ///
    /// La langue CHOISIE sur le message reste : elle ne porte aucun texte, et
    /// sans version servie l'original se montre.
    ///
    /// Les deux ESPACES D'IDS sont évincés : une bulle optimiste vit sous son
    /// `temp_…` pendant que les deux caches persistants sont déjà keyés par
    /// l'id SERVEUR (`pendingServerIds`), et l'édition est le seul chemin que
    /// l'utilisateur déclenche lui-même — sur SES messages, donc justement
    /// ceux qui portent un id temporaire. Inerte sur le chemin socket, où
    /// `serverId(for:)` rend l'id reçu.
    func invalidateTranslations(for messageId: String) {
        let resolved = serverId(for: messageId)
        messageTranslations.removeValue(forKey: messageId)
        translationResolutionCache.removeValue(forKey: messageId)
        if resolved != messageId {
            messageTranslations.removeValue(forKey: resolved)
            translationResolutionCache.removeValue(forKey: resolved)
        }
        let source = translationSource
        let ids = resolved == messageId ? [messageId] : [messageId, resolved]
        Task { await source.purge(ids: ids) }
    }

    // MARK: - Résolution du Prisme (traduction préférée)

    func preferredTranslation(for messageId: String) -> MessageTranslation? {
        if let chosen = chosenTranslation(for: messageId) { return chosen }
        if cachedRevisionForTranslation != preferredLanguageRevision {
            translationResolutionCache.removeAll()
            cachedRevisionForTranslation = preferredLanguageRevision
        }
        // #9191 — le prisme se lit AVANT le cache : un profil arrivé après une
        // première résolution (connexion neuve) change le prisme, et la lecture
        // de `preferredLanguages` vide alors les résolutions faites sans lui.
        let readerPrism = displayedLanguages
        switch translationResolutionCache[messageId] {
        case .some(let cached):
            return cached
        case .none:
            break
        }
        guard case let translations = startupDependencies.encryptedEra.servedTranslations(for: messageId, in: self), !translations.isEmpty else {
            translationResolutionCache.updateValue(nil, forKey: messageId)
            return nil
        }

        // #8896 — la langue d'origine se lit sur le message de la fenêtre. Un
        // message pas encore entré dans `messages` (rendu depuis le magasin
        // avant le miroir) n'en a pas : elle se lit alors sur les traductions,
        // et la résolution reste PROVISOIRE — jamais mise en cache, sinon le
        // rang 2 servi trop tôt collait à la bulle (le `didSet` de `messages`
        // ne vide pas ce cache).
        let windowOrigin = messageIndex(for: messageId)
            .map { messages[$0].originalLanguage.lowercased() }
        let originalLang = windowOrigin ?? PrismTranslationLaw.translatedFromLanguage(of: translations)
        let resolved = PrismTranslationLaw.prismTranslation(
            in: translations, originalLanguage: originalLang, preferredLanguages: readerPrism
        )
        if windowOrigin != nil {
            translationResolutionCache.updateValue(resolved, forKey: messageId)
        }
        return resolved
    }

    /// #9191 — une résolution mise en cache a été calculée sur la langue
    /// d'origine de la fenêtre. Quand la base corrige cette origine (une ligne
    /// née provisoire — bulle de la NSE, réconciliation depuis le cache —
    /// reçoit l'origine servie par la passerelle), la résolution d'avant ment :
    /// elle servait l'original d'un message coréen pris pour du français. Elle
    /// se retire, la bulle redescend le Prisme sur la bonne origine.
    func forgetPrismResolutions(whoseOriginChangedFrom previous: [Message]?) {
        guard let previous, !translationResolutionCache.isEmpty else { return }
        for id in PrismTranslationLaw.messageIdsWhoseOriginChanged(from: previous, to: messages) {
            translationResolutionCache.removeValue(forKey: id)
        }
    }

    /// Version linguistique que le lecteur a RÉELLEMENT sous les yeux pour ce
    /// message.
    ///
    /// Ce n'est pas sa langue préférée : sans traduction disponible, c'est
    /// l'ORIGINAL qui s'affiche. La résolution suit donc exactement celle du
    /// TEXTE (`preferredTranslation(for:)`) via `ConsumedLanguageResolver` —
    /// toute divergence entre les deux produirait une statistique fausse.
    ///
    /// Une bascule manuelle prime : le lecteur a explicitement ouvert cette
    /// version-là.
    func consumedLanguage(for messageId: String) -> String? {
        guard let index = messageIndex(for: messageId) else { return nil }
        let manual = chosenTranslation(for: messageId).flatMap { $0?.targetLanguage }
        return ConsumedLanguageResolver.resolve(
            originalLanguage: messages[index].originalLanguage,
            availableTranslations: startupDependencies.encryptedEra.servedTranslations(for: messageId, in: self).map(\.targetLanguage),
            preferredLanguages: displayedLanguages,
            manualSelection: manual
        )
    }

    /// Répartit un lot entre la langue DOMINANTE et ses exceptions — la forme
    /// qu'attend le corps de `mark-read`. Miroir de `splitConsumedLanguages`
    /// côté web : sur une conversation lue d'une traite, la table d'exceptions
    /// est vide et rien de superflu ne voyage.
    func splitConsumedLanguages(
        for messageIds: [String]
    ) -> (language: String?, exceptions: [String: String]) {
        let resolved = messageIds.reduce(into: [String: String]()) { resolved, id in
            resolved[id] = consumedLanguage(for: id)
        }
        return PrismTranslationLaw.dominantSplit(resolved)
    }

    // MARK: - Transcription Retry for Audio Messages

    func scheduleTranscriptionRetry(for apiMessages: [APIMessage]) {
        let scheduler: any TranscriptionRetryScheduling = startupDependencies.transcriptionRetry
            ?? TranscriptionRetryScheduler(messageService: messageService)
        scheduler.schedule(for: apiMessages, conversationId: conversationId, receiver: self)
    }

    // MARK: - Extract Transcription/Translation Data from REST Responses

    func extractAttachmentTranscriptions(from apiMessages: [APIMessage]) {
        applyAudioMetadata(AttachmentAudioMetadata.entries(fromAPI: apiMessages), forceOverwrite: true)
    }

    var audioMetadataState: AttachmentAudioState {
        AttachmentAudioState(
            transcriptions: messageTranscriptions,
            transcriptionsByAttachment: messageTranscriptionsByAttachment,
            translatedAudios: messageTranslatedAudios,
            translatedAudiosByAttachment: messageTranslatedAudiosByAttachment
        )
    }

    func applyAudioMetadata(_ entries: [AttachmentAudioEntry], forceOverwrite: Bool) {
        guard !entries.isEmpty else { return }
        adoptAudioMetadata(AttachmentAudioMetadata.merged(entries, into: audioMetadataState, forceOverwrite: forceOverwrite))
    }

    func adoptAudioMetadata(_ next: AttachmentAudioState) {
        let current = audioMetadataState
        if next.transcriptions != current.transcriptions { messageTranscriptions = next.transcriptions }
        if next.transcriptionsByAttachment != current.transcriptionsByAttachment {
            messageTranscriptionsByAttachment = next.transcriptionsByAttachment
        }
        if next.translatedAudios != current.translatedAudios { messageTranslatedAudios = next.translatedAudios }
        if next.translatedAudiosByAttachment != current.translatedAudiosByAttachment {
            messageTranslatedAudiosByAttachment = next.translatedAudiosByAttachment
        }
    }
}
