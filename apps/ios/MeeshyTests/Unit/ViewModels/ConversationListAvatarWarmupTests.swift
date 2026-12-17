import XCTest
import MeeshySDK
@testable import Meeshy

/// **Les avatars des premières lignes se décodent avant que la liste se peigne** (#24180).
///
/// Le préchauffage ne sert que s'il décode l'image que la ligne affichera : celle du pair pour
/// un direct, celle de la conversation pour un groupe, dans l'ordre de la liste.
final class ConversationListAvatarWarmupTests: XCTestCase {

    private func makeConversation(
        id: String,
        type: MeeshyConversation.ConversationType,
        avatar: String? = nil,
        participantAvatarURL: String? = nil
    ) -> MeeshyConversation {
        MeeshyConversation(
            id: id, identifier: "id-\(id)", type: type,
            avatar: avatar, participantAvatarURL: participantAvatarURL
        )
    }

    func test_avatarURL_direct_isThePeersAvatar_groupIsTheConversations() {
        let direct = makeConversation(id: "d", type: .direct, avatar: "conv-d.jpg", participantAvatarURL: "pair.jpg")
        let group = makeConversation(id: "g", type: .group, avatar: "groupe.jpg", participantAvatarURL: "ignore.jpg")

        XCTAssertEqual(ConversationListAvatarWarmup.avatarURL(of: direct), "pair.jpg")
        XCTAssertEqual(ConversationListAvatarWarmup.avatarURL(of: group), "groupe.jpg")
    }

    func test_avatarURLs_keepsTheListOrder_skipsMissingAvatars_andStopsAtTheLimit() {
        let conversations = [
            makeConversation(id: "1", type: .direct, participantAvatarURL: "a.jpg"),
            makeConversation(id: "2", type: .group),
            makeConversation(id: "3", type: .group, avatar: "b.jpg"),
            makeConversation(id: "4", type: .direct, participantAvatarURL: "c.jpg"),
        ]

        XCTAssertEqual(ConversationListAvatarWarmup.avatarURLs(of: conversations, limit: 3), ["a.jpg", "b.jpg"])
    }

    func test_theRowAvatar_readsTheSameURLAsTheWarmup() throws {
        let source = try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("Meeshy/Features/Main/Views/ConversationRowAvatar.swift"),
            encoding: .utf8
        )

        XCTAssertTrue(
            source.contains("avatarURL: ConversationListAvatarWarmup.avatarURL(of: conversation)"),
            "la ligne et le préchauffage lisent l'avatar par la même règle, sinon le préchauffage décode une autre image"
        )
    }

    /// Le catalogue des contours se décodait dans l'image gelée qui pose la liste, à la première
    /// ligne qui lisait un contour : le lancement le décode désormais hors du fil principal.
    func test_theLaunch_decodesTheAvatarRingCatalogOffTheMainThread() throws {
        let source = try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("Meeshy/MeeshyApp+LaunchSequence.swift"),
            encoding: .utf8
        )

        XCTAssertTrue(source.contains("AvatarRingCatalog.prewarm()"))
        XCTAssertFalse(AvatarRingCatalog.shared.packs.isEmpty, "le catalogue embarqué se décode")
    }

    func test_theCachedListIsWarmedBeforeItIsPainted() throws {
        let source = try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
                .appendingPathComponent("Meeshy/Features/Main/ViewModels/ConversationListViewModel+Loading.swift"),
            encoding: .utf8
        )

        XCTAssertTrue(
            source.contains("await ConversationListAvatarWarmup.decode(data)\n            setConversations(data)"),
            "le cache frais ou périmé décode ses avatars avant de peindre la liste"
        )
    }

    /// La liste republie toutes ses lignes à chaque ouverture de conversation (non-lus remis à zéro) :
    /// mesuré sur iPhone, `ConversationRowItem.==` et `renderFingerprint` pesaient 7 % du fil principal
    /// de l'ouverture. L'empreinte se calcule une fois, à la construction de la ligne.
    func test_theRowEquality_readsTheFingerprintComputedOnceAtConstruction() throws {
        let views = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views")
        let rows = try String(contentsOf: views.appendingPathComponent("ConversationListView+Rows.swift"), encoding: .utf8)
        let builder = try String(contentsOf: views.appendingPathComponent("ConversationListView+RowBuilder.swift"), encoding: .utf8)
        let equality = try XCTUnwrap(rows.range(of: "static func == (lhs: ConversationRowItem, rhs: ConversationRowItem) -> Bool {"))

        XCTAssertFalse(rows[equality.upperBound...].prefix(1500).contains("conversation.renderFingerprint"))
        XCTAssertTrue(rows[equality.upperBound...].prefix(400).contains("lhs.renderFingerprint == rhs.renderFingerprint"))
        XCTAssertTrue(builder.contains("renderFingerprint: conversation.renderFingerprint"))
    }
}
