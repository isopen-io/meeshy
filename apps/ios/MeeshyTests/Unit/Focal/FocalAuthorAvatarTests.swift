import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// #24679 — l'avatar de l'auteur, dans le fil Focal et Script :
/// - dans une conversation à PLUSIEURS, il porte la pastille de cercle de la
///   personne pour moi (`senderCircleUserId`), à une taille où la loi la peint ;
/// - son appui long ouvre le menu de la personne, et SEULEMENT lui : il réclame
///   la pression, le menu du message ne s'ouvre pas avec le sien.
///
/// Le rendu (menu système, réclamation, environnement d'une cellule UIKit) ne
/// s'inspecte pas sans monter la rangée : il se garde par la source.
@MainActor
final class FocalAuthorAvatarTests: XCTestCase {

    private func makeContent(isMe: Bool) -> BubbleContent {
        BubbleContent(
            messageId: "m1", kind: .standard, text: nil, translation: nil, reply: nil,
            attachments: .none, location: nil, protection: .unprotected, isBlurred: false,
            isViewOnce: false, isPinned: false, forwardAttribution: nil, editedAt: nil,
            isEditSaving: false, hasEditHistory: false, reactions: [],
            meta: BubbleContent.Meta(timeString: "10:41", deliveryStatus: nil),
            isMe: isMe, senderName: "Ali", callNotice: nil, joinNotice: nil
        )
    }

    private func makeInput(isDirect: Bool, isMe: Bool = false, isAnonymous: Bool = false,
                           senderUserId: String? = "u-ali") -> FocalRowInput {
        var input = FocalRowInput(
            localId: "m1", serverId: "s1", content: makeContent(isMe: isMe), density: .focal,
            isFirstInGroup: true, senderId: "p-ali", senderDisplayName: "Ali", senderUsername: "ali",
            senderAvatarURL: nil, senderThumbHash: nil, senderColorHex: "#31B6BA",
            senderPresence: .online, senderStoryRing: .none, senderMoodEmoji: nil,
            senderIsAnonymous: isAnonymous,
            accentHex: "#31B6BA", isDark: false, isDirect: isDirect, isRightToLeft: false,
            isOptimistic: false, isAgentAuthored: false, showsAgentGrammar: false,
            highlightSearchTerm: nil, mentionDisplayNames: [:],
            activeDisplayLangCode: "en", voiceConsentMissing: false,
            transcription: nil, translatedAudios: [], allAudioItems: [], conversationName: "Conv"
        )
        input.senderUserId = senderUserId
        return input
    }

    // MARK: - La pastille de cercle : conversations à plusieurs, l'autre, un compte

    func test_senderCircleUserId_groupMember_isTheirAccount() {
        XCTAssertEqual(makeInput(isDirect: false).senderCircleUserId, "u-ali")
    }

    func test_senderCircleUserId_groupMemberWithoutServedAccount_fallsBackOnTheSenderKey() {
        XCTAssertEqual(makeInput(isDirect: false, senderUserId: nil).senderCircleUserId, "p-ali")
    }

    func test_senderCircleUserId_directConversation_paintsNoCircle() {
        XCTAssertNil(makeInput(isDirect: true).senderCircleUserId)
    }

    func test_senderCircleUserId_myOwnMessage_paintsNoCircle() {
        XCTAssertNil(makeInput(isDirect: false, isMe: true).senderCircleUserId)
    }

    func test_senderCircleUserId_visitorWithoutAccount_paintsNoCircle() {
        XCTAssertNil(makeInput(isDirect: false, isAnonymous: true).senderCircleUserId)
    }

    // MARK: - Une taille où la loi PEINT la pastille

    func test_authorAvatarDiameter_direct_keepsTheRowSize() {
        XCTAssertEqual(makeInput(isDirect: true).authorAvatarDiameter(FocalMetrics.Avatar.size), FocalMetrics.Avatar.size)
    }

    func test_authorAvatarDiameter_group_growsUntilTheLawDrawsTheCircle() {
        let diameter = makeInput(isDirect: false).authorAvatarDiameter(FocalMetrics.Avatar.size)

        XCTAssertFalse(AvatarBadgeLayout(footprint: FocalMetrics.Avatar.size).drawsCircle,
                       "à la cote de rangée, la loi ne peint pas la pastille : le témoin n'aurait rien à prouver")
        XCTAssertTrue(AvatarBadgeLayout(footprint: diameter).drawsCircle)
    }

    /// La rangée ne change jamais de hauteur : l'avatar grandi, anneau de story
    /// compris, tient dans la réserve fixe de l'en-tête.
    func test_authorAvatarDiameter_group_staysInsideTheHeaderReserve() {
        let diameter = makeInput(isDirect: false).authorAvatarDiameter(FocalMetrics.Avatar.size)

        XCTAssertLessThanOrEqual(AvatarContext.custom(diameter).ringSize, FocalMetrics.Focus.avatarSize)
    }

    func test_authorAvatarDiameter_group_neverShrinksALargerChip() {
        let chip = FocalMetrics.FocusStrip.identityAvatarSize + 10
        XCTAssertEqual(makeInput(isDirect: false).authorAvatarDiameter(chip), chip)
    }

    // MARK: - Gardes de montage

    func test_identityHeader_avatarCarriesThePersonMenu_andClaimsTheLongPress() throws {
        let header = try normalized("Meeshy/Features/Focal/Row/FocalIdentityHeader.swift")

        XCTAssertTrue(header.contains("personId: personId,"), "l'avatar connaît sa personne : il compose le menu de la loi")
        XCTAssertFalse(header.contains("contextMenuItems:"), "aucun menu écrit à la main : la loi #24911 le compose")
        XCTAssertTrue(header.contains(".modifier(MessageAvatarPressClaim(hasMenu: PersonAvatarMenu.claimsLongPress("),
                      "l'appui long de l'avatar réclame la pression : le menu du message ne s'ouvre pas avec le sien")
        XCTAssertTrue(header.contains("circleUserId: circleUserId"))
        XCTAssertTrue(header.contains("ring: senderRing,"), "la décoration équipée reste portée par l'avatar")
    }

    func test_bothFocalHeaders_passTheCircleAndTheStory() throws {
        let row = try normalized("Meeshy/Features/Focal/Row/FocalRow.swift")
            + " " + normalized("Meeshy/Features/Focal/Row/FocalFocusChrome.swift")

        XCTAssertEqual(row.components(separatedBy: "circleUserId: input.senderCircleUserId").count - 1, 2,
                       "l'en-tête de rangée et la chip du message magnifié")
        XCTAssertEqual(row.components(separatedBy: "avatarDiameter: input.authorAvatarDiameter(").count - 1, 2)
    }

    /// Une cellule du fil est une `UIHostingConfiguration` : l'environnement
    /// SwiftUI racine ne la traverse pas. Sans ce relais, aucune pastille de
    /// cercle ne se peint dans le fil, quels que soient les liens servis.
    func test_messageCells_relayTheCircleDirectoryAndTheConversation() throws {
        let rows = try normalized("Meeshy/Features/Main/Views/MessageListViewController+Rows.swift")
        XCTAssertTrue(rows.contains(".modifier(AvatarPersonRelay(levels: AvatarCircleDirectory.shared.levels, "
                                    + "conversation: self.conversationViewModel?.currentConversation))"),
                      "les cellules reçoivent les cercles, les portes de l'app et la directe ouverte (#24911)")

        let directory = try normalized("Meeshy/Features/Contacts/AvatarCircleDirectory.swift")
        XCTAssertTrue(directory.contains("static let shared = AvatarCircleDirectory()"),
                      "la racine et les cellules lisent le MÊME annuaire")
    }

    func test_bubbleFooter_offersTheSamePersonMenu() throws {
        let footer = try normalized("Meeshy/Features/Main/Views/Bubble/BubbleFooter.swift")
        XCTAssertTrue(footer.contains("personId: sender.personId,"))
        XCTAssertFalse(footer.contains("contextMenuItems:"))
    }

    // MARK: - Au plus grand texte, la ligne est au nom (#26572)

    private func photo(name: String, width: CGFloat) throws -> Data {
        let wand = FocalAuthorWand.offeredIds.map { MessageEditMenuAction(id: $0, title: $0) {} }
        let header = FocalIdentityHeader(
            isMe: false, senderDisplayName: name, senderUsername: nil, senderAvatarURL: nil, senderThumbHash: nil,
            senderColorHex: "#31B6BA", senderPresence: .offline, senderStoryRing: .none, senderMoodEmoji: nil,
            profileUser: ProfileSheetUser(username: "linh"), isDark: false, wandActions: wand)
        let renderer = ImageRenderer(content: header.frame(width: width).dynamicTypeSize(.accessibility5)
            .environmentObject(FocalTimestampRevealState()))
        renderer.scale = 2
        return try XCTUnwrap(renderer.uiImage?.pngData())
    }

    func test_header_atTheLargestText_keepsTheLastLetterOfTheName() throws {
        for width: CGFloat in [327, 354] {
            XCTAssertNotEqual(try photo(name: "Linh Nguyen", width: width), try photo(name: "Linh Nguyeo", width: width),
                              "le nom se lit jusqu'à sa dernière lettre à \(width) pt")
        }
    }

    private func normalized(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(relativePath)
        let source = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        return source.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }
}
