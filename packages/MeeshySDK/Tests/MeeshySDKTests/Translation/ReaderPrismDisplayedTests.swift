import XCTest
@testable import MeeshySDK

/// La porte d'affichage (#26314) : l'original par défaut, et ce qui l'ouvre.
final class ReaderPrismDisplayedTests: XCTestCase {

    private func languages(
        account: String? = nil, conversation: String? = nil, rules: [TranslationDisplay.DefaultRule] = [],
        kind: TranslationDisplay.ContentKind = .message
    ) -> [String] {
        ReaderPrism.displayed(
            readerLanguages: ["fr", "en"], kind: kind,
            settings: .init(account: .init(rawValue: account), conversation: .init(rawValue: conversation), rules: rules),
            interfaceLanguage: "de")
    }

    private func served(_ ranks: [String], original: String, translations: [String: String]) -> String? {
        PrismTranslationResolver.resolve(
            originalLanguage: original, translations: translations, preferredLanguages: ranks)?.text
    }

    private func makeStore() -> (store: TranslationDisplayStore, suite: String) {
        let suite = "test.translation-display.\(UUID().uuidString)"
        addTeardownBlock { UserDefaults().removePersistentDomain(forName: suite) }
        return (TranslationDisplayStore(suiteName: suite), suite)
    }

    func test_displayed_withoutAnyChoice_showsTheOriginal() {
        XCTAssertEqual(languages(), [])
        XCTAssertNil(served(languages(), original: "es", translations: ["fr": "Bonjour"]))
    }

    func test_displayed_accountTranslated_putsTheInterfaceLanguageFirst() {
        XCTAssertEqual(languages(account: "translated"), ["de", "fr", "en"])
    }

    func test_displayed_conversationWins_overTheAccount() {
        XCTAssertEqual(languages(account: "translated", conversation: "original"), [])
        XCTAssertEqual(languages(account: "original", conversation: "translated"), ["de", "fr", "en"])
        XCTAssertEqual(languages(account: "translated", conversation: "inherit"), ["de", "fr", "en"])
    }

    func test_displayed_unreadableSetting_showsTheOriginal() {
        XCTAssertEqual(languages(account: "toujours"), [])
        XCTAssertEqual(languages(account: "translated", conversation: "toujours"), [])
    }

    func test_displayed_openPair_translatesThatPairAlone() {
        let ranks = languages(rules: [.init(source: "es", target: "fr", kind: nil, engine: nil)])
        XCTAssertEqual(served(ranks, original: "es-MX", translations: ["fr": "Bonjour"]), "Bonjour")
        XCTAssertNil(served(ranks, original: "it", translations: ["fr": "Bonjour"]))
        XCTAssertNil(served(ranks, original: "es", translations: ["en": "Hello"]))
    }

    func test_displayed_openPair_limitedToAKind_leavesTheOthersOriginal() {
        let rules = [TranslationDisplay.DefaultRule(source: "es", target: "fr", kind: .post, engine: nil)]
        XCTAssertEqual(languages(rules: rules, kind: .message), [])
        XCTAssertEqual(served(languages(rules: rules, kind: .post), original: "es", translations: ["fr": "Bonjour"]), "Bonjour")
    }

    func test_displayed_openPair_keepsTheOriginAtItsRank() {
        let ranks = languages(rules: [.init(source: "de", target: "fr", kind: nil, engine: nil)])
        XCTAssertNil(served(ranks, original: "de", translations: ["fr": "Bonjour"]))
    }

    func test_store_survivesARelaunch_andForgetsAtLogout() {
        let (store, suite) = makeStore()
        store.adoptAccount("translated")
        store.adoptConversations(["c1": "original", "c2": "inherit"])
        store.adoptRules([.init(source: "es", target: "fr")])
        let relaunched = TranslationDisplayStore(suiteName: suite)
        XCTAssertEqual(relaunched.settings(for: "c1").conversation, .original)
        XCTAssertEqual(relaunched.settings(for: "c2").conversation, .unset)
        XCTAssertEqual(relaunched.settings().account, .translated)
        XCTAssertEqual(relaunched.settings().rules.count, 1)
        store.reset()
        XCTAssertEqual(TranslationDisplayStore(suiteName: suite).settings(for: "c1"), .init())
    }

    func test_store_anUnreadableRule_closesTheWholeList() {
        let (store, _) = makeStore()
        store.adoptRules([.init(source: "es", target: "fr"), .init(source: "en", target: "fr", kind: "hologram")])
        XCTAssertEqual(store.settings().rules, [])
    }

    func test_store_announcesOnlyARealChange() {
        let (store, _) = makeStore()
        store.adoptAccount("translated")
        let announced = expectation(forNotification: TranslationDisplayStore.didChange, object: nil)
        announced.isInverted = true
        store.adoptAccount("translated")
        store.adoptConversations(["c1": nil])
        wait(for: [announced], timeout: 0.1)
    }
}
