import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **La barre de la conversation ne se reconstruit que si ce qu'elle montre change** (#24328).
///
/// L'hôte recrée les fermetures du cœur à chaque passe ; le cœur se compare donc par sa clé, ses
/// hôtes et ses primitives, jamais par elles. Sans clé, il reste toujours « changé », comme avant.
@MainActor
final class ConversationComposerCoreEquatableTests: XCTestCase {

    private let recorder = AudioRecorderManager()
    private let text = ConversationComposerTextModel()

    func test_sameKey_freshClosures_isEqual() {
        XCTAssertEqual(makeCore(), makeCore())
    }

    func test_withoutKey_isNeverEqual() {
        XCTAssertNotEqual(makeCore(keyed: false), makeCore(keyed: false))
    }

    func test_keyChange_isNotEqual() {
        XCTAssertNotEqual(makeCore(), makeCore(key: makeKey(accentColor: "#F87171")))
        XCTAssertNotEqual(makeCore(), makeCore(key: makeKey(selectedLanguage: "en")))
        XCTAssertNotEqual(makeCore(), makeCore(key: makeKey(editingOriginalContent: "Bonjour")))
        XCTAssertNotEqual(makeCore(), makeCore(key: makeKey(focusRequested: true)))
        XCTAssertNotEqual(makeCore(), makeCore(key: makeKey(blur: true)))
    }

    func test_coreInputChange_isNotEqual() {
        XCTAssertNotEqual(makeCore(), makeCore(replyToId: "6a7e174f2e7b3ee22ff57001"))
        XCTAssertNotEqual(makeCore(), makeCore(isFocused: true))
        XCTAssertNotEqual(makeCore(), makeCore(recorder: AudioRecorderManager()))
    }

    func test_replacedThumbnail_sameAttachment_changesTheKey() {
        XCTAssertNotEqual(makeKey(thumbnails: ["piece": .init(UIImage())]),
                          makeKey(thumbnails: ["piece": .init(UIImage())]))
    }

    func test_sameThumbnail_keepsTheKey() {
        let image = UIImage()

        XCTAssertEqual(makeKey(thumbnails: ["piece": .init(image)]), makeKey(thumbnails: ["piece": .init(image)]))
    }

    private func makeCore(key: ConversationComposerBarKey? = nil, keyed: Bool = true,
                          replyToId: String? = nil, isFocused: Bool = false,
                          recorder: AudioRecorderManager? = nil) -> ConversationComposerCore {
        ConversationComposerCore(
            recorder: recorder ?? self.recorder, composerText: text, isFocusedOrRequested: isFocused,
            replyToId: replyToId,
            animationKeys: ComposerBarAnimationKeys(ephemeralArmed: false, blurArmed: false, viewOnceArmed: false,
                                                    hasAnyEffect: false, armedReplyContagion: nil),
            bar: { binding, _, _, _ in
                UniversalComposerBar(mode: .message, textBinding: binding,
                                     onStartRecording: {}, onStopRecordingToAttachment: {}, onSendRecording: {},
                                     onCancelRecording: {}, externalIsRecording: false, externalRecordingDuration: 0,
                                     addPanelSeed: .open)
            },
            onReplyRoute: { _ in }, foldMemoryKey: "6a7e174f2e7b3ee22ff5763d",
            barKey: keyed ? (key ?? makeKey()) : nil)
    }

    private func makeKey(
        accentColor: String = "#6366F1",
        selectedLanguage: String = "fr",
        editingOriginalContent: String? = nil,
        focusRequested: Bool = false,
        blur: Bool = false,
        thumbnails: [String: ConversationComposerBarKey.Held<UIImage>] = [:]
    ) -> ConversationComposerBarKey {
        ConversationComposerBarKey(
            accentColor: accentColor, secondaryColor: "#818CF8", isDark: false, reduceMotion: false,
            previewMode: false, isGuest: false, isRegistered: true, allowance: .unrestricted, pieceRefusal: nil,
            encryptionMode: nil, conversationId: "6a7e174f2e7b3ee22ff5763d", selectedLanguage: selectedLanguage,
            editingMessageId: nil, editingOriginalContent: editingOriginalContent, pendingReply: nil,
            replyShieldsCapture: false, pieces: [], stickerIds: [], preparing: [], isLoadingMedia: false,
            pendingPlace: nil, thumbnails: thumbnails, mediaFiles: [:], attachedLibraryAssetIds: [],
            zonePieceCount: 0, focusRequested: focusRequested, attachmentsRequested: false, ephemeral: nil,
            blur: blur, viewOnce: false, pendingEffects: .none, imposedProtection: .none, kernelKeepFiles: nil)
    }
}
