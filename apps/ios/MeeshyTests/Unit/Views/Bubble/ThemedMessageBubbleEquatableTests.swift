import XCTest
import SwiftUI
import MeeshySDK
@testable import Meeshy

/// Wrapper-level Equatable coverage for `ThemedMessageBubble`.
///
/// The wrapper Equatable gates body re-evaluation: when it returns `true`,
/// SwiftUI skips body and the granular sub-view Equatables never fire. This
/// suite locks in the fields that must invalidate the wrapper because they
/// can change WITHOUT the server bumping `message.updatedAt`:
///   - sender state (presence, mood, story ring) — pushed live
///   - group context (isLastInGroup, showAvatar, isDirect) — recomputed by parent
///   - user-level prefs (userLanguages, activeAudioLanguage) — settings flips
///   - effects flags + reaction identity (emoji swap with same count)
///
/// `BubbleEquatableTests` covers the granular sub-views; this file covers the
/// outer gate.
@MainActor
final class ThemedMessageBubbleEquatableTests: XCTestCase {

    // MARK: - Identical inputs

    func test_identicalInputs_areEqual() {
        let a = makeBubble()
        let b = makeBubble()
        XCTAssertEqual(a, b)
    }

    // MARK: - Sender state (server pushes without bumping message.updatedAt)

    func test_presenceStateChange_invalidates() {
        let a = makeBubble(presenceState: .offline)
        let b = makeBubble(presenceState: .online)
        XCTAssertNotEqual(a, b)
    }

    func test_senderIsHereChange_invalidates() {
        let a = makeBubble(senderIsHere: false)
        let b = makeBubble(senderIsHere: true)
        XCTAssertNotEqual(a, b)
    }

    func test_senderMoodEmojiChange_invalidates() {
        let a = makeBubble(senderMoodEmoji: nil)
        let b = makeBubble(senderMoodEmoji: "🔥")
        XCTAssertNotEqual(a, b)
    }

    func test_senderStoryRingStateChange_invalidates() {
        let a = makeBubble(senderStoryRingState: .none)
        let b = makeBubble(senderStoryRingState: .unread)
        XCTAssertNotEqual(a, b)
    }

    // MARK: - Group state (recomputed by parent on neighbor changes)

    func test_isLastInGroupChange_invalidates() {
        let a = makeBubble(isLastInGroup: false)
        let b = makeBubble(isLastInGroup: true)
        XCTAssertNotEqual(a, b)
    }

    func test_showAvatarChange_invalidates() {
        let a = makeBubble(showAvatar: true)
        let b = makeBubble(showAvatar: false)
        XCTAssertNotEqual(a, b)
    }

    func test_isDirectChange_invalidates() {
        let a = makeBubble(isDirect: false)
        let b = makeBubble(isDirect: true)
        XCTAssertNotEqual(a, b)
    }

    /// #26424 — la marque de traduction d'une suite change de porteur quand un voisin arrive, part ou devient
    /// traduisible : rien d'autre ne bouge sur la bulle, et elle doit pourtant se redessiner.
    func test_carriesGroupLanguageFlagsChange_invalidates() {
        var carrier = makeBubble()
        carrier.carriesGroupLanguageFlags = true
        var member = makeBubble()
        member.carriesGroupLanguageFlags = false

        XCTAssertNotEqual(carrier, member)
    }

    func test_carriesGroupLanguageFlags_outsideTheThread_theBubbleCarriesItsOwnAction() {
        XCTAssertTrue(makeBubble().carriesGroupLanguageFlags)
    }

    // MARK: - #26424 : une suite de bulles porte une seule marque de traduction

    /// L'action que la bulle montre à son pied, lue comme elle la lit : son offre passe par la règle du porteur.
    private func footAction(carriesGroupFlags: Bool, isBlurred: Bool = false) -> TranslationAction {
        let offer = TranslationOffer(settings: .init(), interfaceLanguage: "en", readerLanguages: ["en"], canRequest: true)
        var message = makeMessage(updatedAt: Date(timeIntervalSince1970: 0), effects: .none, reactions: [])
        message.isBlurred = isBlurred
        let content = BubbleContent(
            message: message, translations: [], preferredTranslation: nil,
            translationOffer: ThemedMessageBubble.carriedOffer(offer, carriesGroupFlags: carriesGroupFlags), currentUserId: "u1"
        )
        return content.translation?.action ?? TranslationAction.none
    }

    func test_carriedOffer_theGroupCarrier_showsItsOwnActionAtItsFoot() {
        XCTAssertEqual(footAction(carriesGroupFlags: true), TranslationAction.translate(language: "en", state: .request))
    }

    func test_carriedOffer_anotherMemberOfTheGroup_showsNoMark() {
        XCTAssertEqual(footAction(carriesGroupFlags: false), TranslationAction.none)
    }

    func test_carriedOffer_aVeiledCarrier_showsNoMark() {
        XCTAssertEqual(footAction(carriesGroupFlags: true, isBlurred: true), TranslationAction.none)
    }

    // MARK: - User-level prefs (settings flips that don't touch the message)

    func test_translationOfferChange_invalidates() {
        let offer = TranslationOffer(settings: .init(), interfaceLanguage: "fr", readerLanguages: ["fr"])
        var running = offer
        running.requests = [.underWay(message: "m1", to: "fr")]
        XCTAssertNotEqual(makeBubble(translationOffer: offer), makeBubble(translationOffer: running))
        XCTAssertEqual(makeBubble(translationOffer: offer), makeBubble(translationOffer: offer))
    }

    func test_activeAudioLanguageChange_invalidates() {
        let a = makeBubble(activeAudioLanguage: "fr")
        let b = makeBubble(activeAudioLanguage: "en")
        XCTAssertNotEqual(a, b)
    }

    // MARK: - Effects + reaction identity

    func test_effectsFlagChange_invalidates() {
        let a = makeBubble(effects: MessageEffects(flags: []))
        let b = makeBubble(effects: MessageEffects(flags: [.glow]))
        XCTAssertNotEqual(a, b)
    }

    /// Same count, different emoji — count-based comparison would miss this.
    func test_reactionEmojiSwap_sameCount_invalidates() {
        let a = makeBubble(reactions: [makeReaction(emoji: "👍", participantId: "u1")])
        let b = makeBubble(reactions: [makeReaction(emoji: "❤️", participantId: "u1")])
        XCTAssertNotEqual(a, b)
    }

    /// Same emoji, different participants (e.g. user A removes, user B adds the
    /// same emoji) — count-based comparison would miss this too.
    func test_reactionParticipantSwap_sameEmoji_invalidates() {
        let a = makeBubble(reactions: [makeReaction(emoji: "👍", participantId: "u1")])
        let b = makeBubble(reactions: [makeReaction(emoji: "👍", participantId: "u2")])
        XCTAssertNotEqual(a, b)
    }

    // MARK: - mentionDisplayNames (cache enrichment resolves @mentions without bumping updatedAt)
    //
    // `mentionDisplayNames` populates lazily as the mentioned user's profile
    // lands in cache — the raw `@username` token must re-render into the
    // resolved display name WITHOUT any change to `message.updatedAt`.

    func test_mentionDisplayNamesChange_invalidates() {
        let a = makeBubble(mentionDisplayNames: ["u2": "@u2"])
        let b = makeBubble(mentionDisplayNames: ["u2": "Alice"])
        XCTAssertNotEqual(a, b)
    }

    // MARK: - allAudioItems (multi-track per-attachment enrichment)
    //
    // For a multi-track audio message, `BubbleStandardLayout` keys per-page
    // transcription/translatedAudios off `allAudioItems` (the single
    // per-message `transcription`/`translatedAudios` slots only ever hold the
    // LAST track). Async enrichment of one track must invalidate the gate.

    func test_allAudioItemsTranscriptionEnrichment_forOwnAttachment_invalidates() {
        let attachment = makeAttachment(id: "att1")
        let message = makeMessage(updatedAt: .init(timeIntervalSince1970: 0), effects: .none, reactions: [], attachments: [attachment])
        let before = ConversationViewModel.AudioItem(id: "att1", attachment: attachment, message: message, transcription: nil, translatedAudios: [])
        let after = ConversationViewModel.AudioItem(
            id: "att1",
            attachment: attachment,
            message: message,
            transcription: MessageTranscription(attachmentId: "att1", text: "Bonjour", language: "fr"),
            translatedAudios: []
        )
        let a = makeBubble(message: message, allAudioItems: [before])
        let b = makeBubble(message: message, allAudioItems: [after])
        XCTAssertNotEqual(a, b)
    }

    /// Enrichment of an audio item belonging to a DIFFERENT message's
    /// attachment must NOT invalidate this bubble — the gate only cares
    /// about attachments owned by ITS OWN message.
    func test_allAudioItemsChange_forOtherAttachment_doesNotInvalidate() {
        let ownAttachment = makeAttachment(id: "att1")
        let message = makeMessage(updatedAt: .init(timeIntervalSince1970: 0), effects: .none, reactions: [], attachments: [ownAttachment])
        let otherAttachment = makeAttachment(id: "other-att")
        let before = ConversationViewModel.AudioItem(id: "other-att", attachment: otherAttachment, message: message, transcription: nil, translatedAudios: [])
        let after = ConversationViewModel.AudioItem(
            id: "other-att",
            attachment: otherAttachment,
            message: message,
            transcription: MessageTranscription(attachmentId: "other-att", text: "Salut", language: "fr"),
            translatedAudios: []
        )
        let a = makeBubble(message: message, allAudioItems: [before])
        let b = makeBubble(message: message, allAudioItems: [after])
        XCTAssertEqual(a, b)
    }

    /// Text/system messages own ZERO audio attachments — the common case.
    /// `audioEnrichmentSignature` must bail out via `ownedIds.isEmpty` before
    /// ever touching the (conversation-wide, unbounded) `allAudioItems` array;
    /// this locks in the behavior the early-return guarantees regardless of
    /// how large or divergent `allAudioItems` is.
    func test_allAudioItemsChange_whenMessageOwnsNoAudioAttachments_doesNotInvalidate() {
        let message = makeMessage(updatedAt: .init(timeIntervalSince1970: 0), effects: .none, reactions: [], attachments: [])
        let unrelatedAttachment = makeAttachment(id: "unrelated-att")
        let manyItems = (0..<50).map { index in
            ConversationViewModel.AudioItem(
                id: "unrelated-att-\(index)",
                attachment: unrelatedAttachment,
                message: message,
                transcription: MessageTranscription(attachmentId: "unrelated-att-\(index)", text: "track \(index)", language: "fr"),
                translatedAudios: []
            )
        }
        let a = makeBubble(message: message, allAudioItems: [])
        let b = makeBubble(message: message, allAudioItems: manyItems)
        XCTAssertEqual(a, b)
    }

    /// Same track count AND same transcription text, but the segments changed
    /// (e.g. GRDB re-hydration overwrote word-level timing while the flattened
    /// `.text` stayed identical) — this is the karaoke-frozen-at-timestamps=0
    /// bug class. A count/text-only signature would miss this; comparing the
    /// full `Equatable` `MessageTranscription` must not.
    func test_transcriptionSegmentsChange_sameTextAndCount_invalidates() {
        let attachment = makeAttachment(id: "att1")
        let message = makeMessage(updatedAt: .init(timeIntervalSince1970: 0), effects: .none, reactions: [], attachments: [attachment])
        let before = ConversationViewModel.AudioItem(
            id: "att1",
            attachment: attachment,
            message: message,
            transcription: MessageTranscription(attachmentId: "att1", text: "Bonjour", language: "fr", segments: []),
            translatedAudios: []
        )
        let after = ConversationViewModel.AudioItem(
            id: "att1",
            attachment: attachment,
            message: message,
            transcription: MessageTranscription(
                attachmentId: "att1",
                text: "Bonjour",
                language: "fr",
                segments: [MessageTranscriptionSegment(text: "Bonjour", startTime: 0, endTime: 1.2)]
            ),
            translatedAudios: []
        )
        let a = makeBubble(message: message, allAudioItems: [before])
        let b = makeBubble(message: message, allAudioItems: [after])
        XCTAssertNotEqual(a, b)
    }

    /// Same translated-audio COUNT, but an existing entry was replaced in
    /// place (new url/quality/cloned) for an already-present target language —
    /// exactly what `ConversationSocketHandler` does when re-enriching an
    /// attachment. A count-only signature would miss this.
    func test_translatedAudiosChange_sameCountDifferentContent_invalidates() {
        let attachment = makeAttachment(id: "att1")
        let message = makeMessage(updatedAt: .init(timeIntervalSince1970: 0), effects: .none, reactions: [], attachments: [attachment])
        let before = ConversationViewModel.AudioItem(
            id: "att1",
            attachment: attachment,
            message: message,
            transcription: nil,
            translatedAudios: [makeTranslatedAudio(id: "ta1", url: "https://x/v1.m4a", quality: 0.5, cloned: false)]
        )
        let after = ConversationViewModel.AudioItem(
            id: "att1",
            attachment: attachment,
            message: message,
            transcription: nil,
            translatedAudios: [makeTranslatedAudio(id: "ta1", url: "https://x/v2.m4a", quality: 0.9, cloned: true)]
        )
        let a = makeBubble(message: message, allAudioItems: [before])
        let b = makeBubble(message: message, allAudioItems: [after])
        XCTAssertNotEqual(a, b)
    }

    // MARK: - Sanity: existing fields still gate

    func test_messageUpdatedAtBump_invalidates() {
        let a = makeBubble(updatedAt: Date(timeIntervalSince1970: 100))
        let b = makeBubble(updatedAt: Date(timeIntervalSince1970: 200))
        XCTAssertNotEqual(a, b)
    }

    // MARK: - Edge: callbacks differ but rendering inputs identical → equal

    func test_callbacksDiffer_stillEqual() {
        var a = makeBubble()
        var b = makeBubble()
        a.onAddReaction = { _ in }
        b.onAddReaction = nil
        XCTAssertEqual(a, b)
    }

    // MARK: - Flag-strip selection (VM-owned inputs, lifted out of @State)
    //
    // A flag tap round-trips VM → cell reconfigure → fresh inputs. The gate
    // MUST see them change, or the secondary-translation panel never
    // re-renders — the exact iOS 18+ footgun that forced revert b9a39c2c.

    func test_activeDisplayLangCodeChange_invalidates() {
        var a = makeBubble()
        var b = makeBubble()
        a.activeDisplayLangCode = "fr"
        b.activeDisplayLangCode = "en"
        XCTAssertNotEqual(a, b)
    }

    // MARK: - EquatableMessageBubble (stateless cell gate) delegates to ==

    func test_equatableGate_identicalBubbles_areEqual() {
        XCTAssertEqual(
            EquatableMessageBubble(bubble: makeBubble()),
            EquatableMessageBubble(bubble: makeBubble())
        )
    }

    func test_equatableGate_languageSelectionChange_invalidates() {
        var a = makeBubble()
        var b = makeBubble()
        a.activeDisplayLangCode = nil
        b.activeDisplayLangCode = "es"
        XCTAssertNotEqual(
            EquatableMessageBubble(bubble: a),
            EquatableMessageBubble(bubble: b)
        )
    }

    // MARK: - Helpers

    // MARK: - Vue unique (#8009) — l'ouverture ne bouge ni `updatedAt` ni les compteurs

    /// Mesuré au simulateur : en Bulles, toucher la puce d'un TEXTE à vue unique
    /// ne l'affichait pas — la révélation vivait sur le message, la porte
    /// d'égalité ne la regardait pas, et le corps n'était pas réévalué. Le
    /// second toucher (« retoucher referme ») consommait donc un texte que le
    /// lecteur n'avait jamais vu.
    func test_viewOnceRevealChange_invalidates() {
        var sealed = makeMessage(updatedAt: Date(timeIntervalSince1970: 0), effects: .none, reactions: [])
        sealed.isViewOnce = true
        var revealed = sealed
        revealed.isViewOnceRevealed = true
        XCTAssertNotEqual(makeBubble(message: sealed), makeBubble(message: revealed))
    }

    func test_viewOnceOpenedChange_invalidates() {
        var sealed = makeMessage(updatedAt: Date(timeIntervalSince1970: 0), effects: .none, reactions: [])
        sealed.isViewOnce = true
        var opened = sealed
        opened.viewOnceOpenedAt = Date(timeIntervalSince1970: 10)
        XCTAssertNotEqual(makeBubble(message: sealed), makeBubble(message: opened))
    }

    private func makeBubble(
        updatedAt: Date = Date(timeIntervalSince1970: 0),
        isDirect: Bool = false,
        presenceState: PresenceState = .offline,
        senderIsHere: ConversationHere = .absent,
        senderMoodEmoji: String? = nil,
        senderStoryRingState: StoryRingState = .none,
        isLastInGroup: Bool = true,
        showAvatar: Bool = true,
        translationOffer: TranslationOffer? = nil,
        activeAudioLanguage: String? = nil,
        effects: MessageEffects = .none,
        reactions: [MeeshyReaction] = [],
        message: MeeshyMessage? = nil,
        allAudioItems: [ConversationViewModel.AudioItem] = [],
        mentionDisplayNames: [String: String] = [:]
    ) -> ThemedMessageBubble {
        let resolvedMessage = message ?? makeMessage(updatedAt: updatedAt, effects: effects, reactions: reactions)
        return ThemedMessageBubble(
            message: resolvedMessage,
            contactColor: "FF0000",
            isDirect: isDirect,
            isDark: false,
            showAvatar: showAvatar,
            presenceState: presenceState,
            senderIsHere: senderIsHere,
            senderMoodEmoji: senderMoodEmoji,
            senderStoryRingState: senderStoryRingState,
            allAudioItems: allAudioItems,
            messageAudioItems: allAudioItems,
            activeAudioLanguage: activeAudioLanguage,
            isLastInGroup: isLastInGroup,
            isLastReceivedMessage: false,
            mentionDisplayNames: mentionDisplayNames,
            highlightSearchTerm: nil,
            isEditSaving: false,
            hasEditHistory: false,
            currentUserId: "",
            translationOffer: translationOffer
        )
    }

    private func makeMessage(
        updatedAt: Date,
        effects: MessageEffects,
        reactions: [MeeshyReaction],
        attachments: [MessageAttachment] = []
    ) -> MeeshyMessage {
        MeeshyMessage(
            id: "m1",
            conversationId: "c1",
            senderId: "u1",
            content: "Hello",
            originalLanguage: "fr",
            messageType: .text,
            messageSource: .user,
            isEdited: false,
            editedAt: nil,
            deletedAt: nil,
            replyToId: nil,
            storyReplyToId: nil,
            forwardedFromId: nil,
            forwardedFromConversationId: nil,
            expiresAt: nil,
            effects: effects,
            maxViewOnceCount: nil,
            viewOnceCount: 0,
            pinnedAt: nil,
            pinnedBy: nil,
            isEncrypted: false,
            encryptionMode: nil,
            createdAt: Date(timeIntervalSince1970: 0),
            updatedAt: updatedAt,
            attachments: attachments,
            reactions: reactions,
            replyTo: nil,
            forwardedFrom: nil,
            senderName: "Tester",
            senderUsername: "tester",
            senderColor: "#888",
            senderAvatarURL: nil,
            senderUserId: "u1",
            deliveryStatus: .sent,
            isMe: false,
            deliveredToAllAt: nil,
            readByAllAt: nil,
            deliveredCount: 0,
            readCount: 0,
            cachedTimeString: "12:34"
        )
    }

    private func makeReaction(emoji: String, participantId: String) -> MeeshyReaction {
        MeeshyReaction(
            id: UUID().uuidString,
            messageId: "m1",
            participantId: participantId,
            emoji: emoji,
            createdAt: Date(timeIntervalSince1970: 0),
            updatedAt: Date(timeIntervalSince1970: 0)
        )
    }

    private func makeAttachment(id: String) -> MessageAttachment {
        MeeshyMessageAttachment(id: id, mimeType: "audio/m4a")
    }

    private func makeTranslatedAudio(id: String, url: String, quality: Double, cloned: Bool) -> MessageTranslatedAudio {
        MessageTranslatedAudio(
            id: id,
            attachmentId: "att1",
            targetLanguage: "en",
            url: url,
            transcription: "hello",
            durationMs: 1000,
            format: "m4a",
            cloned: cloned,
            quality: quality,
            ttsModel: "chatterbox"
        )
    }
}
