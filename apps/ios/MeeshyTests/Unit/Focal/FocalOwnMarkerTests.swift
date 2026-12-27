import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #25144 — le filet de MES messages dans la rangée plate (Script et Focal).
///
/// « Une barre verticale de 2,5 pt à l'attaque de la rangée, dans l'accent de la
/// conversation, continue sur toute la suite, décorative, dans la rangée plate
/// seulement, et l'opacité d'un envoi en attente (0,7) reste. »
///
/// La QUESTION (« à qui le filet ? ») se prouve par valeurs : `FocalOwnMarker.marks`
/// est un prédicat pur du contenu. Le DESSIN (traversée des marges d'une suite,
/// coupure entre deux suites, bord de l'écran) ne s'inspecte pas sans monter la
/// rangée dans une cellule : il se garde par la source, comme
/// `FocalRowSourceGuardTests`, et par l'ORDRE des modificateurs de `FocalRow`.
@MainActor
final class FocalOwnMarkerTests: XCTestCase {

    // MARK: - Fabriques

    private func makeContent(kind: BubbleContent.Kind, isMe: Bool) -> BubbleContent {
        BubbleContent(
            messageId: "m1", kind: kind, text: nil, translation: nil, reply: nil,
            attachments: .none, location: nil, protection: .unprotected, isBlurred: false,
            isViewOnce: false, isPinned: false, forwardAttribution: nil, editedAt: nil,
            isEditSaving: false, hasEditHistory: false, reactions: [],
            meta: BubbleContent.Meta(timeString: "10:41", deliveryStatus: nil),
            isMe: isMe, senderName: "Ali", callNotice: nil, joinNotice: nil
        )
    }

    private static let everyKind: [BubbleContent.Kind] = [
        .standard, .deleted, .viewOnceOpened, .viewOnceSealed, .ephemeralExpired, .system,
    ]

    // MARK: - À qui le filet

    func test_marks_myStandardMessage_carriesTheMarker() {
        XCTAssertTrue(FocalOwnMarker.marks(makeContent(kind: .standard, isMe: true)))
    }

    func test_marks_theMessagesOfOthers_neverCarryTheMarker_whateverTheirKind() {
        for kind in Self.everyKind {
            XCTAssertFalse(FocalOwnMarker.marks(makeContent(kind: kind, isMe: false)), "\(kind) d'un autre")
        }
    }

    /// Un message à vue unique, ouvert ou scellé, est encore un message de MA
    /// suite : sans filet, la barre aurait un trou à cet endroit.
    func test_marks_myViewOnceMessages_keepTheRunUnbroken() {
        XCTAssertTrue(FocalOwnMarker.marks(makeContent(kind: .viewOnceSealed, isMe: true)))
        XCTAssertTrue(FocalOwnMarker.marks(makeContent(kind: .viewOnceOpened, isMe: true)))
    }

    /// Un message supprimé garde sa rangée (son avis « supprimé ») et son filet :
    /// la suppression retire le contenu, pas l'auteur. La loi de suite le range
    /// hors de toute suite (#24664) — son filet est un segment isolé, jamais le
    /// maillon d'une barre continue.
    func test_marks_myDeletedMessage_stillCarriesTheMarker() {
        XCTAssertTrue(FocalOwnMarker.marks(makeContent(kind: .deleted, isMe: true)))
    }

    /// Un avis système n'a pas d'auteur — et il rompt la suite, jamais ne la
    /// prolonge. Un éphémère expiré ne dessine aucune rangée.
    func test_marks_aSystemNoticeAndAnExpiredEphemeral_neverCarryTheMarker() {
        XCTAssertFalse(FocalOwnMarker.marks(makeContent(kind: .system, isMe: true)))
        XCTAssertFalse(FocalOwnMarker.marks(makeContent(kind: .ephemeralExpired, isMe: true)))
    }

    /// Chaque nature de contenu est tranchée EXPLICITEMENT : le jour où un
    /// septième cas entre dans `BubbleContent.Kind`, le `switch` du prédicat cesse
    /// de compiler au lieu de choisir à la place de la décision du porteur.
    func test_marks_decidesEveryKindExplicitly() {
        let marked = Self.everyKind.filter { FocalOwnMarker.marks(makeContent(kind: $0, isMe: true)) }

        XCTAssertEqual(marked.count, 4, "standard, supprimé, vue unique ouverte et scellée — rien d'autre")
    }

    // MARK: - La cote

    func test_width_isTwoAndAHalfPoints() {
        XCTAssertEqual(FocalMetrics.OwnMarker.width, 2.5)
    }

    // MARK: - Le montage dans la rangée (gardes de source)

    private func source(_ relativeToApp: String) throws -> String {
        let url = AppSourceGuard.appRoot.appendingPathComponent(relativeToApp)
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    private func normalized(_ relativeToApp: String) throws -> String {
        try source(relativeToApp).split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    private func flatRow() throws -> String {
        try normalized("Meeshy/Features/Focal/Row/FocalRow.swift")
    }

    /// La rangée ne monte le filet que derrière le prédicat, avec l'accent que la
    /// conversation lui sert — jamais une couleur de son choix.
    func test_focalRow_mountsTheMarker_onlyThroughThePredicate_withTheConversationAccent() throws {
        let row = try flatRow()

        XCTAssertTrue(row.contains("if FocalOwnMarker.marks(content) { FocalOwnMarker(accentColor: input.accentHex) }"),
                      "le filet se monte derrière `marks`, avec `input.accentHex`")
        XCTAssertEqual(row.components(separatedBy: "FocalOwnMarker(").count - 1, 1, "un seul site de montage")
    }

    /// Le filet est posé APRÈS les marges verticales — il les traverse, et se
    /// prolonge d'une rangée de la suite à la suivante — et AVANT la respiration de
    /// tête de suite : c'est elle qui le coupe entre deux suites.
    func test_focalRow_drawsTheMarker_acrossTheVerticalPadding_butNotTheGroupTopPadding() throws {
        let row = try flatRow()
        let vertical = try XCTUnwrap(row.range(of: ".padding(.vertical, rhythm.paddingVertical)"), "la marge verticale du rythme")
        let overlay = try XCTUnwrap(row.range(of: ".overlay(alignment: .leading) { ownMarker }"), "le filet, à l'attaque de la rangée")
        let groupTop = try XCTUnwrap(row.range(of: ".padding(.top, input.isFirstInGroup ? rhythm.groupTopPadding : 0)"), "la respiration de tête de suite")

        XCTAssertLessThan(vertical.upperBound, overlay.lowerBound, "le filet couvre la marge verticale de la rangée")
        XCTAssertLessThan(overlay.upperBound, groupTop.lowerBound, "le filet ne couvre pas la respiration de tête de suite")
    }

    /// L'envoi en attente garde son 0,7 (`MessageSendLanding.dimsRow`), et le filet
    /// s'estompe avec la rangée : l'opacité est posée APRÈS lui.
    func test_focalRow_dimsTheMarkerWithThePendingRow() throws {
        let row = try flatRow()
        let overlay = try XCTUnwrap(row.range(of: ".overlay(alignment: .leading) { ownMarker }"))
        let opacity = try XCTUnwrap(row.range(of: ".opacity(input.isOptimistic ? 0.7 : 1)"), "l'opacité d'un envoi en attente reste")

        XCTAssertLessThan(overlay.upperBound, opacity.lowerBound)
    }

    /// Le filet est à l'attaque de la rangée, DANS le sens de lecture : posé avant
    /// l'environnement `layoutDirection` de la rangée, il passe à droite en arabe
    /// et en hébreu, comme le reste de la colonne.
    func test_focalRow_drawsTheMarkerBeforeItFlipsForRightToLeft() throws {
        let row = try flatRow()
        let overlay = try XCTUnwrap(row.range(of: ".overlay(alignment: .leading) { ownMarker }"))
        let direction = try XCTUnwrap(row.range(of: ".environment(\\.layoutDirection, input.isRightToLeft ? .rightToLeft : .leftToRight)"))

        XCTAssertLessThan(overlay.upperBound, direction.lowerBound)
    }

    // MARK: - Le filet lui-même

    func test_marker_isPureDecoration_neitherTouchedNorSpoken() throws {
        let marker = try normalized("Meeshy/Features/Focal/Row/FocalOwnMarker.swift")

        XCTAssertTrue(marker.contains(".allowsHitTesting(false)"), "le filet ne prend aucun toucher : la rangée garde ses gestes jusqu'au bord")
        XCTAssertTrue(marker.contains(".accessibilityHidden(true)"), "VoiceOver ne le lit pas : « c'est moi » est dans le libellé de la rangée")
    }

    func test_marker_takesItsColourFromTheAccent_andItsWidthFromTheMetrics() throws {
        let marker = try normalized("Meeshy/Features/Focal/Row/FocalOwnMarker.swift")

        XCTAssertTrue(marker.contains("Color(hex: accentColor)"), "l'accent de la conversation, jamais une teinte écrite ici")
        XCTAssertFalse(marker.contains("Color(hex: \""), "aucun hex en dur")
        XCTAssertFalse(marker.contains("MeeshyColors"), "aucune couleur de marque : le filet suit l'accent de la conversation")
        XCTAssertTrue(marker.contains(".frame(width: FocalMetrics.OwnMarker.width)"), "la cote vient des métriques")
    }

    /// Carré : des extrémités arrondies pinceraient la barre à la jonction de deux
    /// rangées de la suite.
    func test_marker_isSquare_soTheRunReadsAsOnePiece() throws {
        let marker = try normalized("Meeshy/Features/Focal/Row/FocalOwnMarker.swift")

        XCTAssertTrue(marker.contains("Rectangle() .fill("))
        XCTAssertFalse(marker.contains("RoundedRectangle"))
        XCTAssertFalse(marker.contains("Capsule"))
        XCTAssertFalse(marker.contains("cornerRadius"))
    }

    // MARK: - Dans la rangée plate, et nulle part ailleurs

    /// Les fichiers dont le CODE nomme le filet, sous `root`. La lecture brute
    /// écarte d'abord l'immense majorité des fichiers ; le retrait de commentaires,
    /// lent, ne tourne que sur les rares qui le citent — et un commentaire qui le
    /// nomme ne fait pas d'un fichier un hôte.
    private func filesNamingTheMarker(under root: URL) throws -> (scanned: Int, hosts: [String]) {
        let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil))
        let swiftFiles = enumerator.compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" }
        let hosts = try swiftFiles.compactMap { file -> String? in
            let raw = try String(contentsOf: file, encoding: .utf8)
            guard raw.contains("FocalOwnMarker") else { return nil }
            return AppSourceGuard.stripComments(raw).contains("FocalOwnMarker") ? file.lastPathComponent : nil
        }
        return (swiftFiles.count, hosts.sorted())
    }

    /// Les bulles distinguent déjà mes messages par l'alignement et leur fond :
    /// aucune ne monte le filet. Le balayage est un parcours du dossier, jamais une
    /// liste de fichiers — un fichier de bulle ajouté demain est lu aussi.
    func test_bubbles_neverMountTheMarker() throws {
        let bubbles = AppSourceGuard.appRoot.appendingPathComponent("Meeshy/Features/Main/Views/Bubble")
        let scan = try filesNamingTheMarker(under: bubbles)

        XCTAssertGreaterThan(scan.scanned, 20, "le balayage des bulles doit lire un corpus substantiel, pas un dossier vide")
        XCTAssertEqual(scan.hosts, [], "le filet n'est pas celui des bulles")
    }

    /// La rangée plate est l'UNIQUE hôte du filet dans toute l'application.
    func test_flatRow_isTheOnlyHostOfTheMarker() throws {
        let scan = try filesNamingTheMarker(under: AppSourceGuard.appRoot.appendingPathComponent("Meeshy"))

        XCTAssertGreaterThan(scan.scanned, 500, "le balayage doit lire l'application entière")
        XCTAssertEqual(scan.hosts, ["FocalOwnMarker.swift", "FocalRow.swift"])
    }
}
