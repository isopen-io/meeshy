import XCTest
@testable import MeeshyUI
@testable import MeeshySDK

@MainActor
final class AvatarContextTests: XCTestCase {

    // MARK: - Size

    func test_size_storyTray_returns88() {
        // Doublé 2026-05-27 (demande user — le trail story = CTA principal).
        XCTAssertEqual(AvatarContext.storyTray.size, 88)
    }

    func test_size_storyViewer_returns44() {
        XCTAssertEqual(AvatarContext.storyViewer.size, 44)
    }

    func test_size_storyTrayCompact_returns36() {
        // Mini-trail épinglée dans le header collapsé. 44 pt + anneau de 6
        // débordaient la barre de 60 pt : le sticker de section opaque rognait
        // le bas des cercles (directive 2026-08-22 : « réduire la taille des
        // cercles pour que ce ne soit pas coupé »). 36 + 6 = 42 laisse 14 pt.
        XCTAssertEqual(AvatarContext.storyTrayCompact.size, 36)
    }

    func test_size_feedComposer_returns36() {
        XCTAssertEqual(AvatarContext.feedComposer.size, 36)
    }

    func test_size_postAuthor_returns44() {
        XCTAssertEqual(AvatarContext.postAuthor.size, 44)
    }

    func test_size_postComment_returns28() {
        XCTAssertEqual(AvatarContext.postComment.size, 28)
    }

    func test_size_postReaction_returns20() {
        XCTAssertEqual(AvatarContext.postReaction.size, 20)
    }

    func test_size_messageBubble_returns32() {
        XCTAssertEqual(AvatarContext.messageBubble.size, 32)
    }

    func test_size_typingIndicator_returns24() {
        XCTAssertEqual(AvatarContext.typingIndicator.size, 24)
    }

    func test_size_conversationList_returns52() {
        XCTAssertEqual(AvatarContext.conversationList.size, 52)
    }

    func test_size_conversationHeaderCollapsed_returns44() {
        XCTAssertEqual(AvatarContext.conversationHeaderCollapsed.size, 44)
    }

    func test_size_conversationHeaderExpanded_returns44() {
        XCTAssertEqual(AvatarContext.conversationHeaderExpanded.size, 44)
    }

    func test_size_conversationHeaderStacked_returns28() {
        XCTAssertEqual(AvatarContext.conversationHeaderStacked.size, 28)
    }

    func test_size_recentParticipant_returns20() {
        XCTAssertEqual(AvatarContext.recentParticipant.size, 20)
    }

    func test_size_profileBanner_returns90() {
        XCTAssertEqual(AvatarContext.profileBanner.size, 90)
    }

    func test_size_profileEdit_returns80() {
        XCTAssertEqual(AvatarContext.profileEdit.size, 80)
    }

    func test_size_profileSheet_returns80() {
        XCTAssertEqual(AvatarContext.profileSheet.size, 80)
    }

    func test_size_userListItem_returns44() {
        XCTAssertEqual(AvatarContext.userListItem.size, 44)
    }

    func test_size_notification_returns44() {
        XCTAssertEqual(AvatarContext.notification.size, 44)
    }

    func test_size_custom_returnsProvidedValue() {
        XCTAssertEqual(AvatarContext.custom(100).size, 100)
        XCTAssertEqual(AvatarContext.custom(15).size, 15)
    }

    // MARK: - showsStoryRing

    func test_showsStoryRing_trueForStoryTray() {
        XCTAssertTrue(AvatarContext.storyTray.showsStoryRing)
    }

    func test_showsStoryRing_trueForConversationList() {
        XCTAssertTrue(AvatarContext.conversationList.showsStoryRing)
    }

    func test_showsStoryRing_trueForMessageBubble() {
        XCTAssertTrue(AvatarContext.messageBubble.showsStoryRing)
    }

    func test_showsStoryRing_trueForRecentParticipant() {
        XCTAssertTrue(AvatarContext.recentParticipant.showsStoryRing)
    }

    func test_showsStoryRing_trueForCustom() {
        XCTAssertTrue(AvatarContext.custom(50).showsStoryRing)
    }

    func test_showsStoryRing_falseForStoryViewer() {
        XCTAssertFalse(AvatarContext.storyViewer.showsStoryRing)
    }

    /// #24936 — l'auteur d'un commentaire porte son anneau comme partout ailleurs.
    func test_showsStoryRing_trueForPostComment() {
        XCTAssertTrue(AvatarContext.postComment.showsStoryRing)
    }

    func test_showsStoryRing_falseForPostReaction() {
        XCTAssertFalse(AvatarContext.postReaction.showsStoryRing)
    }

    func test_showsStoryRing_falseForTypingIndicator() {
        XCTAssertFalse(AvatarContext.typingIndicator.showsStoryRing)
    }

    func test_showsStoryRing_falseForProfileEdit() {
        XCTAssertFalse(AvatarContext.profileEdit.showsStoryRing)
    }

    // MARK: - showsMoodBadge

    func test_showsMoodBadge_trueForMessageBubble() {
        XCTAssertTrue(AvatarContext.messageBubble.showsMoodBadge)
    }

    func test_showsMoodBadge_trueForProfileBanner() {
        XCTAssertTrue(AvatarContext.profileBanner.showsMoodBadge)
    }

    func test_showsMoodBadge_trueForRecentParticipant() {
        XCTAssertTrue(AvatarContext.recentParticipant.showsMoodBadge)
    }

    /// #24936 — l'auteur d'un commentaire porte son humeur comme partout ailleurs.
    func test_showsMoodBadge_trueForPostComment() {
        XCTAssertTrue(AvatarContext.postComment.showsMoodBadge)
    }

    func test_showsMoodBadge_falseForUserListItem() {
        XCTAssertFalse(AvatarContext.userListItem.showsMoodBadge)
    }

    func test_showsMoodBadge_falseForNotification() {
        XCTAssertFalse(AvatarContext.notification.showsMoodBadge)
    }

    // MARK: - storyViewerRow (who-viewed list: mood + presence, no ring)

    func test_storyViewerRow_size_returns44() {
        XCTAssertEqual(AvatarContext.storyViewerRow.size, 44)
    }

    func test_storyViewerRow_hidesStoryRing() {
        XCTAssertFalse(AvatarContext.storyViewerRow.showsStoryRing)
    }

    func test_storyViewerRow_showsMoodBadge() {
        XCTAssertTrue(AvatarContext.storyViewerRow.showsMoodBadge)
    }

    func test_storyViewerRow_isTappable() {
        XCTAssertTrue(AvatarContext.storyViewerRow.isTappable)
    }

    // MARK: - isTappable

    func test_isTappable_falseForPostReaction() {
        XCTAssertFalse(AvatarContext.postReaction.isTappable)
    }

    func test_isTappable_falseForTypingIndicator() {
        XCTAssertFalse(AvatarContext.typingIndicator.isTappable)
    }

    func test_isTappable_trueForConversationList() {
        XCTAssertTrue(AvatarContext.conversationList.isTappable)
    }

    // MARK: - defaultPulse

    func test_defaultPulse_trueForMessageBubble() {
        XCTAssertTrue(AvatarContext.messageBubble.defaultPulse)
    }

    func test_defaultPulse_trueForProfileBanner() {
        XCTAssertTrue(AvatarContext.profileBanner.defaultPulse)
    }

    func test_defaultPulse_falseForConversationList() {
        XCTAssertFalse(AvatarContext.conversationList.defaultPulse)
    }

    func test_defaultPulse_falseForStoryTray() {
        XCTAssertFalse(AvatarContext.storyTray.defaultPulse)
    }

    // MARK: - shadowRadius

    func test_shadowRadius_zeroForPostReaction() {
        XCTAssertEqual(AvatarContext.postReaction.shadowRadius, 0)
    }

    func test_shadowRadius_fourForMessageBubble() {
        XCTAssertEqual(AvatarContext.messageBubble.shadowRadius, 4)
    }

    /// **Aucune ombre sur l'avatar d'une rangée de liste** (#7010).
    ///
    /// Une ombre portée sur un cercle force une passe hors écran PAR RANGÉE :
    /// sur un fil de conversations qui défile, c'est une composition de plus
    /// par avatar visible, à chaque image. `.conversationList` tombait dans
    /// `default` et payait 8 — le plus gros rayon de la table — sans qu'aucune
    /// décision de design ne l'ait posé.
    func test_shadowRadius_zeroForConversationList() {
        XCTAssertEqual(AvatarContext.conversationList.shadowRadius, 0)
    }

    /// Un décalage sans rayon ne dessine rien : les deux tables doivent tomber
    /// ensemble, sinon le cas garde un `y` pour une ombre qui n'existe plus.
    func test_shadowY_zeroForConversationList() {
        XCTAssertEqual(AvatarContext.conversationList.shadowY, 0)
    }

    func test_shadowRadius_twelveForProfileBanner() {
        XCTAssertEqual(AvatarContext.profileBanner.shadowRadius, 12)
    }

    // MARK: - Derived Metrics (storyTray)

    func test_ringSize_storyTray_isSizePlus6() {
        XCTAssertEqual(AvatarContext.storyTray.ringSize, 94) // 88 + 6 (size doublé 2026-05-27)
    }

    func test_initialFont_storyTray_isSizeTimes038() {
        XCTAssertEqual(AvatarContext.storyTray.initialFont, 88 * 0.38, accuracy: 0.01)
    }

    func test_ringWidth_storyTray_is07() {
        XCTAssertEqual(AvatarContext.storyTray.ringWidth, 0.7)
    }

    func test_storyTrayCompact_keepsStoryStyling() {
        // La variante compacte garde l'anneau story + le mood badge, juste plus
        // fin et à taille 36. Le repère est passé de 44 à 36 le 2026-08-22 avec le
        // rétrécissement des anneaux : le badge suit la taille du contexte, par la
        // loi `AvatarAdornments` (#22622), il ne la fige pas.
        XCTAssertTrue(AvatarContext.storyTrayCompact.showsStoryRing)
        XCTAssertTrue(AvatarContext.storyTrayCompact.showsMoodBadge)
        XCTAssertEqual(AvatarContext.storyTrayCompact.ringWidth, 1.5)
        XCTAssertEqual(AvatarContext.storyTrayCompact.badgeSize, 36 * 0.42, accuracy: 0.01)
        XCTAssertEqual(AvatarContext.storyTrayCompact.badgeSize,
                       CGFloat(AvatarAdornments.resolve(nominal: 36).mood.side), accuracy: 0.001)
        XCTAssertNotEqual(
            AvatarContext.storyTrayCompact.badgeSize,
            AvatarContext.storyTray.badgeSize,
            "les deux rails lisent la même loi, chacun à sa taille"
        )
    }

    func test_ringWidth_nonStoryTray_useSizeThreshold() {
        XCTAssertEqual(AvatarContext.messageBubble.ringWidth, 1.5) // 32 <= 32
        XCTAssertEqual(AvatarContext.conversationList.ringWidth, 2.5) // 52 > 32
    }

    func test_badgeSize_storyTray() {
        // L'humeur du grand rail suit la loi comme partout (#22622) : plus de 32 figé.
        XCTAssertEqual(AvatarContext.storyTray.badgeSize, 29.568, accuracy: 0.01)
        XCTAssertEqual(AvatarContext.storyTray.badgeSize,
                       CGFloat(AvatarAdornments.resolve(nominal: 88).mood.side), accuracy: 0.001)
    }

    func test_onlineDotSize_storyTray() {
        // Au-delà du genou de la loi, le point grandit moins vite que l'avatar.
        XCTAssertEqual(AvatarContext.storyTray.onlineDotSize, 18.304, accuracy: 0.01)
        XCTAssertEqual(AvatarContext.storyTray.onlineDotSize,
                       CGFloat(AvatarAdornments.resolve(nominal: 88).presence.diameter), accuracy: 0.001)
    }

    func test_everyContext_readsItsBadgesFromTheLaw_onItsOwnSize() {
        let contexts: [AvatarContext] = [
            .storyTray, .storyTrayCompact, .storyViewer, .conversationList, .messageBubble, .postComment,
            .typingIndicator, .postReaction, .profileBanner, .profileSheet, .custom(64),
        ]
        for context in contexts {
            let law = AvatarAdornments.resolve(nominal: Double(context.size))
            XCTAssertEqual(context.badgeLayout.footprint, context.size)
            XCTAssertEqual(context.badgeSize, CGFloat(law.mood.side), accuracy: 0.001, "\(context)")
            XCTAssertEqual(context.onlineDotSize, CGFloat(law.presence.diameter), accuracy: 0.001, "\(context)")
        }
    }

    // MARK: - makeInitials (memoized, behaviour preserved)

    func test_makeInitials_twoWords_takesFirstLetterOfEach() {
        XCTAssertEqual(MeeshyAvatar.makeInitials(from: "Ada Lovelace"), "AL")
    }

    func test_makeInitials_singleWord_takesFirstLetter() {
        XCTAssertEqual(MeeshyAvatar.makeInitials(from: "Bjarne"), "B")
    }

    func test_makeInitials_threePlusWords_takesOnlyFirstTwo() {
        XCTAssertEqual(MeeshyAvatar.makeInitials(from: "Jean Charles Mbiada"), "JC")
    }

    func test_makeInitials_accentedName_uppercasesAndKeepsDiacritics() {
        XCTAssertEqual(MeeshyAvatar.makeInitials(from: "Élodie Çağ"), "ÉÇ")
    }

    func test_makeInitials_emptyName_returnsEmpty() {
        XCTAssertEqual(MeeshyAvatar.makeInitials(from: ""), "")
    }

    // #8143 — un nom de carnet porte parenthèses, emojis, ponctuation : les
    // initiales ne retiennent que des LETTRES.

    func test_makeInitials_parenthesizedNickname_keepsOnlyLetters() {
        XCTAssertEqual(MeeshyAvatar.makeInitials(from: "Théo (foot)"), "TF")
    }

    func test_makeInitials_emojiAndPunctuation_areSkipped() {
        XCTAssertEqual(MeeshyAvatar.makeInitials(from: "🎉 Nadia"), "N")
        XCTAssertEqual(MeeshyAvatar.makeInitials(from: "\"Maman\" ❤️"), "M")
        XCTAssertEqual(MeeshyAvatar.makeInitials(from: "  Lina   Diallo "), "LD")
    }

    func test_makeInitials_noLetterAtAll_fallsBackToTheFirstCharacter() {
        XCTAssertEqual(MeeshyAvatar.makeInitials(from: "😀"), "😀")
    }
}
