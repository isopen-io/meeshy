import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// F-080 (WS-1) — `MessageAccessibilityLabelComposer` : réplique fidèle,
/// segment par segment et DANS L'ORDRE, de
/// `BubbleStandardLayout.messageAccessibilityLabel`. Les valeurs attendues
/// sont résolues via `String(localized:bundle:)` AU MOMENT DU TEST (même
/// patron que `BubbleLocationRenderingTests`) — locale-agnostique par
/// construction, jamais une chaîne recopiée en dur qui romprait sous une
/// autre locale de simulateur.
@MainActor
final class A11yLabelComposerTests: XCTestCase {

    // MARK: - Fabrique minimale

    private func makeContent(
        kind: BubbleContent.Kind = .standard,
        isMe: Bool = false,
        senderName: String? = "Ali",
        text: String? = nil,
        reply: BubbleContent.Reply? = nil,
        attachments: BubbleContent.Attachments = .none,
        location: SharedPlace? = nil,
        editedAt: Date? = nil,
        isPinned: Bool = false,
        protection: MessageProtectionDescriptor = .unprotected,
        reactions: [MeeshyReactionSummary] = [],
        deliveryStatus: MeeshyMessage.DeliveryStatus? = nil
    ) -> BubbleContent {
        BubbleContent(
            messageId: "m1",
            kind: kind,
            text: text.map {
                BubbleContent.Text(
                    raw: $0, isEmojiOnly: false, emojiFontSize: nil,
                    firstLinkURL: nil, embeddedVideo: nil, trackedLinks: [:], embedTrackedURL: nil
                )
            },
            translation: nil,
            reply: reply,
            attachments: attachments,
            location: location,
            protection: protection,
            isBlurred: false,
            isViewOnce: false,
            isPinned: isPinned,
            forwardAttribution: nil,
            editedAt: editedAt,
            isEditSaving: false,
            hasEditHistory: false,
            reactions: reactions,
            meta: BubbleContent.Meta(timeString: "10:41", deliveryStatus: deliveryStatus),
            isMe: isMe,
            senderName: senderName,
            callNotice: nil, joinNotice: nil
        )
    }

    /// `MeeshyMessageAttachment.type` est un `var` CALCULÉ depuis `mimeType`
    /// (`CoreModels.swift:1374`) — pas un paramètre d'`init`.
    private func attachment(id: String = "a1", type: MeeshyMessageAttachment.AttachmentType, originalName: String = "x") -> MeeshyMessageAttachment {
        let mimeType: String
        switch type {
        case .image: mimeType = "image/jpeg"
        case .video: mimeType = "video/mp4"
        case .audio: mimeType = "audio/mpeg"
        case .location: mimeType = "application/x-location"
        case .file: mimeType = "application/octet-stream"
        }
        return MeeshyMessageAttachment(id: id, fileName: originalName, originalName: originalName, mimeType: mimeType, fileSize: 1)
    }

    // MARK: - Segments isolés

    func test_compose_receivedMessage_startsWithSenderName() {
        let content = makeContent(isMe: false, senderName: "Ali", text: "Salut")
        XCTAssertTrue(MessageAccessibilityLabelComposer.compose(content).hasPrefix("Ali"))
    }

    func test_compose_receivedMessage_nilSenderName_usesUnknownSenderLabel() {
        let expected = String(localized: "a11y.message.unknown_sender", bundle: .main)
        let content = makeContent(isMe: false, senderName: nil, text: "Salut")
        XCTAssertTrue(MessageAccessibilityLabelComposer.compose(content).hasPrefix(expected))
    }

    func test_compose_ownMessage_doesNotIncludeSenderSegment() {
        let content = makeContent(isMe: true, senderName: nil, text: "Salut")
        XCTAssertTrue(MessageAccessibilityLabelComposer.compose(content).hasPrefix("Salut"))
    }

    func test_compose_includesRawText() {
        let content = makeContent(text: "Bonjour le monde")
        XCTAssertTrue(MessageAccessibilityLabelComposer.compose(content).contains("Bonjour le monde"))
    }

    func test_compose_alwaysIncludesTimeString() {
        let content = makeContent(text: "Salut")
        XCTAssertTrue(MessageAccessibilityLabelComposer.compose(content).contains("10:41"))
    }

    func test_compose_editedMessage_includesEditedLabel() {
        let expected = String(localized: "a11y.message.edited", bundle: .main)
        let content = makeContent(text: "Salut", editedAt: Date())
        XCTAssertTrue(MessageAccessibilityLabelComposer.compose(content).contains(expected))
    }

    func test_compose_pinnedMessage_includesPinnedLabel() {
        let expected = String(localized: "a11y.message.pinned", bundle: .main)
        let content = makeContent(text: "Salut", isPinned: true)
        XCTAssertTrue(MessageAccessibilityLabelComposer.compose(content).contains(expected))
    }

    /// #7452 — le libellé dit désormais l'ÉCHÉANCE (« disparaît dans 4
    /// minutes »), et il vient du site unique partagé avec la capsule. Le
    /// libellé précédent (`a11y.message.ephemeral`) disait « Message
    /// éphémère » sans jamais dire quand.
    func test_compose_ephemeralMessage_includesEphemeralDeadlineLabel() {
        let deadline = Date().addingTimeInterval(240)
        let descriptor = MessageProtectionDescriptor(
            badges: [.ephemeral(.running(deadline: deadline))],
            ephemeralState: .running(deadline: deadline)
        )
        let content = makeContent(text: "Salut", protection: descriptor)
        let expected = MessageProtectionChrome.accessibilityLabels(for: descriptor)
        XCTAssertFalse(expected.isEmpty)
        let composed = MessageAccessibilityLabelComposer.compose(content)
        XCTAssertTrue(expected.allSatisfy(composed.contains))
    }

    /// #8635 — une flamme-œil n'a ni capsule ni décompte : VoiceOver ne disait
    /// pas qu'elle disparaît après lecture.
    func test_compose_afterReadMessage_announcesItDisappearsAfterReading() {
        let descriptor = MessageProtectionDescriptor(badges: [], ephemeralState: .notEphemeral, isAfterRead: true)
        let content = makeContent(text: "Salut", protection: descriptor)
        XCTAssertTrue(
            MessageAccessibilityLabelComposer.compose(content)
                .contains(MessageProtectionChrome.afterReadA11y)
        )
    }

    /// Une vue unique n'était annoncée NULLE PART au lecteur d'écran : la
    /// protection la plus forte du produit était la seule invisible.
    func test_compose_viewOnceMessage_includesViewOnceLabel() {
        let descriptor = MessageProtectionDescriptor(badges: [.viewOnce], ephemeralState: .notEphemeral)
        let content = makeContent(text: "Salut", protection: descriptor)
        XCTAssertTrue(
            MessageAccessibilityLabelComposer.compose(content)
                .contains(MessageProtectionChrome.viewOnceA11y)
        )
    }

    /// The literal « lu » these two asserted on until 270i was doubly wrong. It only
    /// ever matched because `a11y.delivery.read` was ABSENT from the catalog, so every
    /// locale fell back to the French `defaultValue` — and the positive assertion passed
    /// for the wrong reason on top of that: its own fixture text, « Salut », CONTAINS
    /// « lu », so it would have held even if the delivery segment were dropped entirely.
    /// Asking the catalog, as every neighbouring test here already does, fixes both.
    func test_compose_ownMessage_includesDeliveryStatusSegment() {
        let expected = String(localized: "a11y.delivery.read", bundle: .main)
        let content = makeContent(isMe: true, text: "Salut", deliveryStatus: .read)
        XCTAssertTrue(MessageAccessibilityLabelComposer.compose(content).contains(expected))
    }

    func test_compose_receivedMessage_omitsDeliveryStatusSegment() {
        let unexpected = String(localized: "a11y.delivery.read", bundle: .main)
        let content = makeContent(isMe: false, senderName: "Ali", text: "Bonjour", deliveryStatus: nil)
        XCTAssertFalse(MessageAccessibilityLabelComposer.compose(content).contains(unexpected))
    }

    func test_compose_locationMessage_includesLocationLabel() {
        let expected = String(localized: "a11y.message.location", bundle: .main)
        let place = SharedPlace(latitude: 1, longitude: 2, name: nil, address: nil)
        let content = makeContent(location: place)
        XCTAssertTrue(MessageAccessibilityLabelComposer.compose(content).contains(expected))
    }

    func test_compose_reactions_includesFormattedSummary() {
        let content = makeContent(text: "Salut", reactions: [MeeshyReactionSummary(emoji: "❤️", count: 3)])
        XCTAssertTrue(MessageAccessibilityLabelComposer.compose(content).contains("❤️ 3"))
    }

    // MARK: - Réponse citée

    func test_compose_replyWithExcerpt_includesAuthorAndExcerpt() {
        let reference = ReplyReference(authorName: "Sami", previewText: "à quelle heure ?")
        let content = makeContent(text: "18h", reply: BubbleContent.Reply(reference: reference, isStory: false))
        let composed = MessageAccessibilityLabelComposer.compose(content)

        XCTAssertTrue(composed.contains("Sami"))
        XCTAssertTrue(composed.contains("à quelle heure ?"))
    }

    /// #6122 — sans texte, la citation dit ce que la ligne montre : le genre de la pièce, ou l'emoji d'une humeur.
    func test_replyLabel_withoutText_saysTheKindOfItsPiece_neverUnderAVeil() throws {
        let photo = ReplyReference(messageId: "m1", authorName: "Sami", previewText: "", attachmentType: "image/jpeg", attachmentIsProtected: true)
        let mood = ReplyReference(messageId: "p1", authorName: "Sami", previewText: "", isStoryReply: true, moodEmoji: "🎉")
        for (reference, said) in [(photo, try XCTUnwrap(AttachmentKind(quotedType: "image/jpeg")?.shortLabel)), (mood, "🎉")] {
            let spoken = try XCTUnwrap(MessageAccessibilityLabelComposer.replyAccessibilityLabel(reference, isVeiled: false))
            XCTAssertTrue(spoken.contains("Sami") && spoken.contains(said), spoken)
            let veiled = try XCTUnwrap(MessageAccessibilityLabelComposer.replyAccessibilityLabel(reference, isVeiled: true))
            XCTAssertFalse(veiled.contains(said), veiled)
        }
    }

    /// Une story citée se dit par sa carte : son aperçu vide n'est pas un média sans nom.
    func test_replyLabel_storyWithoutText_inventsNoKind() {
        let story = ReplyReference.unavailableStory(storyId: "s1")
        XCTAssertEqual(MessageAccessibilityLabelComposer.replyAccessibilityLabel(story, isVeiled: false),
                       String(format: String(localized: "a11y.bubble.replyTo", bundle: .main), story.authorName))
    }

    func test_compose_replyToSelf_usesYouLabel() {
        let expected = String(localized: "a11y.bubble.replyTo.you", bundle: .main)
        let reference = ReplyReference(authorName: "Ali", previewText: "ok", isMe: true)
        let content = makeContent(text: "18h", reply: BubbleContent.Reply(reference: reference, isStory: false))

        XCTAssertTrue(MessageAccessibilityLabelComposer.compose(content).contains(expected))
    }

    // MARK: - Critère d'acceptation WS-1 : réponse + 2 images + réaction, DANS L'ORDRE

    func test_compose_replyPlusTwoImagesPlusReaction_containsFiveSegmentsInOrder() {
        let reference = ReplyReference(authorName: "Sami", previewText: "regarde ça")
        let content = makeContent(
            isMe: false,
            senderName: "Ali",
            text: "Voilà !",
            reply: BubbleContent.Reply(reference: reference, isStory: false),
            attachments: .visualGrid([attachment(id: "i1", type: .image), attachment(id: "i2", type: .image)]),
            reactions: [MeeshyReactionSummary(emoji: "👍", count: 1)]
        )

        let composed = MessageAccessibilityLabelComposer.compose(content)
        let parts = composed.components(separatedBy: ", ")

        let senderIndex = parts.firstIndex(of: "Ali")!
        let replyIndex = parts.firstIndex { $0.contains("Sami") }!
        let textIndex = parts.firstIndex(of: "Voilà !")!
        let imagesIndex = parts.firstIndex { $0.contains("2") }!
        let reactionsIndex = parts.firstIndex { $0.contains("👍") }!

        // 5 segments distincts : sender, reply, text, images, reactions —
        // et dans l'ordre gelé sender → reply → text → images → … → reactions.
        XCTAssertTrue(senderIndex < replyIndex)
        XCTAssertTrue(replyIndex < textIndex)
        XCTAssertTrue(textIndex < imagesIndex)
        XCTAssertTrue(imagesIndex < reactionsIndex)
    }

    /// #12917 — un avis système n'est la parole de personne : VoiceOver ne
    /// l'attribue ni à un auteur ni à « Inconnu », même reçu sans nom.
    func test_compose_systemNotice_namesNoAuthor() {
        let label = MessageAccessibilityLabelComposer.compose(makeContent(kind: .system, senderName: nil, text: "Chiffrement de bout en bout activé"))

        XCTAssertFalse(label.contains(String(localized: "a11y.message.unknown_sender", bundle: .main)))
        XCTAssertTrue(label.hasPrefix("Chiffrement de bout en bout activé"))
    }

}

/// Un contenu flouté ne se lit nulle part : ni au lecteur d'écran, ni dans le bandeau qui le cite (#26636).
@MainActor
final class BlurredContentStaysHiddenTests: XCTestCase {
    private static let secret = "Le code est 4812"

    private func label(isBlurred: Bool) -> String {
        var message = Message(id: "m1", conversationId: "c1", senderId: "p-1", content: Self.secret, attachments: [
            MessageAttachment(id: "a1", fileName: "contrat-secret.pdf", originalName: "contrat-secret.pdf", mimeType: "application/pdf", fileSize: 1)
        ])
        message.replyTo = ReplyReference(messageId: "m0", authorName: "Lucía", previewText: "Quel est le mot de passe ?")
        message.isBlurred = isBlurred
        return MessageAccessibilityLabelComposer.compose(
            BubbleContent(message: message, translations: [], preferredTranslation: nil, currentUserId: "moi", timeString: "14:31"))
    }

    func test_compose_blurredMessage_saysNeitherTextNorFileNorQuote() {
        let said = label(isBlurred: true)

        XCTAssertFalse(said.contains("4812"), said)
        XCTAssertFalse(said.contains("contrat-secret"), said)
        XCTAssertFalse(said.contains("mot de passe"), said)
        XCTAssertTrue(said.contains("Lucía"), said)
    }

    func test_compose_ordinaryMessage_saysTextFileAndQuote() {
        let said = label(isBlurred: false)

        XCTAssertTrue(said.contains("4812") && said.contains("contrat-secret") && said.contains("mot de passe"), said)
    }

    func test_replyBanner_blurredComment_namesTheVeil() {
        let blurred = FeedComment(author: "Lucía", content: Self.secret, effectFlags: Int(MessageEffectFlags.blurred.rawValue))

        XCTAssertFalse(CommentVeilRules.quoted(blurred).contains("4812"))
        XCTAssertFalse(CommentVeilRules.quoted(blurred).isEmpty)
        XCTAssertEqual(CommentVeilRules.quoted(FeedComment(author: "Lucía", content: "Hola")), "Hola")
    }
}
