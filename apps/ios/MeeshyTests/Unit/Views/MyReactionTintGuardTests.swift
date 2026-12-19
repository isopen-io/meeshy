import XCTest
@testable import Meeshy

/// **Mes réactions se lisent à la couleur du message, sans cercle autour**
/// (#24943, directive porteur 2026-12-19 : « il faut enlever le cercle autour
/// des réactions qu'on a émises, juste colorier dans la couleur du message
/// simplement ! »).
///
/// Une réaction que j'ai posée se distingue par la seule TEINTE de l'accent de
/// la conversation — fond ou glyphe. Aucune surface ne pose de contour, ni
/// d'ombre colorée qui en tiendrait lieu. L'information que portait le cercle
/// passe à VoiceOver par le libellé, sur chaque surface.
final class MyReactionTintGuardTests: XCTestCase {

    private static let views = "Meeshy/Features/Main/Views/"

    /// Chaque surface qui dessine une réaction « la mienne », et la tranche de
    /// source qui la peint : de `from` jusqu'à `to`. Le fond des réactions des
    /// AUTRES (`othersPillBackground`) reste hors tranche : son filet neutre lui
    /// donne sa forme, il n'entoure jamais la mienne.
    private static let surfaces: [(file: String, from: String, to: String, mine: String)] = [
        (views + "Bubble/BubbleReactionsOverlay.swift",
         "private func pill(reaction:", "private static func othersPillBackground", "includesMe"),
        (views + "AttachmentReactionBadge.swift",
         "struct AttachmentReactionBadge: View", "\u{0}", "mine"),
        (views + "CommentRowParts.swift",
         "private struct CommentReactionChip: View", "private func react()", "isMine"),
        ("Meeshy/Features/Focal/Row/FocalFocusChrome.swift",
         "private func focusChip<Content: View>(", "private var focusStrip: some View", "filled"),
        ("Meeshy/Features/Focal/Row/FocalFocusChrome.swift",
         "private func focusReactionChip(", "func electedCardBackground(", "mine"),
    ]

    private func source(_ relativeToApp: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent(relativeToApp)
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    private func slice(_ text: String, from: String, to: String) throws -> Substring {
        let start = try XCTUnwrap(text.range(of: from), "repère introuvable : \(from)")
        let end = text.range(of: to, range: start.upperBound..<text.endIndex)?.lowerBound ?? text.endIndex
        return text[start.lowerBound..<end]
    }

    func test_noReactionSurface_drawsARingAroundAReaction() throws {
        for surface in Self.surfaces {
            let body = try slice(try source(surface.file), from: surface.from, to: surface.to)
            XCTAssertFalse(body.contains(".stroke("), "\(surface.file) — \(surface.from) trace un contour")
            XCTAssertFalse(body.contains(".strokeBorder("), "\(surface.file) — \(surface.from) trace un contour")
        }
    }

    func test_myReaction_isNeverHaloedByAColouredShadow() throws {
        for surface in Self.surfaces {
            let body = try slice(try source(surface.file), from: surface.from, to: surface.to)
            let haloes = body.split(separator: "\n").filter { $0.contains(".shadow(") && $0.contains(surface.mine) }
            XCTAssertTrue(haloes.isEmpty, "\(surface.file) — une ombre dépend de « la mienne » : \(haloes)")
        }
    }

    func test_myReaction_staysTintedWithTheConversationAccent() throws {
        let pill = try slice(try source(Self.views + "Bubble/BubbleReactionsOverlay.swift"),
                             from: "private func pill(reaction:", to: "private static func othersPillBackground")
        XCTAssertTrue(pill.contains("accent.opacity("), "ma réaction garde la teinte de l'accent de la conversation")
        let badge = try slice(try source(Self.views + "AttachmentReactionBadge.swift"),
                              from: "struct AttachmentReactionBadge: View", to: "\u{0}")
        XCTAssertTrue(badge.contains("model.mine ? accent.opacity("))
    }

    func test_focalReactionChip_tellsVoiceOverTheReactionIsMine() throws {
        let chip = try slice(try source("Meeshy/Features/Focal/Row/FocalFocusChrome.swift"),
                             from: "private func focusReactionChip(", to: "func electedCardBackground(")
        XCTAssertTrue(chip.contains("BubbleReactionsOverlay.pillAccessibilityLabel(reaction)"),
                      "le libellé de la pastille Focal dit « vous avez réagi », comme celui de la bulle")
    }

    func test_commentReactionChip_tellsVoiceOverTheReactionIsMine() {
        let others = BubbleReactionsOverlay.mineAccessibilityLabel("🔥", isMine: false)
        let mine = BubbleReactionsOverlay.mineAccessibilityLabel("🔥", isMine: true)
        XCTAssertEqual(others, "🔥")
        XCTAssertTrue(mine.hasPrefix("🔥"), "la mienne s'ajoute au nom, sans le remplacer")
        XCTAssertGreaterThan(mine.count, others.count)
    }

    func test_commentReactionChip_readsItsLabelFromTheSharedLaw() throws {
        let chip = try slice(try source(Self.views + "CommentRowParts.swift"),
                             from: "private struct CommentReactionChip: View", to: "private func react()")
        XCTAssertTrue(chip.contains("BubbleReactionsOverlay.mineAccessibilityLabel(entry.emoji, isMine: entry.isMine)"))
    }
}
