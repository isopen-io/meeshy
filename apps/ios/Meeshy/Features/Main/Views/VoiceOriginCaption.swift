import Combine
import MeeshySDK
import MeeshyUI
import SwiftUI

/// La voix traduite qu'on entend, lue chez celui qui la joue : une bulle et le mini-lecteur ne se contredisent jamais.
nonisolated struct HeardVoice: Equatable {
    let language: String
    let author: String

    /// `nil` : rien ne joue, une autre pièce joue, ou c'est la voix de l'auteur.
    init?(track: QueuedAudio?, isPlaying: Bool, attachmentId: String) {
        guard isPlaying, let track, track.attachmentId == attachmentId, track.isTranslatedTrack,
              let language = track.trackLanguage, !language.isEmpty else { return nil }
        self.language = language
        self.author = track.senderName
    }

    /// « Voix clonée de Lucía, en français », ou « Voix de synthèse, en français ». Le nom de la langue vient du système.
    func words(among tracks: [MessageTranslatedAudio], locale: Locale) -> String {
        let spoken = locale.localizedString(forLanguageCode: language) ?? language
        guard tracks.first(where: { MeeshyUser.isSameLanguage($0.targetLanguage, language) })?.cloned ?? false else {
            return String(localized: "audio.voice.synthetic", defaultValue: "Voix de synthèse, en \(spoken)", bundle: .main, locale: locale)
        }
        guard let name = author.split(separator: " ").first.map(String.init) else {
            return String(localized: "audio.voice.cloned", defaultValue: "Voix clonée, en \(spoken)", bundle: .main, locale: locale)
        }
        return String(localized: "audio.voice.cloned_of", defaultValue: "Voix clonée de \(name), en \(spoken)", bundle: .main, locale: locale)
    }
}

/// **La voix se nomme là où on l'écoute** (#26429, loi 7), tant que la piste traduite joue. Miroir de `VoiceOriginLine`
/// (`apps/web/src/components/voice-bubble-parts.tsx`). Seule cette ligne suit la lecture : ni la bulle ni la page ne se
/// recomposent.
struct VoiceOriginCaption: ViewModifier {
    let tracks: [MessageTranslatedAudio]
    let isDark: Bool
    let alignment: HorizontalAlignment
    private let heardVoice: AnyPublisher<HeardVoice?, Never>

    @State private var heard: HeardVoice?
    @Environment(\.locale) private var locale

    init(attachmentId: String, tracks: [MessageTranslatedAudio], isDark: Bool, alignment: HorizontalAlignment = .leading) {
        self.tracks = tracks
        self.isDark = isDark
        self.alignment = alignment
        let coordinator = ConversationAudioCoordinator.shared
        heardVoice = coordinator.$activeTrack
            .combineLatest(coordinator.$isPlaying)
            .map { HeardVoice(track: $0, isPlaying: $1, attachmentId: attachmentId) }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    func body(content: Content) -> some View {
        VStack(alignment: alignment, spacing: MeeshySpacing.xs) {
            content
            if let heard {
                Text(heard.words(among: tracks, locale: locale))
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                    .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                    .multilineTextAlignment(alignment == .center ? .center : .leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .onReceive(heardVoice) { heard = $0 }
    }
}
