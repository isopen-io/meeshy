import XCTest
@testable import Meeshy
import MeeshySDK

/// Le libellé d'une suggestion dit sa raison la PLUS FORTE (#21315). Les attendus se lisent dans le
/// catalogue de la langue courante : le témoin ne dépend pas de la langue du poste.
final class FriendSuggestionReasonLabelTests: XCTestCase {

    private func suggestion(_ reasons: [FriendSuggestionReason]) -> FriendSuggestion {
        FriendSuggestion(id: "u1", username: "alice", displayName: "Alice", reasons: reasons)
    }

    func test_text_noReadableReason_returnsNil() {
        XCTAssertNil(FriendSuggestionReasonLabel.text(for: suggestion([])))
    }

    func test_text_severalReasons_saysTheStrongestOnly() {
        let label = FriendSuggestionReasonLabel.text(for: suggestion([
            .sharedLanguage(languages: ["fr"]), .mutualFriends(count: 3), .sharedCommunity(count: 1, communityName: "Lisbonne")
        ]))

        XCTAssertEqual(label, FriendSuggestionReasonLabel.text(for: .mutualFriends(count: 3)))
    }

    func test_text_everyReason_hasItsOwnNonEmptySentence() {
        let sentences = [
            FriendSuggestionReason.inYourContacts,
            .hasYouInContacts,
            .mutualFriends(count: 3),
            .inAFriendsContacts(count: 3),
            .sharedCommunity(count: 3, communityName: nil),
            .sharedCommunity(count: 1, communityName: "Lisbonne"),
            .sharedLanguage(languages: ["pt"])
        ].map { FriendSuggestionReasonLabel.text(for: $0) }

        XCTAssertFalse(sentences.contains(where: \.isEmpty))
        XCTAssertEqual(Set(sentences).count, sentences.count, "une phrase par raison")
    }

    func test_text_counts_areWrittenInTheSentence() {
        XCTAssertTrue(FriendSuggestionReasonLabel.text(for: .mutualFriends(count: 7)).contains("7"))
        XCTAssertTrue(FriendSuggestionReasonLabel.text(for: .inAFriendsContacts(count: 4)).contains("4"))
        XCTAssertTrue(FriendSuggestionReasonLabel.text(for: .sharedCommunity(count: 5, communityName: nil)).contains("5"))
    }

    func test_text_namedCommunity_saysItsName() {
        XCTAssertTrue(FriendSuggestionReasonLabel.text(for: .sharedCommunity(count: 2, communityName: "Lisbonne")).contains("Lisbonne"))
    }

    func test_text_sharedLanguage_namesTheLanguageInTheReadersLocale() {
        let locale = Locale(identifier: "fr_FR")
        let name = try? XCTUnwrap(locale.localizedString(forLanguageCode: "pt"))

        let sentence = FriendSuggestionReasonLabel.text(for: .sharedLanguage(languages: ["pt"]), locale: locale)

        XCTAssertTrue(sentence.contains(name ?? "portugais"))
    }

    func test_text_sharedLanguageWithNoKnownCode_staysASentence() {
        XCTAssertFalse(FriendSuggestionReasonLabel.text(for: .sharedLanguage(languages: [])).isEmpty)
    }
}
