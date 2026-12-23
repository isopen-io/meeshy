import XCTest
import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Un Bring et sa réponse dans la conversation (#26042) : une bulle normale de leur auteur, la cloche et le mot au-dessus,
/// les mêmes dans l'aperçu de la liste et dans une citation.
@MainActor
final class BringMarkIndicatorTests: XCTestCase {

    private static let conversationId = "000000000000000000000c26"
    private let ring = BringMark(bringId: "00000000000000000000b126", phrase: .message(.callMe))
    private let answer = BringMark(bringId: "00000000000000000000b126", phrase: .reply(.coming))

    private func message(_ content: String, mark: BringMark?, isMe: Bool = false, isEdited: Bool = false,
                         replyTo: ReplyReference? = nil, id: String = UUID().uuidString) -> MeeshyMessage {
        MeeshyMessage(id: id, conversationId: Self.conversationId, senderId: isMe ? "me" : "mina", content: content,
                      isEdited: isEdited, createdAt: Date(timeIntervalSince1970: 1_782_000_000), replyTo: replyTo,
                      senderName: isMe ? "Moi" : "Mina", isMe: isMe, bringMark: mark)
    }

    private func content(_ message: MeeshyMessage) -> BubbleContent {
        BubbleContent(message: message, translations: [], preferredTranslation: nil, currentUserId: "me")
    }

    private func conversation(mark: BringMark?) -> Conversation {
        var conversation = Conversation(identifier: Self.conversationId, title: "Mina", lastMessagePreview: "J’arrive")
        (conversation.lastMessageSenderName, conversation.lastMessageSenderUserId) = ("Mina", "mina")
        conversation.lastMessageOriginalLanguage = "fr"
        conversation.lastMessageNature = LastMessageNature(messageType: "text", bring: mark)
        return conversation
    }

    // MARK: - La bulle

    func test_ringAndAnswer_carryTheMark_andKeepTheirText() {
        XCTAssertTrue(content(message("Rappelle-moi", mark: ring)).isBring)
        let reply = content(message("J’arrive", mark: answer))
        XCTAssertTrue(reply.isBring)
        XCTAssertEqual(reply.text?.raw, "J’arrive")
        XCTAssertEqual(reply.kind, .standard)
    }

    func test_ordinaryOrEditedMessage_carriesNoMark() {
        XCTAssertFalse(content(message("J’arrive", mark: nil)).isBring)
        XCTAssertFalse(content(message("J’arrive bientôt", mark: answer, isEdited: true)).isBring)
    }

    func test_theMarkRedrawsTheBubble() {
        XCTAssertNotEqual(content(message("J’arrive", mark: answer, id: "m")), content(message("J’arrive", mark: nil, id: "m")))
    }

    func test_spokenText_startsWithTheBring() {
        XCTAssertEqual(BringMarkPresentation.spoken("J’arrive", mark: answer), "\(BringMarkPresentation.word), J’arrive")
        XCTAssertEqual(BringMarkPresentation.spoken("J’arrive", mark: nil), "J’arrive")
        let short = BringPhrases.text(.operational)
        XCTAssertEqual(BringMarkPresentation.phrase(short, isBring: true), BringPhrases.spoken(.operational))
        XCTAssertEqual(BringMarkPresentation.phrase(short, isBring: false), short)
    }

    /// Une réponse libre, ou une conversation chiffrée : pas de phrase connue, le repère reste et le texte est celui du message.
    func test_unknownPhrase_keepsTheMarkAndTheText() {
        let free = content(message("J’arrive avec les clés", mark: BringMark(bringId: ring.bringId, phrase: .reply(nil))))
        XCTAssertTrue(free.isBring)
        XCTAssertEqual(free.text?.raw, "J’arrive avec les clés")
    }

    // MARK: - La liste

    func test_listLine_saysTheBring_onlyWhenTheMessageIsOne() throws {
        let now = Date()
        let marked = try XCTUnwrap(ConversationPreviewLine.spokenPreview(for: conversation(mark: answer), preferredLanguages: ["fr"], now: now))
        let plain = try XCTUnwrap(ConversationPreviewLine.spokenPreview(for: conversation(mark: nil), preferredLanguages: ["fr"], now: now))
        XCTAssertEqual(marked, "\(BringMarkPresentation.word), \(plain)")
    }

    // MARK: - La citation

    func test_optimisticQuote_carriesTheMark() {
        let quoted = message("Rappelle-moi", mark: ring)
        XCTAssertEqual(QuotedReferenceFactory.reference(quoting: quoted, citing: nil, servedText: { nil }).quotedBring, ring)
    }

    // MARK: - Les photos

    private func bubble(_ message: MeeshyMessage, isDark: Bool) -> some View {
        ThemedMessageBubble(message: message, contactColor: MeeshyColors.brandPrimaryHex, isDirect: true, isDark: isDark,
                            showAvatar: false, currentUserId: "me")
    }

    private func thread(sentByMe: Bool, isDark: Bool) -> some View {
        let first = message("Rappelle-moi", mark: ring, isMe: sentByMe)
        let second = message("J’arrive", mark: answer, isMe: !sentByMe)
        let quote = QuotedReferenceFactory.reference(quoting: second, citing: nil, servedText: { nil })
        return VStack(spacing: MeeshySpacing.md) {
            bubble(first, isDark: isDark)
            bubble(second, isDark: isDark)
            bubble(message("Je t’attends en bas", mark: nil, isMe: sentByMe, replyTo: quote), isDark: isDark)
            Spacer(minLength: 0)
        }
        .padding(MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.xxl)
    }

    private func list(isDark: Bool) -> some View {
        VStack(spacing: MeeshySpacing.sm) {
            ThemedConversationRow(conversation: conversation(mark: answer), isDark: isDark, preferredContentLanguages: ["fr"])
            ThemedConversationRow(conversation: conversation(mark: nil), isDark: isDark, preferredContentLanguages: ["fr"])
            Spacer(minLength: 0)
        }
        .padding(MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.xxl)
    }

    private func photograph<Content: View>(_ view: Content, named name: String, isDark: Bool) throws {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
            throw XCTSkip("aucune scène de fenêtre : la photo \(name) ne peut pas être prise")
        }
        let theme = ThemeManager.shared
        let before = theme.mode
        theme.mode = isDark ? .dark : .light
        defer { theme.mode = before }
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 402, height: 520)
        window.overrideUserInterfaceStyle = isDark ? .dark : .light
        window.rootViewController = UIHostingController(rootView: view
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(uiColor: .systemBackground))
            .environment(\.scenePhase, .active))
        window.isHidden = false
        defer { window.isHidden = true }
        RunLoop.main.run(until: Date().addingTimeInterval(1.5))
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        XCTAssertGreaterThan(image.size.width, 0)
    }

    func test_photos_filEtListe() throws {
        for isDark in [false, true] {
            let suffix = isDark ? "sombre" : "clair"
            try photograph(thread(sentByMe: false, isDark: isDark), named: "sang-bring-bulle-recu-\(suffix)", isDark: isDark)
            try photograph(thread(sentByMe: true, isDark: isDark), named: "sang-bring-bulle-envoye-\(suffix)", isDark: isDark)
            try photograph(list(isDark: isDark), named: "sang-bring-bulle-liste-\(suffix)", isDark: isDark)
        }
    }
}
