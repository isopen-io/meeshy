import SwiftUI
import UIKit
import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// La zone libre des réponses d'un Bring (#26050), telle qu'elle se voit : panneau ouvert, clavier et texte, pièce jointe,
/// conversation chiffrée, échec ; petit iPhone, sombre et très grand texte.
@MainActor
final class BringReplyPhotoTests: XCTestCase {

    private static let screen = CGSize(width: 402, height: 874)
    private static let small = CGSize(width: 375, height: 667)
    /// La hauteur du clavier français sur chaque taille.
    private static let keyboard: CGFloat = 260

    private func model(sealed: Bool = false, error: Error? = nil) async -> BringReplyModel {
        let words = FakeBringWords(sealed: sealed)
        words.error = error
        let model = BringReplyModel(bring: BringRing(bringId: "b1", fromUserId: "awa", toUserId: "moi", sentAt: "", expiresAt: ""),
                                    words: words, share: { FakeShareDelivery() }, stop: {}, finish: {}, leave: {}, open: { _ in })
        await model.composer.resolveRoute()
        return model
    }

    private func ring(_ model: BringReplyModel, isWriting: Bool = false) -> some View {
        BringRingView(incoming: BringIncoming(ring: model.bring, name: "Awa Diallo", deadline: Date().addingTimeInterval(120)),
                      isChoosing: true, isWriting: isWriting, reply: model, onStop: {}, onReply: { _ in }, loadImage: { _ in nil })
            .environment(\.scenePhase, .active)
    }

    private func photo() throws -> ProfileQuickPiece {
        let image = UIGraphicsImageRenderer(size: CGSize(width: 300, height: 300)).image {
            UIColor.systemTeal.setFill(); $0.fill(CGRect(x: 0, y: 0, width: 300, height: 300))
            UIColor.systemYellow.setFill(); $0.cgContext.fillEllipse(in: CGRect(x: 90, y: 70, width: 120, height: 120))
        }
        return try XCTUnwrap(ProfileQuickPieceImport.piece(data: try XCTUnwrap(image.jpegData(compressionQuality: 0.8)), type: .jpeg))
    }

    @discardableResult
    private func shoot<Content: View>(_ view: Content, _ name: String, size: CGSize, isDark: Bool = false,
                                      check: (RenderedScreen) throws -> Void = { _ in }) throws -> UIImage {
        let theme = ThemeManager.shared
        let before = theme.mode
        theme.mode = isDark ? .dark : .light
        defer { theme.mode = before }
        let screen = RenderedScreen(view.environment(\.colorScheme, isDark ? .dark : .light), size: size)
        defer { screen.dismount() }
        RunLoop.main.run(until: Date().addingTimeInterval(1.5))
        try check(screen)
        let image = try XCTUnwrap(screen.snapshotPNG().flatMap(UIImage.init(data:)))
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        return image
    }

    private var field: String { String(localized: "a11y.composer.textField", defaultValue: "Champ de message", bundle: .main) }

    private func fieldIsReachable(above limit: CGFloat) -> (RenderedScreen) throws -> Void {
        { screen in
            let frame = try XCTUnwrap(screen.frame(labeledPrefix: self.field), "le champ se lit")
            XCTAssertLessThanOrEqual(frame.maxY, limit, "le champ reste au-dessus du clavier")
            XCTAssertGreaterThanOrEqual(frame.minY, 0)
            XCTAssertGreaterThanOrEqual(frame.minX, 0)
            XCTAssertLessThanOrEqual(frame.maxX, screen.root.bounds.width, "le champ tient dans la largeur")
        }
    }

    /// Le texte que porte le champ lui-même, pas celui du modèle.
    private func shows(_ text: String, in view: UIView) -> Bool {
        (view as? UITextView)?.text == text || (view as? UITextField)?.text == text || view.subviews.contains { shows(text, in: $0) }
    }

    /// Le panneau prend la place que l'annonce lui laisse : au moins deux rangées de réponses entières, même sur petit iPhone.
    func test_petitIphone_deuxRangeesSeVoientAuDessusDeLaBarre() async throws {
        let screen = RenderedScreen(ring(await model()), size: Self.small)
        defer { screen.dismount() }
        let bar = try XCTUnwrap(screen.frame(labeledPrefix: field))
        for reply in BringPhrases.quickReplies.prefix(4) {
            XCTAssertLessThanOrEqual(try XCTUnwrap(screen.frame(labeled: BringPhrases.spoken(reply)), reply.rawValue).maxY, bar.minY, reply.rawValue)
        }
    }

    func test_panneauOuvert() async throws {
        for (suffix, size, isDark) in [("clair", Self.screen, false), ("sombre", Self.screen, true), ("petit", Self.small, false)] {
            try shoot(ring(await model()), "sang-reponse-\(suffix)", size: size, isDark: isDark, check: fieldIsReachable(above: size.height))
        }
        try shoot(ring(await model()).environment(\.dynamicTypeSize, .accessibility5), "sang-reponse-texte-geant", size: Self.small,
                  check: fieldIsReachable(above: Self.small.height))
        try shoot(ring(await model(sealed: true)), "sang-reponse-chiffree", size: Self.screen)
    }

    func test_clavierOuvert_laBarreResteVisible() async throws {
        for (suffix, size, isDark) in [("clair", Self.screen, false), ("sombre", Self.screen, true), ("petit", Self.small, false)] {
            let model = await model()
            model.composer.text = "Je sors du métro, j’arrive dans dix minutes"
            let view = ring(model, isWriting: true)
                .safeAreaInset(edge: .bottom, spacing: 0) { Color(uiColor: .systemGray4).frame(height: Self.keyboard) }
            try shoot(view, "sang-reponse-clavier-\(suffix)", size: size, isDark: isDark) { screen in
                try self.fieldIsReachable(above: size.height - Self.keyboard)(screen)
                XCTAssertTrue(self.shows(model.composer.text, in: screen.root), "un brouillon gardé se relit dans la barre")
            }
        }
    }

    func test_pieceJointe_etEchec() async throws {
        let withPhoto = await model()
        withPhoto.composer.add(try photo())
        withPhoto.composer.text = "Regarde où je suis"
        try shoot(ring(withPhoto), "sang-reponse-photo", size: Self.screen)

        let failed = await model(sealed: true, error: EndToEndSendRefusal.sessionUnavailable)
        await failed.send(text: "Code de la porte : 4512")
        try shoot(ring(failed), "sang-reponse-echec", size: Self.small) { screen in
            XCTAssertTrue(screen.says(BringRingWording.retry))
            XCTAssertTrue(self.shows("Code de la porte : 4512", in: screen.root), "le texte qui n'est pas parti reste dans la barre")
        }
    }
}
