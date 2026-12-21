import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

final class CommentHeartLedgerTests: XCTestCase {

    private func makeComment(id: String, likes: Int = 0, reactions: [String]? = nil) -> FeedComment {
        FeedComment(id: id, author: "alice", authorId: "a1", content: "stub", likes: likes,
                    currentUserReactions: reactions)
    }

    func test_begin_onUnlikedComment_likesOptimisticallyAndLocksTheHeart() {
        var ledger = CommentHeartLedger()

        let wasLiked = ledger.begin("c1")

        XCTAssertEqual(wasLiked, false)
        XCTAssertTrue(ledger.isLiked("c1"))
        XCTAssertTrue(ledger.isInFlight("c1"))
        XCTAssertEqual(ledger.displayedLikes(of: makeComment(id: "c1", likes: 3)), 4)
    }

    func test_begin_whileInFlight_refusesTheSecondTap() {
        var ledger = CommentHeartLedger()
        _ = ledger.begin("c1")

        XCTAssertNil(ledger.begin("c1"))
        XCTAssertTrue(ledger.isLiked("c1"))
    }

    func test_settle_delivered_keepsTheOptimisticHeartAndUnlocks() {
        var ledger = CommentHeartLedger()
        let wasLiked = ledger.begin("c1") ?? true

        ledger.settle("c1", wasLiked: wasLiked, delivered: true)

        XCTAssertTrue(ledger.isLiked("c1"))
        XCTAssertFalse(ledger.isInFlight("c1"))
        XCTAssertEqual(ledger.displayedLikes(of: makeComment(id: "c1", likes: 3)), 4)
    }

    func test_settle_undelivered_rollsTheHeartBack() {
        var ledger = CommentHeartLedger()
        ledger.seed(from: [makeComment(id: "c1", reactions: [MeeshyQuickReactions.heart])])
        let wasLiked = ledger.begin("c1") ?? false

        ledger.settle("c1", wasLiked: wasLiked, delivered: false)

        XCTAssertTrue(ledger.isLiked("c1"))
        XCTAssertFalse(ledger.isInFlight("c1"))
        XCTAssertEqual(ledger.displayedLikes(of: makeComment(id: "c1", likes: 5)), 5)
    }

    func test_displayedLikes_neverGoesBelowZero() {
        var ledger = CommentHeartLedger()
        ledger.seed(from: [makeComment(id: "c1", reactions: [MeeshyQuickReactions.heart])])
        _ = ledger.begin("c1")

        XCTAssertEqual(ledger.displayedLikes(of: makeComment(id: "c1", likes: 0)), 0)
    }

    func test_seed_isAdditiveAndOnlyCountsTheHeart() {
        var ledger = CommentHeartLedger()
        _ = ledger.begin("c0")

        ledger.seed(from: [
            makeComment(id: "c1", reactions: [MeeshyQuickReactions.heart]),
            makeComment(id: "c2", reactions: ["\u{1F525}"]),
        ])

        XCTAssertEqual(ledger.likedIds, ["c0", "c1"])
    }

    func test_reconcile_myReaction_lightsMyHeartAndClearsTheDelta() {
        var ledger = CommentHeartLedger()
        _ = ledger.begin("c1")

        let count = ledger.reconcile(commentId: "c1", count: 7, change: .added, actorUserId: "me", myUserId: "me")

        XCTAssertEqual(count, 7)
        XCTAssertTrue(ledger.isLiked("c1"))
        XCTAssertEqual(ledger.displayedLikes(of: makeComment(id: "c1", likes: count)), 7)
    }

    func test_reconcile_myOwnUnlike_turnsMyHeartOff() {
        var ledger = CommentHeartLedger()
        ledger.seed(from: [makeComment(id: "c1", reactions: [MeeshyQuickReactions.heart])])

        let count = ledger.reconcile(commentId: "c1", count: 2, change: .removed, actorUserId: "me", myUserId: "me")

        XCTAssertEqual(count, 2)
        XCTAssertFalse(ledger.isLiked("c1"))
    }

    /// L'affichage est `likes + delta` : c'est LUI que ce témoin garde. Depuis
    /// #20410 le registre GARDE le delta d'un geste en vol au lieu de l'absorber
    /// dans le compte rendu — l'affichage est le même, et le roster de réacteurs
    /// n'est plus consulté.
    func test_reconcile_aThirdPartyAggregateWhileMyLikeIsInFlight_keepsMyHeartAndCountsIt() {
        var ledger = CommentHeartLedger()
        _ = ledger.begin("c1")

        let count = ledger.reconcile(commentId: "c1", count: 4, change: .added, actorUserId: "other", myUserId: "me")

        XCTAssertTrue(ledger.isLiked("c1"))
        XCTAssertEqual(ledger.displayedLikes(of: makeComment(id: "c1", likes: count)), 5)
    }

    func test_reconcile_aThirdPartyAggregate_neverLightsMyHeart() {
        var ledger = CommentHeartLedger()

        let count = ledger.reconcile(commentId: "c1", count: 1, change: .added, actorUserId: "other", myUserId: "me")

        XCTAssertEqual(count, 1)
        XCTAssertFalse(ledger.isLiked("c1"))
    }

    /// **LE TÉMOIN DE LA COUPE DU ROSTER (#20410).** Un lecteur qui a DÉJÀ aimé
    /// — son cœur posé, rien en vol — reçoit l'agrégat d'un tiers. Le compte du
    /// serveur le compte déjà : l'affichage doit valoir le compte, exactement.
    ///
    /// C'est le cas que l'ancienne implémentation ne tenait que par le ROSTER
    /// (la branche « suis-je nommé parmi les réacteurs ? »), et que la
    /// réparation prescrite par l'issue — retirer les deux branches et garder
    /// « mon cœur est posé ⇒ compte + 1 » — rendait FAUX : un cœur de trop pour
    /// tout lecteur ayant aimé, c'est-à-dire exactement le défaut qu'elle visait.
    func test_reconcile_aThirdPartyAggregate_whenIAlreadyLikedAndNothingIsInFlight_showsTheServerCount() {
        var ledger = CommentHeartLedger()
        ledger.seed(from: [makeComment(id: "c1", reactions: [MeeshyQuickReactions.heart])])

        let count = ledger.reconcile(commentId: "c1", count: 4, change: .added, actorUserId: "other", myUserId: "me")

        XCTAssertEqual(count, 4)
        XCTAssertTrue(ledger.isLiked("c1"), "l'agrégat d'un tiers n'éteint pas mon cœur")
        XCTAssertEqual(
            ledger.displayedLikes(of: makeComment(id: "c1", likes: count)), 4,
            "le compte du serveur me compte déjà — aucun cœur en trop")
    }

    /// Mon propre écho fait autorité même quand mon état local le contredit :
    /// c'est le seul lecteur dont l'appartenance au roster CHANGE, et
    /// `(acteur, direction)` la détermine entièrement.
    func test_reconcile_myOwnEchoFromAnotherDevice_takesTheDirectionOfTheEvent() {
        var ledger = CommentHeartLedger()

        let added = ledger.reconcile(commentId: "c1", count: 3, change: .added, actorUserId: "me", myUserId: "me")
        XCTAssertEqual(added, 3)
        XCTAssertTrue(ledger.isLiked("c1"))

        let removed = ledger.reconcile(commentId: "c1", count: 2, change: .removed, actorUserId: "me", myUserId: "me")
        XCTAssertEqual(removed, 2)
        XCTAssertFalse(ledger.isLiked("c1"))
    }

    /// Une direction illisible ne bouge mon cœur dans AUCUN sens — un défaut
    /// sûr : seul notre propre gateway produit ces événements.
    func test_reconcile_anUnreadableDirection_leavesMyHeartAlone() {
        var ledger = CommentHeartLedger()
        ledger.seed(from: [makeComment(id: "c1", reactions: [MeeshyQuickReactions.heart])])

        let count = ledger.reconcile(commentId: "c1", count: 6, change: nil, actorUserId: "me", myUserId: "me")

        XCTAssertEqual(count, 6)
        XCTAssertTrue(ledger.isLiked("c1"))
    }

    func test_heartChange_readsTheWireActionAndRefusesAnythingElse() {
        XCTAssertEqual(CommentHeartLedger.HeartChange(wireAction: "add"), .added)
        XCTAssertEqual(CommentHeartLedger.HeartChange(wireAction: "remove"), .removed)
        XCTAssertNil(CommentHeartLedger.HeartChange(wireAction: "added"))
        XCTAssertNil(CommentHeartLedger.HeartChange(wireAction: ""))
    }

    func test_reconcile_withoutSignedInUser_takesTheServerCount() {
        var ledger = CommentHeartLedger()
        _ = ledger.begin("c1")

        let count = ledger.reconcile(commentId: "c1", count: 9, change: .added, actorUserId: "x", myUserId: nil)

        XCTAssertEqual(count, 9)
        XCTAssertEqual(ledger.displayedLikes(of: makeComment(id: "c1", likes: count)), 9,
                       "sans session, aucun geste optimiste à préserver : le compte du serveur, seul")
    }

    // MARK: - Quatre réactions (#24713)

    private static let thumbsUp = "\u{1F44D}"

    func test_quickReactions_areHeartLaughThumbsUpThumbsDown_inThatOrder() {
        XCTAssertEqual(CommentQuickReactions.all, [MeeshyQuickReactions.heart, "\u{1F923}", "\u{1F44D}", "\u{1F44E}"])
    }

    func test_begin_onAnotherEmoji_leavesTheHeartAlone() {
        var ledger = CommentHeartLedger()

        let wasMine = ledger.begin("c1", emoji: Self.thumbsUp)

        XCTAssertEqual(wasMine, false)
        XCTAssertTrue(ledger.isLiked("c1", emoji: Self.thumbsUp))
        XCTAssertFalse(ledger.isLiked("c1"))
        XCTAssertNotNil(ledger.begin("c1"), "un tap en vol sur un emoji ne verrouille pas les autres")
    }

    func test_settle_undelivered_rollsBackOnlyItsEmoji() {
        var ledger = CommentHeartLedger()
        _ = ledger.begin("c1")
        ledger.settle("c1", wasLiked: false, delivered: true)
        let wasMine = ledger.begin("c1", emoji: Self.thumbsUp) ?? true

        ledger.settle("c1", emoji: Self.thumbsUp, wasLiked: wasMine, delivered: false)

        XCTAssertFalse(ledger.isLiked("c1", emoji: Self.thumbsUp))
        XCTAssertTrue(ledger.isLiked("c1"))
    }

    func test_seed_marksEveryEmojiTheServerSaysIsMine() {
        var ledger = CommentHeartLedger()

        ledger.seed(from: [makeComment(id: "c1", reactions: [MeeshyQuickReactions.heart, Self.thumbsUp])])

        XCTAssertTrue(ledger.isLiked("c1"))
        XCTAssertTrue(ledger.isLiked("c1", emoji: Self.thumbsUp))
    }

    func test_tally_readsTheServedSummaryPerEmoji_withMyOptimisticOffset() {
        var comment = makeComment(id: "c1", likes: 5)
        comment.reactionSummary = [MeeshyQuickReactions.heart: 3, Self.thumbsUp: 2]
        var ledger = CommentHeartLedger()
        _ = ledger.begin("c1", emoji: Self.thumbsUp)

        let entries = ledger.tally(of: comment).entries

        XCTAssertEqual(entries.map(\.emoji), CommentQuickReactions.all)
        XCTAssertEqual(entries.map(\.count), [3, 0, 3, 0])
        XCTAssertEqual(entries.map(\.isMine), [false, false, true, false])
        XCTAssertEqual(entries.map(\.isInFlight), [false, false, true, false])
    }

    func test_tally_withoutServedSummary_readsTheTotalAsHearts() {
        let entries = CommentHeartLedger().tally(of: makeComment(id: "c1", likes: 4)).entries

        XCTAssertEqual(entries.map(\.count), [4, 0, 0, 0])
    }

    func test_reconcile_onAnotherEmoji_marksItMineAndClearsOnlyItsDelta() {
        var ledger = CommentHeartLedger()
        _ = ledger.begin("c1")
        _ = ledger.begin("c1", emoji: Self.thumbsUp)

        _ = ledger.reconcile(commentId: "c1", emoji: Self.thumbsUp, count: 2, change: .added,
                             actorUserId: "me", myUserId: "me")

        var comment = makeComment(id: "c1", likes: 2)
        comment.reactionSummary = [Self.thumbsUp: 2]
        XCTAssertEqual(ledger.displayedCount(of: comment, emoji: Self.thumbsUp), 2)
        XCTAssertEqual(ledger.displayedLikes(of: comment), 1, "le cœur encore en vol garde son décalage")
    }

    func test_setReactionCount_keepsLikesTheTotalOfEveryEmoji() {
        var comment = makeComment(id: "c1", likes: 3)

        comment.setReactionCount(2, of: Self.thumbsUp)

        XCTAssertEqual(comment.reactionCount(of: MeeshyQuickReactions.heart), 3, "le total connu se lit en cœurs")
        XCTAssertEqual(comment.reactionCount(of: Self.thumbsUp), 2)
        XCTAssertEqual(comment.likes, 5)

        comment.setReactionCount(0, of: MeeshyQuickReactions.heart)

        XCTAssertEqual(comment.reactionSummary, [Self.thumbsUp: 2])
        XCTAssertEqual(comment.likes, 2)
    }

    // MARK: - Les réactions se dessinent en glyphes (#24746)

    func test_glyph_drawsEachOfTheFourReactions_neverAnEmoji() {
        for emoji in CommentQuickReactions.all {
            XCTAssertNotNil(CommentReactionGlyph.symbol(for: emoji, isMine: false), "\(emoji) n'a pas de glyphe")
            XCTAssertNotNil(CommentReactionGlyph.symbol(for: emoji, isMine: true), "\(emoji) n'a pas de glyphe plein")
        }
        XCTAssertEqual(CommentReactionGlyph.symbol(for: "❤️", isMine: false), "heart")
        XCTAssertEqual(CommentReactionGlyph.symbol(for: "❤️", isMine: true), "heart.fill")
        XCTAssertEqual(CommentReactionGlyph.symbol(for: "👍", isMine: true), "hand.thumbsup.fill")
        XCTAssertEqual(CommentReactionGlyph.symbol(for: "👎", isMine: false), "hand.thumbsdown")
    }

    func test_glyph_mineIsFilled_othersAreOutlined() {
        for emoji in CommentQuickReactions.all {
            let outline = CommentReactionGlyph.symbol(for: emoji, isMine: false)
            let filled = CommentReactionGlyph.symbol(for: emoji, isMine: true)
            XCTAssertNotEqual(outline, filled, "\(emoji) : la mienne doit changer de FORME, pas seulement de couleur")
        }
    }

    func test_glyph_onlyTheThumbsDown_isDiscreet() {
        XCTAssertEqual(CommentQuickReactions.all.filter(CommentReactionGlyph.isDiscreet), ["👎"],
                       "❤️ 🤣 👍 se dessinent aussi appuyés que le cœur ; seul 👎 reste discret (#24827)")
    }

    func test_glyph_anUnknownReaction_hasNoGlyph_andKeepsItsEmoji() {
        XCTAssertNil(CommentReactionGlyph.symbol(for: "🦄", isMine: false))
    }

    // MARK: - La taille d'un commentaire (#24744, #24745)

    private let base: CGFloat = 13.5

    @MainActor func test_textSize_withoutStep_isTheBase() {
        XCTAssertEqual(CommentTextLaw.fontSize(base: base, text: "Salut", effectFlags: 0), base, accuracy: 0.001)
    }

    @MainActor func test_textSize_followsTheStep_atHalfTheMessageDistance() {
        XCTAssertEqual(CommentTextLaw.fontSize(base: base, text: "Grand", effectFlags: 6 << 20), base * 1.75, accuracy: 0.001)
        XCTAssertEqual(CommentTextLaw.fontSize(base: base, text: "Petit", effectFlags: 1 << 20), base * 0.9, accuracy: 0.001)
    }

    @MainActor func test_textSize_emojisAlone_areEnlarged_halfAsMuchAsInABubble() {
        XCTAssertEqual(CommentTextLaw.fontSize(base: base, text: "😂", effectFlags: 0), 34, accuracy: 0.001)
        XCTAssertEqual(CommentTextLaw.fontSize(base: base, text: "🔥🔥🔥", effectFlags: 0), 25.5, accuracy: 0.001)
        XCTAssertEqual(CommentTextLaw.fontSize(base: base, text: "🎉🥳🎊💃🕺🎈🍾✨", effectFlags: 0), base, accuracy: 0.001,
                       "au-delà de quatre, les emojis se lisent comme du texte")
    }

    @MainActor func test_textSize_emojisAlone_alsoFollowTheStep() {
        XCTAssertEqual(CommentTextLaw.fontSize(base: base, text: "😂", effectFlags: 6 << 20), 34 * 1.75, accuracy: 0.001)
    }
}
