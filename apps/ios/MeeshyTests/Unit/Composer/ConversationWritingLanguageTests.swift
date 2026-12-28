import XCTest
@testable import Meeshy
import MeeshySDK

/// #26727 — une conversation retient la dernière langue qu'on y a écrite : sa barre s'ouvre dessus, et l'écrire ne se
/// redemande plus. La mémoire est tenue par compte, sur l'appareil, et ne garde qu'un code de langue.
@MainActor
final class ConversationWritingLanguageTests: XCTestCase {

    @MainActor
    private final class SpyMemory: ComposeLanguageMemoryProviding {
        var held: String?
        private(set) var written: [String] = []

        nonisolated deinit {}

        func language(for conversationId: String, account: String) -> String? { held }

        func remember(_ language: String, for conversationId: String, account: String) {
            written.append(language)
            held = language
        }
    }

    private func makeDefaults() throws -> UserDefaults {
        let name = "meeshy.tests.compose-language-memory.\(UUID().uuidString)"
        addTeardownBlock { UserDefaults.standard.removePersistentDomain(forName: name) }
        return try XCTUnwrap(UserDefaults(suiteName: name))
    }

    private func writing(in conversationId: String = "c1", account: String? = "alice",
                         memory: ComposeLanguageMemoryProviding, interface: String = "fr") -> ConversationWritingLanguage {
        ConversationWritingLanguage(conversationId: conversationId, account: account, memory: memory,
                                    interfaceLanguage: interface)
    }

    // MARK: - La mémoire

    func test_language_nothingWritten_isNil() throws {
        let store = ComposeLanguageMemoryStore(defaults: try makeDefaults())
        XCTAssertNil(store.language(for: "c1", account: "alice"))
    }

    func test_remember_isKeptPerConversationAndPerAccount() throws {
        let store = ComposeLanguageMemoryStore(defaults: try makeDefaults())
        store.remember("en", for: "c1", account: "alice")
        store.remember("es", for: "c2", account: "alice")
        store.remember("pt", for: "c1", account: "bob")

        XCTAssertEqual(store.language(for: "c1", account: "alice"), "en")
        XCTAssertEqual(store.language(for: "c2", account: "alice"), "es")
        XCTAssertEqual(store.language(for: "c1", account: "bob"), "pt")
        XCTAssertNil(store.language(for: "c2", account: "bob"))
    }

    func test_remember_survivesARelaunch() throws {
        let defaults = try makeDefaults()
        ComposeLanguageMemoryStore(defaults: defaults).remember("en", for: "c1", account: "alice")

        XCTAssertEqual(ComposeLanguageMemoryStore(defaults: defaults).language(for: "c1", account: "alice"), "en")
    }

    func test_remember_aNewLanguage_replacesThePrevious() throws {
        let store = ComposeLanguageMemoryStore(defaults: try makeDefaults())
        store.remember("en", for: "c1", account: "alice")
        store.remember("es", for: "c1", account: "alice")

        XCTAssertEqual(store.language(for: "c1", account: "alice"), "es")
    }

    /// La liste est bornée : la conversation écrite depuis le plus longtemps est oubliée la première.
    func test_remember_beyondItsCapacity_forgetsTheOldestWritten() throws {
        let store = ComposeLanguageMemoryStore(defaults: try makeDefaults(), capacity: 2)
        store.remember("en", for: "c1", account: "alice")
        store.remember("es", for: "c2", account: "alice")
        store.remember("pt", for: "c1", account: "alice")
        store.remember("de", for: "c3", account: "alice")

        XCTAssertNil(store.language(for: "c2", account: "alice"))
        XCTAssertEqual(store.language(for: "c1", account: "alice"), "pt")
        XCTAssertEqual(store.language(for: "c3", account: "alice"), "de")
    }

    func test_capacity_isTheOneOfTheWebAndAndroid() {
        XCTAssertEqual(ComposeLanguageMemoryStore.capacity, 1_000)
    }

    /// La déconnexion oublie : seul un compte dont la session reste sur l'appareil garde sa mémoire.
    func test_forget_keepsOnlyTheAccountsWhoseSessionStays() throws {
        let store = ComposeLanguageMemoryStore(defaults: try makeDefaults())
        store.remember("en", for: "c1", account: "alice")
        store.remember("es", for: "c1", account: "bob")

        store.forget(unless: { $0 == "bob" })

        XCTAssertNil(store.language(for: "c1", account: "alice"))
        XCTAssertEqual(store.language(for: "c1", account: "bob"), "es")
    }

    func test_forget_everyAccountGone_leavesNothingOnTheDevice() throws {
        let defaults = try makeDefaults()
        let store = ComposeLanguageMemoryStore(defaults: defaults)
        store.remember("en", for: "c1", account: "alice")

        store.forget(unless: { _ in false })

        XCTAssertNil(defaults.object(forKey: ComposeLanguageMemoryStore.key))
    }

    func test_language_anUnreadableValue_readsAsNothing_andIsRewritten() throws {
        let defaults = try makeDefaults()
        defaults.set("en", forKey: ComposeLanguageMemoryStore.key)
        let store = ComposeLanguageMemoryStore(defaults: defaults)

        XCTAssertNil(store.language(for: "c1", account: "alice"))
        store.remember("en", for: "c1", account: "alice")
        XCTAssertEqual(store.language(for: "c1", account: "alice"), "en")
    }

    // MARK: - L'ouverture

    /// Le rang de la conversation passe DEVANT l'interface : c'est le témoin qui ne peut pas passer au rang 4.
    func test_opening_englishRemembered_frenchInterface_opensInEnglish() throws {
        let store = ComposeLanguageMemoryStore(defaults: try makeDefaults())
        store.remember("en", for: "c1", account: "alice")

        XCTAssertEqual(writing(memory: store, interface: "fr").opening(draft: nil), "en")
    }

    func test_opening_nothingRemembered_opensInTheInterfaceLanguage() throws {
        let store = ComposeLanguageMemoryStore(defaults: try makeDefaults())

        XCTAssertEqual(writing(memory: store, interface: "es").opening(draft: nil), "es")
    }

    func test_opening_aResumedDraft_winsOverTheRememberedLanguage() throws {
        let store = ComposeLanguageMemoryStore(defaults: try makeDefaults())
        store.remember("en", for: "c1", account: "alice")

        XCTAssertEqual(writing(memory: store, interface: "fr").opening(draft: "es"), "es")
    }

    func test_opening_anotherConversation_orAnotherAccount_doesNotReadThisOne() throws {
        let store = ComposeLanguageMemoryStore(defaults: try makeDefaults())
        store.remember("en", for: "c1", account: "alice")

        XCTAssertEqual(writing(in: "c2", memory: store, interface: "fr").opening(draft: nil), "fr")
        XCTAssertEqual(writing(account: "bob", memory: store, interface: "fr").opening(draft: nil), "fr")
    }

    /// Un invité n'a pas de compte, une conversation pas encore créée n'a pas d'identifiant : rien ne s'y retient.
    func test_opening_withoutAnAccountOrAConversation_opensInTheInterfaceLanguage() {
        let memory = SpyMemory()
        memory.held = "en"

        XCTAssertEqual(writing(account: nil, memory: memory, interface: "fr").opening(draft: nil), "fr")
        XCTAssertEqual(writing(in: "", memory: memory, interface: "fr").opening(draft: nil), "fr")
    }

    // MARK: - L'envoi

    func test_noteSent_aText_isRemembered_andTheNextOpeningUsesIt() throws {
        let store = ComposeLanguageMemoryStore(defaults: try makeDefaults())

        writing(memory: store, interface: "en").noteSent(text: "Rendez-vous demain à midi", in: "fr")

        XCTAssertEqual(store.language(for: "c1", account: "alice"), "fr")
        XCTAssertEqual(writing(memory: store, interface: "en").opening(draft: nil), "fr")
    }

    /// Un envoi sans texte (photo, vocal, lieu) n'apprend rien à la conversation.
    func test_noteSent_withoutText_changesNothing() {
        let memory = SpyMemory()
        memory.held = "en"

        writing(memory: memory).noteSent(text: "  \n", in: "es")

        XCTAssertEqual(memory.written, [])
        XCTAssertEqual(memory.held, "en")
    }

    func test_noteSent_theLanguageAlreadyRemembered_writesNothing() {
        let memory = SpyMemory()
        memory.held = "en"

        writing(memory: memory).noteSent(text: "See you tomorrow", in: "en")

        XCTAssertEqual(memory.written, [])
    }

    func test_noteSent_aLanguageOutsideTheCatalogue_keepsWhatWasRemembered() {
        let memory = SpyMemory()
        memory.held = "en"

        writing(memory: memory).noteSent(text: "See you tomorrow", in: "zz")

        XCTAssertEqual(memory.written, [])
    }

    func test_noteSent_withoutAnAccountOrAConversation_writesNothing() {
        let memory = SpyMemory()

        writing(account: nil, memory: memory).noteSent(text: "See you tomorrow", in: "en")
        writing(in: "", memory: memory).noteSent(text: "See you tomorrow", in: "en")

        XCTAssertEqual(memory.written, [])
    }

    /// La mémoire garde un code de langue, jamais ce qu'on a écrit.
    func test_noteSent_keepsALanguageCode_neverTheText() throws {
        let defaults = try makeDefaults()

        writing(memory: ComposeLanguageMemoryStore(defaults: defaults)).noteSent(text: "Rendez-vous demain à midi", in: "fr")

        let stored = String(describing: defaults.object(forKey: ComposeLanguageMemoryStore.key))
        XCTAssertTrue(stored.contains("fr"))
        XCTAssertFalse(stored.contains("Rendez-vous"))
    }

    // MARK: - La pastille

    /// Le témoin veut une langue du catalogue HORS de la sélection rapide : c'est là que la pastille se déguisait.
    func test_shownOption_aRememberedLanguageOutsideTheQuickList_isItself_andLeadsTheMenu() throws {
        let quick = LanguageOption.defaults
        XCTAssertFalse(quick.contains { $0.code == "ru" }, "le russe a rejoint la sélection rapide : prendre une autre langue")

        let shown = try XCTUnwrap(LanguageOption.shown(for: "ru", among: quick))

        XCTAssertEqual(shown.code, "ru")
        XCTAssertEqual(shown.name, LanguageData.info(for: "ru")?.nativeName)
        XCTAssertEqual(LanguageOption.choices(quick, current: shown).map(\.code), ["ru"] + quick.map(\.code))
    }

    func test_shownOption_aLanguageOfTheQuickList_isTheListedOne_andTheMenuKeepsItsOrder() throws {
        let quick = LanguageOption.defaults

        let shown = try XCTUnwrap(LanguageOption.shown(for: "en", among: quick))

        XCTAssertEqual(shown.code, "en")
        XCTAssertEqual(LanguageOption.choices(quick, current: shown).map(\.code), quick.map(\.code))
    }

    func test_shownOption_aCodeOutsideTheCatalogue_isNothing() {
        XCTAssertNil(LanguageOption.shown(for: "zz", among: LanguageOption.defaults))
    }

    // MARK: - Le câblage

    private func appSources() throws -> [(name: String, code: String)] {
        let root = AppSourceGuard.appRoot.appendingPathComponent("Meeshy")
        let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil))
        return try enumerator.compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" }
            .map { (name: $0.lastPathComponent, code: try String(contentsOf: $0, encoding: .utf8)) }
    }

    /// Seule la conversation garde la langue envoyée : un commentaire, une réponse à un média reviennent à la leur.
    func test_wiring_onlyTheConversationBarKeepsTheSentLanguage() throws {
        let policy = "languageAfterSend: .keepsSent"
        let sources = try appSources()
        XCTAssertGreaterThan(sources.count, 1_000, "la garde ne voit plus les sources de l'app")

        let keepers = sources
            .filter { $0.code.contains(policy) && AppSourceGuard.stripComments($0.code).contains(policy) }
            .map(\.name)

        XCTAssertEqual(keepers, ["ConversationView+Composer.swift"])
    }

    /// L'écran de conversation ouvre sa barre par la loi et lui apprend ce qui part ; la sortie de session oublie.
    func test_wiring_theConversationOpensAndRemembers_andTheSessionExitForgets() throws {
        let conversation = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationView.swift"))
        XCTAssertTrue(conversation.contains(".opening(draft:"))
        XCTAssertTrue(conversation.contains(".noteSent(text:"))

        let teardown = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Core/DependencyContainer.swift"))
        XCTAssertTrue(teardown.contains("ComposeLanguageMemoryStore.shared.forget(unless:"))
    }

    /// La pastille et son menu nomment la langue en cours par la même règle, jamais par la première de la liste.
    func test_wiring_thePillAndItsMenuShowTheCurrentLanguage() throws {
        let bar = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/UniversalComposerBar.swift"))
        XCTAssertTrue(bar.contains("LanguageOption.shown(for: currentLanguage, among: availableLanguages)"))

        let menu = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Main/Components/ComposerLanguageMenu.swift"))
        XCTAssertTrue(menu.contains("LanguageOption.choices(options, current: current)"))
    }
}
