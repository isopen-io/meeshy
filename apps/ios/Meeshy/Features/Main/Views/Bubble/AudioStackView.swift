import SwiftUI
import MeeshySDK
import MeeshyUI

/// Vertical list for a message carrying MORE THAN ONE audio track (#10654): each voice sits on its own row, one under the
/// other, each with its FULL player (waveform, speed/progress chips, karaoke).
/// No pager, no "i/N" indicator.
///
/// Every track is an attachment of the SAME `Message`, so timestamp, delivery
/// and sender are CONSTANT : ONE shared `BubbleFooter` closes the stack, beside
/// the message's translation action.
///
/// The pager used to say the rank of a track with its dots ; each row now says
/// it to VoiceOver (« Vocal 2 sur 3 »), as an accessibility container that keeps
/// the player's own controls reachable.
///
/// Each row reuses `AudioMediaView` → `AudioBubbleRouter` → `AudioPlayerView`
/// with `footerModel: nil`. Tapping play on a row routes through
/// `onPlayAudio(track.id)` → the `ConversationAudioCoordinator` queue, which
/// chains the tracks top to bottom.
///
/// Language (#10678, #26780) : the flags at a row's foot and the shared footer's
/// translation action speak for the whole message ; each track then plays that
/// language when it has it, its own otherwise.
struct AudioStackView: View {
    /// The audio attachments of THIS message (count > 1, all same message).
    let items: [MessageAttachment]
    let message: Message
    let contactColor: String
    let isDark: Bool
    let accentColor: String
    /// Per-attachment transcription, keyed by attachment id.
    let transcriptions: [String: MessageTranscription]
    /// Per-attachment translated audios, keyed by attachment id.
    let translatedAudios: [String: [MessageTranslatedAudio]]
    let textTranslations: [MessageTranslation]
    let allAudioItems: [ConversationViewModel.AudioItem]
    let mentionDisplayNames: [String: String]
    /// Message-level footer — constant across same-message tracks.
    let footerModel: BubbleFooterModel
    let footerActions: BubbleFooterActions
    let activeAudioLanguage: String?
    let onScrollToMessage: ((String) -> Void)?
    let onShareFile: ((URL) -> Void)?
    let onShowTranslationDetail: ((String) -> Void)?
    let onPlayAudio: ((String) -> Void)?
    var onChooseAudioLanguage: ((String) -> Void)? = nil
    /// Cold-open (F1) : forwardés à chaque page (`AudioMediaView`) — voir
    /// `BubbleStandardLayout.conversationName` / `.audioQueueTailProvider`.
    var conversationName: String? = nil
    var audioQueueTailProvider: ((String) -> [QueuedAudio])? = nil
    var parentIsMe: Bool = false
    var voiceConsentMissing: Bool = false
    var onTapConsentNotice: (() -> Void)? = nil
    /// Tenue du player de CHAQUE ligne : `.card` en bulle, la tenue plate de
    /// Focal (`FocalAudioBlock.flatChrome`) sous la rangée plate — la même que
    /// le vocal seul (#10678).
    var chrome: AudioPlayerChrome = .card
    /// Ouvreur du plein écran de la CONVERSATION (celui du vocal seul, qui sait
    /// réagir, répondre et créer). Reçoit la piste TOUCHÉE : la page ouverte est
    /// celle de la ligne, jamais la première (#10678).
    var onOpenFullscreen: ((MessageAttachment) -> Void)? = nil
    @Environment(\.dynamicTypeSize) private var typeSize

    /// L'ouvreur de plein écran d'UNE ligne : lié à SA piste.
    static func fullscreenOpener(
        for attachment: MessageAttachment,
        via open: ((MessageAttachment) -> Void)?
    ) -> (() -> Void)? {
        open.map { open in { open(attachment) } }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
            ForEach(Array(items.enumerated()), id: \.element.id) { index, attachment in
                row(attachment)
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel(Text(Self.rowAccessibilityLabel(index: index, count: items.count)))
            }

            let foot = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: MeeshySpacing.xs))
                : AnyLayout(HStackLayout(spacing: MeeshySpacing.sm))
            foot {
                if let onToggle = footerActions.onToggleTranslation {
                    TranslationActionMark(action: footerModel.translation, listens: footerModel.listensToTranslation,
                                          face: .flag(originalLanguage: footerModel.originalLanguage), tint: Color(hex: accentColor),
                                          onToggle: onToggle, onExplore: footerActions.onExploreTranslation)
                        // Dite par les actions nommées de la bulle (`TranslationAccessibilityActions`).
                        .accessibilityHidden(true)
                    if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
                }
                BubbleFooter(model: footerModel, actions: footerActions, style: .overlay, isDark: isDark).equatable()
            }

            if AudioMediaView.shouldShowConsentNotice(isMe: parentIsMe, voiceConsentMissing: voiceConsentMissing) {
                AudioConsentNotice(
                    message: NSLocalizedString("audio.consent.notice.message", bundle: .main, comment: ""),
                    actionTitle: NSLocalizedString("audio.consent.notice.action", bundle: .main, comment: ""),
                    accentHex: accentColor,
                    onTap: { onTapConsentNotice?() }
                )
                .padding(.top, MeeshySpacing.xsPlus)
            }
        }
    }

    /// « Vocal 2 sur 3 » — the rank the pager's dots used to show, spoken.
    static func rowAccessibilityLabel(index: Int, count: Int) -> String {
        let position = index + 1
        return String(localized: "bubble.audio.stack.position",
                      defaultValue: "Vocal \(position) sur \(count)",
                      bundle: .main)
    }

    @ViewBuilder
    private func row(_ attachment: MessageAttachment) -> some View {
        // Reuse the existing single-audio render. `footerModel: nil` suppresses
        // the per-page footer (the stack renders ONE shared footer below).
        // `AudioMediaView` routes through `AudioBubbleRouter`, which gives the
        // shared coordinator engine to this page ONLY when it is the active
        // attachment — idle pages keep a local engine.
        AudioMediaView(
            attachment: attachment,
            message: message,
            contactColor: contactColor,
            visualAttachments: [],
            isDark: isDark,
            accentColor: accentColor,
            chrome: chrome,
            transcription: transcriptions[attachment.id],
            translatedAudios: translatedAudios[attachment.id] ?? [],
            textTranslations: textTranslations,
            allAudioItems: allAudioItems,
            mentionDisplayNames: mentionDisplayNames,
            onScrollToMessage: onScrollToMessage,
            onShareFile: onShareFile,
            onShowTranslationDetail: onShowTranslationDetail,
            activeAudioLanguageOverride: activeAudioLanguage,
            footerModel: nil,
            footerActions: .none,
            onPlayAudio: onPlayAudio,
            onChooseAudioLanguage: onChooseAudioLanguage,
            conversationName: conversationName,
            audioQueueTailProvider: audioQueueTailProvider,
            onOpenFullscreen: Self.fullscreenOpener(for: attachment, via: onOpenFullscreen)
        )
        .equatable()
        .padding(.trailing, MeeshySpacing.xs)
    }
}
