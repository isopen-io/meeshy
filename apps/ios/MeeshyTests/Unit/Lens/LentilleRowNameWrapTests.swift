import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #24919 — « les conversations avec les noms longs doivent s'écrire sur une
/// ou deux lignes si nécessaire, laisser de la place à gauche et droite pour
/// les autres tags d'information ! Toutes les informations à afficher doivent
/// être visibles dans le row sans déborder ou être coupées ! » (porteur,
/// 2026-12-19).
///
/// Deux étages de témoins : la LOI pure de hauteur (`LentilleRowLayoutLaw`),
/// puis la rangée RÉELLE montée dans un `UIHostingController` et mesurée — un
/// nom long doit la faire grandir d'une ligne de nom, au repos comme sous la
/// loupe, et un nom court la laisser à sa hauteur de toujours.
///
/// Nommage : aucun jeton de `FINAL_PHASE_CLASS_PATTERN` (pas « Conversation »)
/// — suite sans état partagé, phase 1.
@MainActor
final class LentilleRowNameWrapTests: XCTestCase {

    private static let pinnedDate = Date(timeIntervalSince1970: 1_700_000_000)
    private static let longName = "Ami Commun de la Recette avec un Nom Très Très Long"

    private func makeConversation(
        title: String,
        unreadCount: Int = 0,
        isPinned: Bool = false,
        isMuted: Bool = false,
        reaction: String? = nil,
        tags: [MeeshyConversationTag] = []
    ) -> MeeshyConversation {
        MeeshyConversation(
            id: "conv-wrap",
            identifier: "conv-wrap",
            type: .group,
            title: title,
            lastMessageAt: Self.pinnedDate,
            createdAt: Self.pinnedDate,
            updatedAt: Self.pinnedDate,
            unreadCount: unreadCount,
            lastMessagePreview: "Un aperçu de dernier message assez long pour remplir sa ligne entière",
            tags: tags,
            isPinned: isPinned,
            isMuted: isMuted,
            reaction: reaction
        )
    }

    private func height(
        of row: LentilleConversationRow,
        width: CGFloat,
        dynamicTypeSize: DynamicTypeSize = .large
    ) -> CGFloat {
        let host = UIHostingController(rootView: row.environment(\.dynamicTypeSize, dynamicTypeSize))
        return host.sizeThatFits(in: CGSize(width: width, height: .greatestFiniteMagnitude)).height
    }

    private func row(_ conversation: MeeshyConversation, width: CGFloat, magnified: Bool = false) -> LentilleConversationRow {
        LentilleConversationRow(
            conversation: conversation,
            availableWidth: width,
            magnification: magnified ? LentilleMagnification(now: Self.pinnedDate) : nil
        )
    }

    // MARK: - La loi pure

    func test_nameLineLimit_isTwo() {
        XCTAssertEqual(LentilleRowLayoutLaw.nameLineLimit, 2)
    }

    func test_nameExtraHeight_isExactlyOneNameLine_wheneverTheHeaderWraps() {
        XCTAssertEqual(LentilleRowLayoutLaw.nameExtraHeight(wrapped: 41, singleLine: 20.5, nameLineHeight: 20.5), 20.5)
        XCTAssertEqual(
            LentilleRowLayoutLaw.nameExtraHeight(wrapped: 40, singleLine: 24.33, nameLineHeight: 20),
            20,
            "un badge plus haut que le texte n'ampute pas la seconde ligne : la hauteur ne dépend pas des tags"
        )
        XCTAssertEqual(LentilleRowLayoutLaw.nameExtraHeight(wrapped: 20.5, singleLine: 20.5, nameLineHeight: 20.5), 0)
        XCTAssertEqual(LentilleRowLayoutLaw.nameExtraHeight(wrapped: 20.8, singleLine: 20.5, nameLineHeight: 20.5), 0, "un arrondi n'est pas une ligne")
        XCTAssertEqual(LentilleRowLayoutLaw.nameExtraHeight(wrapped: 18, singleLine: 20.5, nameLineHeight: 20.5), 0, "jamais négative")
    }

    func test_layoutHeight_isTheScaledRowPlusTheExtraNameLine() {
        XCTAssertEqual(LentilleRowLayoutLaw.layoutHeight(for: .large, nameExtraHeight: 0), LentilleMetrics.Row.height)
        XCTAssertEqual(LentilleRowLayoutLaw.layoutHeight(for: .large, nameExtraHeight: 20.5), LentilleMetrics.Row.height + 20.5)
        XCTAssertEqual(
            LentilleRowLayoutLaw.layoutHeight(for: .accessibility3, nameExtraHeight: 30),
            LentilleMetrics.Row.height(for: .accessibility3) + 30
        )
        XCTAssertEqual(LentilleRowLayoutLaw.layoutHeight(for: .large, nameExtraHeight: -4), LentilleMetrics.Row.height)
    }

    func test_columnWidth_leavesTheAvatarAndItsGap() {
        let avatar: CGFloat = 47
        let content = 375 - 2 * LentilleMetrics.Row.paddingHorizontal
        XCTAssertEqual(
            LentilleRowLayoutLaw.columnWidth(contentWidth: content, avatarWidth: avatar),
            content - avatar - MeeshySpacing.md
        )
        XCTAssertEqual(LentilleRowLayoutLaw.columnWidth(contentWidth: 40, avatarWidth: avatar), 0, "jamais négative")
    }

    func test_contentHeight_isTheLayoutHeightInsideTheVerticalPadding() {
        XCTAssertEqual(
            LentilleRowLayoutLaw.contentHeight(for: .large, nameExtraHeight: 20),
            LentilleMetrics.Row.height + 20 - 2 * LentilleMetrics.Row.paddingVertical
        )
    }

    // MARK: - La rangée réelle, mesurée

    func test_shortName_keepsTheRestHeight() {
        let measured = height(of: row(makeConversation(title: "Equipe"), width: 375), width: 375)
        XCTAssertEqual(measured, LentilleMetrics.Row.height, accuracy: 0.5)
    }

    func test_longName_onAnSE_growsTheRowByOneNameLine_neverMore() {
        let measured = height(of: row(makeConversation(title: Self.longName), width: 320), width: 320)
        XCTAssertGreaterThan(measured, LentilleMetrics.Row.height + 10, "le nom long passe sur DEUX lignes : la rangée lui fait la place")
        XCTAssertLessThan(measured, LentilleMetrics.Row.height + 30, "une seule ligne de plus, jamais trois")
    }

    func test_longName_withEveryTag_stillGrowsByExactlyOneNameLine() {
        let tags = [
            MeeshyConversationTag(name: "travail", color: "#FF0000"),
            MeeshyConversationTag(name: "famille", color: "#00FF00"),
            MeeshyConversationTag(name: "amis", color: "#0000FF")
        ]
        let bare = height(of: row(makeConversation(title: Self.longName), width: 320), width: 320)
        let tagged = height(
            of: row(makeConversation(title: Self.longName, unreadCount: 128, isPinned: true, isMuted: true, reaction: "⭐️", tags: tags), width: 320),
            width: 320
        )
        XCTAssertEqual(tagged, bare, accuracy: 0.5, "les tags prennent leur place, le nom cède — sans troisième ligne")
    }

    func test_magnification_neverChangesTheLayoutHeight_evenForATwoLineName() {
        let conversation = makeConversation(title: Self.longName, tags: [MeeshyConversationTag(name: "travail", color: "#FF0000")])
        for width in [CGFloat(320), 375, 430] {
            let rest = height(of: row(conversation, width: width), width: width)
            let magnified = height(of: row(conversation, width: width, magnified: true), width: width)
            XCTAssertEqual(magnified, rest, accuracy: 0.5, "largeur \(width) : la loupe ne fait jamais sauter la liste")
        }
    }

    func test_largeDynamicType_growsTheRow_andAddsTheWrappedNameOnTop() {
        let short = height(of: row(makeConversation(title: "Equipe"), width: 375), width: 375, dynamicTypeSize: .accessibility3)
        XCTAssertGreaterThanOrEqual(short, LentilleMetrics.Row.height(for: .accessibility3) - 0.5)
        let long = height(of: row(makeConversation(title: Self.longName), width: 375), width: 375, dynamicTypeSize: .accessibility3)
        XCTAssertGreaterThan(long, short + 10)
    }

    // MARK: - Gardes de forme : le nom cède, les tags gardent leur taille

    private func rowCode() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Lens/Row/LentilleConversationRow.swift")
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    private func headerLine(_ code: String) throws -> Substring {
        let start = try XCTUnwrap(code.range(of: "private var headerLine: some View {"))
        let rest = start.upperBound..<code.endIndex
        let end = try XCTUnwrap(
            ["\n    private func ", "\n    private var "].compactMap { code.range(of: $0, range: rest)?.lowerBound }.min()
        )
        return code[start.lowerBound..<end]
    }

    func test_name_wrapsOnTwoLines_andNoLongerOutranksTheTags() throws {
        let header = try headerLine(try rowCode())
        XCTAssertTrue(header.contains(".lineLimit(LentilleRowLayoutLaw.nameLineLimit)"))
        XCTAssertFalse(header.contains(".lineLimit(1)"), "aucun texte de la ligne du nom n'est rogné à une ligne")
    }

    func test_everyTagOfTheNameLine_keepsItsIdealSize() throws {
        let code = try rowCode()
        let header = try headerLine(code)
        XCTAssertEqual(header.components(separatedBy: "tagGlyph(").count - 1, 3, "épingle, sourdine, favori")
        XCTAssertTrue(
            code.contains("Text(glyph)\n            .font(MeeshyFont.relative(LentilleMetrics.Tags.emojiSize))\n            .fixedSize()"),
            "chaque glyphe garde sa taille idéale : c'est le nom qui cède"
        )
        XCTAssertTrue(header.contains("tagPastilles\n                .fixedSize()"))
        XCTAssertTrue(code.contains("LentilleLiveCallBadge(liveCall: liveCall, accentColorHex: accentColorHex)\n            .fixedSize()"))
        XCTAssertTrue(code.contains("joinLiveCallButton\n                .fixedSize()"))
        XCTAssertTrue(header.contains("UnreadCountBadge(count: conversation.userState.unreadCount, isDark: isDark)\n                        .fixedSize()"))
        XCTAssertFalse(code.contains(".layoutPriority("), "aucune priorité ne fait passer le nom devant ses tags")
    }

    func test_row_isSizedByTheLaw_notByAFixedFrame() throws {
        let code = try rowCode()
        XCTAssertTrue(code.contains("LentilleRowLayout("), "la hauteur vient de la loi, mesurée sur la ligne du nom")
        XCTAssertFalse(code.contains(".frame(height: LentilleMetrics.Row.height(for: dynamicTypeSize))"), "plus de hauteur figée qui couperait la seconde ligne")
    }
}
