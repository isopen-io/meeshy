import Foundation
import MeeshySDK
import MeeshyUI

/// La marque de traduction d'un vocal cède aux drapeaux de son lecteur (#26779) : une langue ne se montre pas deux fois sous
/// une même pièce. La loi est `VoiceTranscriptLaw.flagsOffer` ; ce type y branche ce que le fil sait du message. Miroir de
/// `isOfferedByVoiceFlags` (`apps/web/src/lib/view/voice-version.ts`).
@MainActor
enum VoiceTranslationMark {

    /// Ce que la marque montre de l'action que le message propose : rien quand un drapeau fait déjà ce geste. Un vocal
    /// accompagné d'un texte garde sa marque ; une note talkie aussi, son lecteur n'a pas de drapeaux.
    static func shown(_ proposed: TranslationAction, of message: Message, served: String, voices: [MessageTranslatedAudio]) -> TranslationAction {
        guard proposed != .none, BubbleContent.translationKind(of: message) == .voice else { return proposed }
        let isOfferedByReader = message.attachments.contains { piece in
            guard piece.type == .audio, piece.audioKind != .talkie else { return false }
            let tracks = voices.filter { $0.attachmentId == piece.id && !$0.url.isEmpty }.map(\.targetLanguage)
            return VoiceTranscriptLaw.flagsOffer(
                proposed, heard: served, languages: VoiceTranscriptLaw.languages(origin: message.originalLanguage, tracks: tracks))
        }
        return isOfferedByReader ? .none : proposed
    }

    /// La même, lue dans le fil : c'est elle qui élit le porteur d'une suite. Le geste, lui, suit
    /// `ConversationViewModel.translationAction(for:)` : un vocal sans marque prend quand même la langue de sa suite.
    static func shown(for message: Message, in viewModel: ConversationViewModel) -> TranslationAction {
        let proposed = viewModel.translationAction(for: message)
        guard proposed != .none, BubbleContent.translationKind(of: message) == .voice else { return proposed }
        let voices = UnencryptedMessageGate.translatedAudios(of: message, in: viewModel)
        return shown(proposed, of: message, served: served(message, voices: voices, in: viewModel), voices: voices)
    }

    /// La langue que la cellule de ce message fait entendre.
    private static func served(_ message: Message, voices: [MessageTranslatedAudio], in viewModel: ConversationViewModel) -> String {
        BubbleContent.activeLanguage(
            of: message,
            preferredTranslation: UnencryptedMessageGate.preferredTranslation(of: message, in: viewModel),
            activeDisplayLangCode: BubbleContent.servedChoice(
                viewModel.bubbleLanguageSelections[message.id]?.activeDisplayLangCode,
                originalLanguage: message.originalLanguage, languages: viewModel.translatedLanguages(of: message)),
            preferredAudioLangCode: AudioTrackLanguageResolver.resolve(
                manualOverride: nil, originalLanguage: message.originalLanguage,
                preferredLanguages: viewModel.displayedLanguages, translatedAudios: voices)
        )
    }
}
