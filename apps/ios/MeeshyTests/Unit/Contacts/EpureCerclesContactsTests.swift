import XCTest
import MeeshyUI
import MeeshySDK
@testable import Meeshy

/// L'épure des cercles, des contacts, du profil, des appels et des états vides (#17584, lot iOS 1/3, #18088).
///
/// Un libellé NOMME ; un état vide tient en une ligne ; ce qui est PROPRE À MEESHY garde SA phrase, lisible au repos
/// (règle 7) ; le détail secondaire passe derrière un (i) dont le nom est la QUESTION. Aucun texte n'est perdu : une
/// clé sans lecteur est supprimée des sept langues, un libellé raccourci est traduit, jamais copié du français.
///
/// Les textes se testent dans le catalogue (c'est lui qui s'affiche), les vues par leur source, les modèles par leur
/// comportement.
@MainActor
final class EpureCerclesContactsTests: XCTestCase {

    // MARK: - Lecture des catalogues et des sources

    private static let repoRoot: URL = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()

    private typealias Catalog = [String: [String: String]]

    private static func catalog(_ relativePath: String) throws -> Catalog {
        let data = try Data(contentsOf: repoRoot.appendingPathComponent(relativePath))
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        let strings = try XCTUnwrap(root["strings"] as? [String: Any])
        return strings.reduce(into: Catalog()) { result, entry in
            let localizations = ((entry.value as? [String: Any])?["localizations"] as? [String: Any]) ?? [:]
            result[entry.key] = localizations.reduce(into: [String: String]()) { values, locale in
                if let unit = (locale.value as? [String: Any])?["stringUnit"] as? [String: Any], let value = unit["value"] as? String {
                    values[locale.key] = value
                }
            }
        }
    }

    private static let appCatalogPath = "apps/ios/Meeshy/Localizable.xcstrings"
    private static let kitCatalogPath = "packages/MeeshySDK/Sources/MeeshyUI/Resources/Localizable.xcstrings"
    private static let otherLanguages = ["en", "es", "pt-BR", "de", "it", "ar"]

    private func app() throws -> Catalog { try Self.catalog(Self.appCatalogPath) }
    private func kit() throws -> Catalog { try Self.catalog(Self.kitCatalogPath) }

    private func code(_ relativePath: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.slimmedText(at: Self.repoRoot.appendingPathComponent(relativePath)))
    }

    private func served(_ key: String) -> String { Bundle.main.localizedString(forKey: key, value: nil, table: nil) }

    private func specifiers(in text: String) -> [String] {
        let regex = try? NSRegularExpression(pattern: #"%(\d+\$)?(@|lld|d|ld)"#)
        let range = NSRange(text.startIndex..., in: text)
        return (regex?.matches(in: text, range: range) ?? []).compactMap { Range($0.range, in: text).map { String(text[$0]) } }.sorted()
    }

    /// Tout le texte Swift que l'application et le kit livrent, commentaires retirés : ce que « aucun lecteur » mesure.
    private func shippedSources() throws -> String {
        let roots = ["apps/ios/Meeshy", "packages/MeeshySDK/Sources"].map { Self.repoRoot.appendingPathComponent($0) }
        return try roots.flatMap { root -> [String] in
            let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)
            return try (walker?.allObjects as? [URL] ?? [])
                .filter { $0.pathExtension == "swift" }
                .map { AppSourceGuard.stripComments(try String(contentsOf: $0, encoding: .utf8)) }
        }.joined(separator: "\n")
    }

    // MARK: - Le nouveau français de chaque libellé (règles 1, 2, 4, 5 et 7)

    private static let appFrench: [String: String] = [
        "circles.intro": "Tes liens, classés par proximité : plus le cercle est proche, plus la personne voit de toi.",
        "circles.empty.title": "Tes cercles se remplissent à mesure que tu échanges",
        "circles.offline.banner": "Hors ligne",
        "circles.level.blood.opens": "Présence, talkie, écoute avec titre et position en direct, selon ton accord.",
        "circles.level.close.opens": "Ta présence complète, le talkie et la catégorie de ce que tu écoutes.",
        "circles.level.friend.opens": "Ta présence « en ligne », sans l'heure, et le Bring.",
        "circles.level.acquaintance.opens": "Vous pouvez vous écrire ; cette personne voit tes stories « Connaissances ».",
        "circles.level.community.opens": "Ce que voient les membres de tes communautés.",
        "circles.level.public.opens": "Ce que tout le monde voit de toi.",
        "circles.settings.shareListening.detail": "Cette personne voit que tu écoutes de la musique ; le titre, seulement si tu le lui as accordé au rituel du Sang.",
        "circles.settings.shareListening.question": "Quand cette personne voit-elle ce que j'écoute ?",
        "circles.settings.shareListening.note": "Apple Music joué sur cet iPhone, Meeshy ouvert. Messages vocaux jamais partagés.",
        "feed.empty.title": "Aucune publication de vos contacts",
        "starred.messages.empty.subtitle": "Appui long sur un message, puis « Ajouter aux favoris ».",
        "profile.language.intro": "Meeshy te montre tout dans ta langue principale, sinon dans la suivante.",
        "profile.language.regional.rank": "2e choix",
        "profile.language.custom.rank": "3e choix",
    ]

    private static let kitFrench: [String: String] = [
        "profile.connection.context.received": "%@ souhaite entrer en contact avec vous.",
        "profile.connection.context.sent": "Demande envoyée à %@ · en attente",
    ]

    func test_catalogs_shortenedAndRevealedLabels_sayTheirNewFrench() throws {
        let app = try app(), kit = try kit()
        for (key, expected) in Self.appFrench { XCTAssertEqual(app[key]?["fr"], expected, key) }
        for (key, expected) in Self.kitFrench { XCTAssertEqual(kit[key]?["fr"], expected, key) }
    }

    func test_catalogs_shortenedAndRevealedLabels_areTranslatedInTheSixOtherLanguages_neverCopiedFromFrench() throws {
        let app = try app(), kit = try kit()
        let sameInEveryLanguage: Set<String> = []
        let entries = Self.appFrench.keys.map { (app, $0) } + Self.kitFrench.keys.map { (kit, $0) }
        for (catalog, key) in entries {
            let values = catalog[key] ?? [:]
            let french = try XCTUnwrap(values["fr"], key)
            for language in Self.otherLanguages {
                let value = try XCTUnwrap(values[language], "\(key) [\(language)]")
                XCTAssertFalse(value.isEmpty, "\(key) [\(language)]")
                if !sameInEveryLanguage.contains(key) {
                    XCTAssertNotEqual(value, french, "\(key) [\(language)] : copié du français")
                }
                XCTAssertEqual(specifiers(in: value), specifiers(in: french), "\(key) [\(language)] : mêmes marqueurs que le français")
            }
        }
    }

    /// Un libellé tient en une ligne ou deux ; un repère rendu visible reste une phrase, pas un paragraphe.
    func test_catalogs_shortenedLabels_holdInOneOrTwoLines() throws {
        let app = try app(), kit = try kit()
        for key in ["circles.empty.title", "circles.offline.banner", "feed.empty.title", "starred.messages.empty.subtitle", "profile.language.intro"] {
            XCTAssertLessThanOrEqual(try XCTUnwrap(app[key]?["fr"]).count, 90, key)
        }
        XCTAssertLessThanOrEqual(try XCTUnwrap(app["circles.settings.shareListening.detail"]?["fr"]).count, 130)
        XCTAssertLessThanOrEqual(try XCTUnwrap(kit["profile.connection.context.received"]?["fr"]).count, 60)
        XCTAssertLessThanOrEqual(try XCTUnwrap(kit["profile.connection.context.sent"]?["fr"]).count, 60)
    }

    // MARK: - Ce qui sort : la redite, jamais la conséquence (règles 2, 4, 5)

    private static let removedFromApp = [
        "circles.empty.subtitle", "circles.sheet.settings.unavailable", "circles.sheet.settings.none",
        "contacts.requests.received.intent", "contacts.requests.empty.received.subtitle", "contacts.requests.empty.sent.subtitle",
        "friends.requests.empty.subtitle", "contacts.blocked.empty-subtitle", "calls.empty.subtitle",
        "community.posts.empty.subtitle", "community.posts.failed.subtitle", "community.posts.offline.subtitle",
        "community.links.empty.subtitle", "profile.posts.empty.subtitle", "feed.empty.subtitle",
        "story.viewer.empty.subtitle", "viewer.engagement.empty.subtitle", "story.mine.queue.empty.subtitle",
        "story.mine.archive.empty.subtitle", "search.try_other_terms", "sessions.offline.subtitle",
        "sessions.error.subtitle", "profile.language.primary.subtitle",
    ]

    private static let removedFromKit = [
        "notifications.empty.subtitle", "notifications.error.subtitle", "community.list.empty.subtitle",
        "community.members.empty.subtitle", "community.detail.channels.empty.subtitle", "community.invite.empty.subtitle",
        "community.detail.loadFailed.body", "community.detail.serverFailed.body",
    ]

    func test_removedKeys_areGoneFromEveryLanguage_andNoSourceReadsThemAnymore() throws {
        let app = try app(), kit = try kit(), sources = try shippedSources()
        for key in Self.removedFromApp { XCTAssertNil(app[key], "\(key) : encore au catalogue de l'app") }
        for key in Self.removedFromKit { XCTAssertNil(kit[key], "\(key) : encore au catalogue du kit") }
        for key in Self.removedFromApp + Self.removedFromKit {
            XCTAssertFalse(sources.contains("\"\(key)\""), "\(key) : une source la lit encore")
        }
    }

    /// Les phrases qui EXPLIQUENT restent : « Elle n'existe pas… » dit pourquoi, et aucun bouton ne le dit à sa place.
    func test_communityRefusedBody_staysBecauseItExplains() throws {
        XCTAssertNotNil(try kit()["community.detail.refused.body"]?["fr"])
    }

    func test_communityLoadFailure_onlyTheRefusalExplains_theTwoRetryableCausesAreJustTitleAndButton() {
        XCTAssertNotNil(CommunityLoadFailure.refused.message)
        XCTAssertNil(CommunityLoadFailure.network.message)
        XCTAssertNil(CommunityLoadFailure.server.message)
        XCTAssertNotEqual(CommunityLoadFailure.network.title, CommunityLoadFailure.server.title)
        XCTAssertTrue(CommunityLoadFailure.network.offersRetry)
        XCTAssertFalse(CommunityLoadFailure.network.actionLabel.isEmpty)
    }

    func test_emptyStateView_withoutSubtitle_carriesNone() {
        XCTAssertEqual(EmptyStateView(icon: "tray", title: "Aucun appel récent").subtitle, "")
    }

    func test_deadKitKeys_haveNoReader_andAreGoneFromEveryLanguage() throws {
        let kit = try kit()
        let sources = try shippedSources()
        for key in kit.keys where key.hasPrefix("voiceProfile.") {
            XCTAssertTrue(sources.contains("\"\(key)\""), "\(key) : l'assistant vocal vit dans l'app (voice.profile.wizard.*), le kit ne garde que ce que l'enregistreur lit")
        }
        for key in [
            "community.detail.posts.empty.action", "community.detail.posts.empty.subtitle", "community.detail.posts.empty.title",
            "community.settings.avatar", "community.settings.avatar.change", "community.settings.banner",
            "community.settings.banner.change", "community.settings.emoji", "community.settings.section.appearance",
            "profile.presence.online", "profile.stats.achievements", "profile.stats.languagesUsed", "profile.stats.memberDays",
            "profile.stats.messagesSent", "profile.stats.translations", "profile.tab.profile", "profile.tab.stats",
        ] {
            XCTAssertNil(kit[key], key)
        }
    }

    // MARK: - Les repères restent lisibles au repos (règle 7)

    func test_circlesList_saysWhatACircleIs_underTheTabBar_withoutAnInfoButton() throws {
        let tab = try code("apps/ios/Meeshy/Features/Contacts/CirclesTab.swift")
        XCTAssertTrue(tab.contains("circles.intro"), "la phrase de la liste se lit sans rien ouvrir")
        XCTAssertFalse(tab.contains("MeeshyInfoNote"), "le repère unique d'une feature propre à Meeshy ne passe pas derrière un (i)")
        XCTAssertFalse(tab.contains("circles.empty.subtitle"))
    }

    func test_circlesEmptyState_isOneLineAndAnAction() throws {
        let tab = try code("apps/ios/Meeshy/Features/Contacts/CirclesTab.swift")
        XCTAssertTrue(tab.contains("circles.empty.action"), "l'action « Trouver des contacts » reste")
        XCTAssertFalse(tab.contains("subtitle: String(localized: \"circles.empty"))
    }

    func test_pendingRaise_saysWhoSentIt_onTheRowAndTheProfile_withTheWebWord() throws {
        let rows = try code("apps/ios/Meeshy/Features/Contacts/CircleRows.swift")
        let profile = try code("apps/ios/Meeshy/Features/Contacts/ProfileCircleSection.swift")
        XCTAssertTrue(rows.contains("\"circles.pending\""), "hors du bloc des demandes, « En attente » ne dit pas qui attend qui")
        XCTAssertTrue(profile.contains("\"circles.pending\""), "la section du profil lit le même mot que le web")
        let app = try app()
        XCTAssertEqual(app["circles.pending"]?["fr"], "Demande envoyée · %@")
        XCTAssertEqual(app["circles.pending"]?["en"], "Request sent · %@")
        XCTAssertNil(app["circles.requests.outgoing"], "une montée envoyée dit « Demande envoyée · niveau », sans pastille (#22108)")
    }

    func test_circleSheet_namesWhatTheLevelOpens_belowItsName_withoutAnInfoButton() throws {
        let sheet = try code("apps/ios/Meeshy/Features/Contacts/CircleLinkSheet.swift")
        XCTAssertTrue(sheet.contains("CircleLevelNames.opens(of: level)"))
        XCTAssertFalse(sheet.contains("circles.sheet.settings.unavailable"))
        XCTAssertFalse(sheet.contains("circles.sheet.settings.none"))
        XCTAssertFalse(sheet.contains(".constant(false)"), "un interrupteur sans effet est un mensonge : il n'est pas rendu")
    }

    func test_levelOpens_everyLevelHasItsOwnSentence() {
        let levels: [RelationLevel] = [.blood, .close, .friend, .acquaintance, .community, .public]
        let sentences = levels.map { CircleLevelNames.opens(of: $0) }
        XCTAssertEqual(Set(sentences).count, levels.count, "une phrase par niveau, aucune ne se répète")
        for sentence in sentences { XCTAssertFalse(sentence.isEmpty) }
    }

    func test_levelOpens_isTranslatedInEveryLanguage_withoutCopyingTheFrench() throws {
        let app = try app()
        for level in ["blood", "close", "friend", "acquaintance", "community", "public"] {
            let values = try XCTUnwrap(app["circles.level.\(level).opens"])
            for language in Self.otherLanguages {
                XCTAssertNotEqual(values[language], values["fr"], "\(level) [\(language)]")
                XCTAssertFalse((values[language] ?? "").isEmpty, "\(level) [\(language)]")
            }
        }
    }

    // MARK: - Un réglage sans effet n'est pas rendu ; la section vide non plus

    func test_personSettings_shown_areOnlyTheOnesWithAnEffect() {
        XCTAssertTrue(CirclePersonSetting.shown(at: .acquaintance).isEmpty, "rien à régler : la section n'est pas rendue")
        XCTAssertEqual(CirclePersonSetting.shown(at: .friend), [.blockBring])
        XCTAssertEqual(CirclePersonSetting.shown(at: .close), [.blockBring, .talkie, .together, .listening])
        XCTAssertEqual(CirclePersonSetting.shown(at: .blood), [.blockBring, .talkie, .together, .listening], "la position en direct attend son lot")
    }

    func test_listeningSetting_saysItsOneSentenceAtRest_andTheDetailBehindAQuestion() throws {
        let note = try XCTUnwrap(CirclePersonSetting.listening.infoNote)
        XCTAssertTrue(note.question.hasSuffix("?"), "le nom du (i) est la QUESTION : « \(note.question) »")
        XCTAssertFalse(note.question.localizedCaseInsensitiveContains("Plus d"))
        XCTAssertFalse(note.text.isEmpty)
        XCTAssertNotEqual(note.text, CirclePersonSetting.listening.detail, "le (i) apporte le détail, il ne répète pas la phrase")
        XCTAssertNil(CirclePersonSetting.blockBring.infoNote, "un libellé qui se comprend seul ne reçoit pas de (i)")
        XCTAssertNil(CirclePersonSetting.talkie.infoNote)
    }

    func test_listeningDetail_keepsTheTitleConsentVisible_andNotTheLongSentence() throws {
        let catalog = try app()
        let detail = try XCTUnwrap(catalog["circles.settings.shareListening.detail"]?["fr"])
        XCTAssertTrue(detail.contains("rituel du Sang"), "le consentement au titre reste visible")
        XCTAssertFalse(detail.contains("Apple Music"), "le cas limite est derrière le (i)")
        XCTAssertTrue(try XCTUnwrap(catalog["circles.settings.shareListening.note"]?["fr"]).contains("Messages vocaux jamais partagés"))
    }

    // MARK: - Les demandes de contact : les boutons disent le reste

    func test_receivedAndSentRequests_readFromTheShortKeys() throws {
        let kit = try kit()
        XCTAssertFalse(try XCTUnwrap(kit["profile.connection.context.received"]?["fr"]).contains("Acceptez"))
        XCTAssertTrue(try XCTUnwrap(kit["profile.connection.context.sent"]?["fr"]).contains("en attente"))
        let receivedRow = try code("apps/ios/Meeshy/Features/Contacts/RequestsTab.swift")
        XCTAssertFalse(receivedRow.contains("contacts.requests.received.intent"), "la section « À répondre » le dit")
        let friends = try code("apps/ios/Meeshy/Features/Main/Views/FriendRequestListView.swift")
        XCTAssertFalse(friends.contains("contacts.requests.received.intent"))
    }

    // MARK: - Les états vides tiennent en une ligne, plus une action quand il y en a une (règle 4)

    func test_emptyStates_readNoSubtitle() throws {
        let sources: [String: [String]] = [
            "apps/ios/Meeshy/Features/Contacts/PeopleDiscoveryView.swift": ["friends.empty.title\""],
            "apps/ios/Meeshy/Features/Main/Views/FriendRequestListView.swift": ["friends.requests.empty.title"],
            "apps/ios/Meeshy/Features/Contacts/BlockedTab.swift": ["contacts.blocked.empty\""],
            "apps/ios/Meeshy/Features/Contacts/CallsTab.swift": ["calls.empty.title"],
            "packages/MeeshySDK/Sources/MeeshyUI/Notifications/NotificationListScreen.swift": [],
            "apps/ios/Meeshy/Features/Community/CommunityPostsTab.swift": ["community.posts.empty.title", "community.posts.failed.title", "community.posts.offline.title"],
            "apps/ios/Meeshy/Features/Links/Views/CommunityLinksView.swift": ["community.links.empty.title"],
            "apps/ios/Meeshy/Features/Profile/Views/ProfileUserPostsList.swift": ["profile.posts.empty\""],
            "apps/ios/Meeshy/Features/Main/Views/FeedView.swift": ["feed.empty.title"],
            "apps/ios/Meeshy/Features/Main/Views/PublicationViewersSheet.swift": ["story.viewer.empty.title"],
            "apps/ios/Meeshy/Features/Stories/Views/MyStoriesView+Tabs.swift": ["story.mine.queue.empty.title", "story.mine.archive.empty.title"],
            "apps/ios/Meeshy/Features/Main/Views/GlobalSearchView.swift": ["search.no_results"],
            "apps/ios/Meeshy/Features/Settings/Views/ActiveSessionsView.swift": ["sessions.offline.title", "sessions_load_error"],
        ]
        for (path, titles) in sources {
            let source = try code(path)
            for title in titles { XCTAssertTrue(source.contains(title), "\(path) : le titre « \(title) » reste") }
        }
        let communityPosts = try code("apps/ios/Meeshy/Features/Community/CommunityPostsTab.swift")
        XCTAssertTrue(communityPosts.contains("community.posts.empty.action"), "« Créer une publication » reste, l'action de l'état")
        XCTAssertTrue(communityPosts.contains("common.retry"))
    }

    func test_searchNoResults_isTheTitleAlone_forTheVoiceOverLabelToo() throws {
        let search = try code("apps/ios/Meeshy/Features/Main/Views/GlobalSearchView.swift")
        XCTAssertFalse(search.contains(".accessibilityLabel(String(localized: \"search.no_results\", defaultValue: \"Aucun résultat\") + \". \""))
        let list = try code("apps/ios/Meeshy/Features/Main/Views/ConversationListView+EmptyState.swift")
        XCTAssertFalse(list.contains("search.try_other_terms"))
    }

    func test_feedEmptyTitle_namesWhoseFeedItIs_inEveryLanguage() throws {
        let title = try XCTUnwrap(try app()["feed.empty.title"])
        let contacts: [String: String] = ["fr": "contacts", "en": "contacts", "es": "contactos", "pt-BR": "contatos", "de": "Kontakte", "it": "contatti", "ar": "جهات اتصالك"]
        for (language, noun) in contacts {
            XCTAssertTrue((title[language] ?? "").contains(noun), "\(language) : « \(title[language] ?? "") »")
        }
    }

    // MARK: - Le profil dit où va chaque langue (règle 7)

    func test_profileLanguages_sayTheirOrderAtRest_underTheSectionTitle() throws {
        let profile = try code("apps/ios/Meeshy/Features/Profile/Views/ProfilePrismLanguages.swift")
        XCTAssertTrue(profile.contains("profile.language.intro"))
        XCTAssertFalse(profile.contains("profile.language.primary.subtitle"))
        XCTAssertTrue(profile.contains("profile.language.regional.rank"))
        XCTAssertTrue(profile.contains("profile.language.custom.rank"))
    }

    // MARK: - La conséquence irréversible et les titres des états ne s'en vont pas

    func test_whatStays_theConsequences_theSessionsDatesAndTheCurrentDevice() throws {
        let sessions = try code("apps/ios/Meeshy/Features/Settings/Views/ActiveSessionsView.swift")
        XCTAssertTrue(sessions.contains("sessions.retry"), "« Réessayer » reste")
        XCTAssertTrue(try app()["circles.unlink.confirm.body"]?["fr"]?.contains("30 jours") ?? false, "la conséquence d'un geste irréversible reste")
        XCTAssertTrue(try app()["circles.demote.confirm.body"]?["fr"]?.contains("30 jours") ?? false)
    }

    // MARK: - Les états vides tiennent en une ligne (#18088, constats 1 à 9)

    private static let emptyStateSubtitlesRemoved = [
        "keypad.prompt.subtitle", "keypad.no-match.subtitle", "conversations.empty.subtitle",
        "conversations.error.subtitle", "story.mine.empty.subtitle",
        "notifications.story.expired.subtitle",
    ]

    func test_emptyStateSubtitles_areGoneFromEveryLanguage_andNoSourceReadsThem() throws {
        let app = try app(), sources = try shippedSources()
        for key in Self.emptyStateSubtitlesRemoved {
            XCTAssertNil(app[key], "\(key) : encore au catalogue")
            XCTAssertFalse(sources.contains("\"\(key)\""), "\(key) : une source la lit encore")
        }
    }

    func test_conversationsError_isOneLine_theFailureItself_inEveryLanguage() throws {
        let app = try app()
        XCTAssertEqual(app["conversations.error.title"]?["fr"], "Impossible de charger vos conversations.")
        let french = try XCTUnwrap(app["conversations.error.title"]?["fr"])
        for language in Self.otherLanguages {
            let value = try XCTUnwrap(app["conversations.error.title"]?[language])
            XCTAssertNotEqual(value, french, "\(language) : copié du français")
        }
    }

    func test_progressionEmpty_keepsItsOrientation_theFirstGestureLightsTheFirstMedal_inEveryLanguage() throws {
        let app = try app()
        let empty = try XCTUnwrap(app["progression.empty"]?["fr"])
        XCTAssertTrue(empty.contains("première médaille"), "règle 7 : le jeu dit au repos ce qui allume la première médaille")
        XCTAssertEqual(app["progression.offline.empty"]?["fr"], "Hors ligne — aucune progression en mémoire")
        for key in ["progression.empty", "progression.offline.empty"] {
            let french = try XCTUnwrap(app[key]?["fr"])
            for language in Self.otherLanguages {
                let value = try XCTUnwrap(app[key]?[language])
                XCTAssertFalse(value.isEmpty, "\(key) \(language)")
                XCTAssertNotEqual(value, french, "\(key) \(language) : copié du français")
            }
        }
    }

    func test_progressionEmpty_isOneShortLine_withoutTheListOfGestes() throws {
        let app = try app()
        XCTAssertEqual(app["progression.empty"]?["fr"], "Aucune activité pour l’instant : ta première médaille s’allume au premier geste.")
        XCTAssertEqual(ProgressionNotice(kind: .empty).text, served("progression.empty"))
        XCTAssertFalse(try XCTUnwrap(app["progression.empty"]?["fr"]).contains("story"), "le premier geste est partout dans l'app : l'énumération part")
    }

    /// Sans élan, ni pastille de famille ni `elansHint` ne s'affichent : la phrase lue est la SEULE à dire ce qui
    /// allume un élan. Elle nomme donc les gestes (publier, commenter, écrire), jamais le mot « famille » seul,
    /// qu'un nouveau venu ne peut pas lire (règle 7, revue #18088).
    func test_elansEmpty_saysWhichGesturesLightAnElan_withoutTheJargonFamily_inEveryLanguage() throws {
        let app = try app()
        let expected = "Publie, commente et écris en même temps pour multiplier tes étincelles."
        XCTAssertEqual(app["progression.elans.empty"]?["fr"], expected)
        XCTAssertEqual(ProgressionCopy.elansEmpty, served("progression.elans.empty"))
        for gesture in ["Publie", "commente", "écris"] {
            XCTAssertTrue(expected.contains(gesture), "l'état vide dit le geste « \(gesture) »")
        }
        XCTAssertFalse(expected.contains("famille"), "« famille » n'est défini par aucune pastille tant qu'il n'y a pas d'élan")
        XCTAssertLessThanOrEqual(expected.count, 80, "une ligne, pas un paragraphe")
        let french = try XCTUnwrap(app["progression.elans.empty"]?["fr"])
        for language in Self.otherLanguages {
            let value = try XCTUnwrap(app["progression.elans.empty"]?[language])
            XCTAssertNotEqual(value, french, "\(language) : copié du français")
        }
    }

    func test_progressionNotice_empty_saysWhatLightsTheFirstMedal() throws {
        XCTAssertEqual(ProgressionNotice(kind: .empty).text, served("progression.empty"))
        let text = try XCTUnwrap(try app()["progression.empty"]?["fr"])
        XCTAssertTrue(text.contains("médaille"), "l'avis lu à l'écran oriente vers le premier geste : « \(text) »")
    }

    func test_emptyStateSites_passNoSubtitle() throws {
        let sites: [(String, [String])] = [
            ("apps/ios/Meeshy/Features/Contacts/KeypadTab.swift", ["keypad.prompt.subtitle", "keypad.no-match.subtitle"]),
            ("apps/ios/Meeshy/Features/Main/Views/ConversationListView+EmptyState.swift", ["conversations.error.subtitle", "conversations.empty.subtitle"]),
            ("apps/ios/Meeshy/Features/Stories/Views/MyStoriesView.swift", ["story.mine.empty.subtitle"]),
            ("apps/ios/Meeshy/Features/Stories/Views/MyStoriesView+Tabs.swift", ["story.mine.empty.subtitle"]),
            ("apps/ios/Meeshy/Features/Stories/Notifications/StoryExpiredContent.swift", ["notifications.story.expired.subtitle"]),
        ]
        for (path, keys) in sites {
            let source = try code(path)
            for key in keys { XCTAssertFalse(source.contains(key), "\(path) lit encore \(key)") }
        }
    }

    // MARK: - Le Bring dit, au repos, ce que fait son blocage (règle 7) ; deux états vides sans note (règle 4)

    func test_blockBring_saysWhatItDoesAtRest_withoutAnInfoNote() throws {
        let detail = try XCTUnwrap(CirclePersonSetting.blockBring.detail, "le Bring est propre à Meeshy : sa phrase est visible")
        XCTAssertFalse(detail.isEmpty)
        XCTAssertNil(CirclePersonSetting.blockBring.infoNote, "la phrase suffit : pas de (i) qui répète")
        let catalog = try app()
        let values = try XCTUnwrap(catalog["circles.settings.blockBring.detail"])
        let french = try XCTUnwrap(values["fr"])
        XCTAssertTrue(french.contains("Bring"))
        for language in Self.otherLanguages {
            let value = try XCTUnwrap(values[language])
            XCTAssertFalse(value.isEmpty, language)
            XCTAssertNotEqual(value, french, "\(language) : copié du français")
        }
    }

    func test_addChannelEmpty_isTheTitleAlone_theScreenOffersNoAction() throws {
        let source = try code("packages/MeeshySDK/Sources/MeeshyUI/Community/CommunityAddChannelScreen.swift")
        XCTAssertTrue(source.contains("community.addChannel.empty.noConversations"), "le titre reste")
        XCTAssertFalse(source.contains("community.addChannel.empty.hint"))
    }

    // MARK: - Épure 1/3 (#18088, constats 1 à 12)

    private func assertTranslated(_ catalog: Catalog, _ key: String, french: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let values = try XCTUnwrap(catalog[key], key, file: file, line: line)
        XCTAssertEqual(values["fr"], french, key, file: file, line: line)
        for language in Self.otherLanguages {
            let value = try XCTUnwrap(values[language], "\(key) [\(language)]", file: file, line: line)
            XCTAssertFalse(value.isEmpty, "\(key) [\(language)]", file: file, line: line)
            XCTAssertNotEqual(value, french, "\(key) [\(language)] : copié du français", file: file, line: line)
        }
    }

    func test_callTranscriptRetention_saysWhereItIsKeptAtRest_andTheDetailBehindAQuestion() throws {
        let app = try app()
        func fr(_ key: String) throws -> String { try XCTUnwrap(app[key]?["fr"], key) }
        XCTAssertEqual(CallTranscriptRetentionNotice.serverKeepsFinalSentences.text, served("call.transcript.disclaimer.server"))
        XCTAssertEqual(CallTranscriptRetentionNotice.deviceOnly.text, served("call.transcript.disclaimer.endToEnd"))
        let server = try fr("call.transcript.disclaimer.server")
        let device = try fr("call.transcript.disclaimer.endToEnd")
        XCTAssertEqual(server, "Transcription gardée sur cet appareil et, pour les phrases finales, sur le serveur Meeshy.")
        XCTAssertEqual(device, "Transcription gardée sur cet appareil seulement : rien ne quitte une conversation chiffrée de bout en bout.")
        XCTAssertFalse(server.contains("iCloud"), "la sauvegarde est le détail secondaire : derrière le (i)")
        XCTAssertFalse(device.contains("interlocuteur"))
        let question = try fr("call.transcript.disclaimer.question")
        let detail = try fr("call.transcript.disclaimer.note")
        XCTAssertEqual(question, "Où se retrouve cette transcription ?")
        XCTAssertTrue(detail.contains("iCloud") && detail.contains("interlocuteur"), "aucun texte perdu : « \(detail) »")
        for notice in [CallTranscriptRetentionNotice.serverKeepsFinalSentences, .deviceOnly] {
            let note = try XCTUnwrap(notice.infoNote, "le (i) accompagne chaque phrase de conservation")
            XCTAssertEqual(note.question, served("call.transcript.disclaimer.question"))
            XCTAssertTrue(note.question.hasSuffix("?"))
            XCTAssertEqual(note.text, served("call.transcript.disclaimer.note"))
        }
        XCTAssertNil(CallTranscriptRetentionNotice.hidden.text)
        XCTAssertNil(CallTranscriptRetentionNotice.hidden.infoNote, "régime inconnu : la mention n'affirme rien, le (i) non plus")
    }

    func test_callTranscriptSection_rendersTheRetentionSentenceThroughTheInfoNote() throws {
        let section = try code("apps/ios/Meeshy/Features/Call/Views/CallTranscriptSection.swift")
        XCTAssertTrue(section.contains("MeeshyInfoNoted(note: retentionNotice.infoNote"))
        XCTAssertFalse(section.contains("Image(systemName: \"info.circle\")"), "le (i) du kit remplace l'icône décorative")
    }

    func test_callTranscriptCatalog_hasTheShortSentencesAndTheNewNote_inEveryLanguage() throws {
        let app = try app()
        try assertTranslated(app, "call.transcript.disclaimer.server", french: "Transcription gardée sur cet appareil et, pour les phrases finales, sur le serveur Meeshy.")
        try assertTranslated(app, "call.transcript.disclaimer.endToEnd", french: "Transcription gardée sur cet appareil seulement : rien ne quitte une conversation chiffrée de bout en bout.")
        try assertTranslated(app, "call.transcript.disclaimer.question", french: "Où se retrouve cette transcription ?")
        try assertTranslated(app, "call.transcript.disclaimer.note", french: "Elle peut figurer dans une sauvegarde iCloud ou Finder de cet appareil. Elle inclut les paroles de votre interlocuteur, telles que reçues pendant l'appel.")
    }

    func test_emptyStatesWithAnAction_areOneLinePlusTheAction() throws {
        let phonebook = try code("apps/ios/Meeshy/Features/Contacts/PhonebookListView.swift")
        XCTAssertFalse(phonebook.contains("contacts.phonebook.empty-hint"))
        XCTAssertTrue(phonebook.contains("contacts.phonebook.empty.action"))
        XCTAssertTrue(phonebook.contains("onAction: viewModel.isEmpty ? { offerPhoneThenSearch() } : nil"), "« Synchroniser » passe par l'offre du numéro, comme le bouton d'en-tête")
        let affiliates = try code("apps/ios/Meeshy/Features/Contacts/AffiliatesListView.swift")
        XCTAssertFalse(affiliates.contains("contacts.affiliates.empty-hint"))
        XCTAssertTrue(affiliates.contains("\"affiliate.action.share\""))
        let posts = try code("apps/ios/Meeshy/Features/Profile/Views/ProfileUserPostsList.swift")
        XCTAssertFalse(posts.contains("profile.posts.empty.filter.subtitle"))
        XCTAssertTrue(posts.contains("onAction: { viewModel.filter = .all }"), "« Tout voir » réinitialise le filtre")
        let search = try code("apps/ios/Meeshy/Features/Main/Views/GlobalSearchView.swift")
        XCTAssertFalse(search.contains("search.global.subtitle"))
        let calls = try code("apps/ios/Meeshy/Features/Contacts/CallsTab.swift")
        XCTAssertFalse(calls.contains("calls.search.empty.hint"))
    }

    func test_emptyStateKeys_areGoneFromEveryLanguage_andNoSourceReadsThem() throws {
        let app = try app(), sources = try shippedSources()
        for key in ["contacts.phonebook.empty-hint", "contacts.affiliates.empty-hint", "calls.search.empty.hint",
                    "profile.posts.empty.filter.subtitle", "search.global.subtitle"] {
            XCTAssertNil(app[key], "\(key) : encore au catalogue")
            XCTAssertFalse(sources.contains("\"\(key)\""), "\(key) : une source la lit encore")
        }
    }

    func test_emptyStateActionsAndLines_sayTheirNewFrench_inEveryLanguage() throws {
        let app = try app()
        try assertTranslated(app, "contacts.phonebook.empty.action", french: "Synchroniser")
        try assertTranslated(app, "profile.posts.empty.filter.action", french: "Tout voir")
        try assertTranslated(app, "calls.search.empty", french: "Aucun appel sur les trois derniers mois pour « %@ »")
        XCTAssertEqual(app["contacts.affiliates.empty"]?["fr"], "Aucun filleul")
        for language in Self.otherLanguages {
            XCTAssertEqual(specifiers(in: try XCTUnwrap(app["calls.search.empty"]?[language])), ["%@"], language)
        }
    }

    /// Le filtre « Publications » vide disait « Aucun poste » (un poste est un emploi) : l'état vide redit le mot de
    /// la tuile qu'on vient de toucher.
    func test_profilePostsFilterEmpty_saysTheWordOfTheTile() throws {
        let app = try app()
        XCTAssertEqual(app["profile.posts.empty.posts"]?["fr"], "Aucune publication")
        XCTAssertEqual(app["profile.posts.stat.posts"]?["fr"], "Publications")
        XCTAssertFalse(try code("apps/ios/Meeshy/Features/Profile/Views/ProfileUserPostsList.swift").contains("Aucun poste"))
    }

    func test_callsSearchEmpty_staysOneLine_theThreeMonthLimitInsideTheSentence() throws {
        let calls = try code("apps/ios/Meeshy/Features/Contacts/CallsTab.swift")
        XCTAssertTrue(calls.contains("calls.search.empty\""))
    }

    func test_referralWord_isFilleul_asTheLexiconSaysParrainage_inEveryLanguage() throws {
        let app = try app()
        XCTAssertEqual(app["contacts.list.filter.affiliates"]?["fr"], "Filleuls")
        XCTAssertEqual(app["contacts.affiliates.search-placeholder"]?["fr"], "Rechercher un filleul")
        XCTAssertEqual(app["contacts.affiliates.load-error"]?["fr"], "Impossible de charger les filleuls")
        XCTAssertEqual(app["conversations.quick.my_affiliates"]?["fr"], "Voir mes filleuls")
        XCTAssertEqual(app["route.title.affiliate"]?["fr"], app["affiliate.title"]?["fr"], "le titre de route redit le mot du lexique")
        XCTAssertEqual(app["route.title.affiliate"]?["fr"], "Parrainage")
        for key in ["contacts.affiliates.search-placeholder", "conversations.quick.my_affiliates", "route.title.affiliate"] {
            let french = try XCTUnwrap(app[key]?["fr"])
            for language in Self.otherLanguages {
                XCTAssertNotEqual(try XCTUnwrap(app[key]?[language], "\(key) [\(language)]"), french, "\(key) [\(language)] : copié du français")
            }
        }
        XCTAssertFalse(try XCTUnwrap(app["conversations.quick.my_affiliates"]?["en"]).localizedCaseInsensitiveContains("affiliat"))
        XCTAssertFalse(try XCTUnwrap(app["contacts.affiliates.search-placeholder"]?["es"]).localizedCaseInsensitiveContains("afiliado"))
    }

    /// Le parrainage est propre à Meeshy (règle 7) : l'état vide « Aucun filleul » garde, au repos, la phrase qui dit
    /// qui apparaîtra dans cette liste — le bouton « Partager le lien de parrainage » dit le geste, pas son effet.
    func test_affiliatesEmpty_saysWhoWillAppearHere_atRest_inEveryLanguage() throws {
        XCTAssertEqual(AffiliatesListView.emptyOrientation, served("contacts.affiliates.empty.orientation"))
        try assertTranslated(try app(), "contacts.affiliates.empty.orientation", french: "Ceux qui s'inscrivent par ton lien de parrainage apparaissent ici.")
        let source = try code("apps/ios/Meeshy/Features/Contacts/AffiliatesListView.swift")
        XCTAssertTrue(source.contains("subtitle: viewModel.isEmpty ? Self.emptyOrientation : \"\""), "la phrase se lit sous « Aucun filleul », pas sous « Aucun résultat »")
    }

    /// Les deux écrans du parrainage parlent d'une voix : même début de phrase, même tutoiement que « Parrainage ».
    func test_affiliatesEmpty_addressesTheReaderLikeTheReferralScreen() throws {
        let app = try app()
        let screen = try XCTUnwrap(app["affiliate.orientation"]?["fr"])
        let empty = try XCTUnwrap(app["contacts.affiliates.empty.orientation"]?["fr"])
        let opening = "Ceux qui s'inscrivent par ton lien de parrainage"
        XCTAssertTrue(screen.hasPrefix(opening), screen)
        XCTAssertTrue(empty.hasPrefix(opening), empty)
        XCTAssertTrue(empty.hasSuffix("apparaissent ici."), empty)
    }

    // MARK: - « Mes packs » : un état vide d'une ligne, une erreur avec son geste, le vouvoiement des Réglages

    func test_myPacks_emptyAndError_areOneLineEach_inEveryLanguage() throws {
        let kit = try kit()
        try assertTranslated(kit, "shop.mine.empty", french: "Aucun pack installé")
        try assertTranslated(kit, "sticker.sheet.tab.shop", french: "Boutique")
        XCTAssertNil(kit["shop.mine.openShop"], "« Boutique » a déjà sa clé dans le kit : un mot, une clé")
        try assertTranslated(kit, "shop.error.load", french: "La boutique n’a pas pu se charger.")
    }

    func test_myPacks_error_offersRetry_andEmptyOpensTheShop_whenTheHostCanShowIt() throws {
        let view = try code("packages/MeeshySDK/Sources/MeeshyUI/Packs/MyPacksView.swift")
        XCTAssertTrue(view.contains("\"common.retry\""), "l'erreur porte son geste")
        XCTAssertTrue(view.contains("Task { await store.load(domains: nil) }"), "« Réessayer » rejoue le chargement de la vue")
        XCTAssertTrue(view.contains("if let onOpenShop {"), "sans chemin vers la boutique, la ligne reste seule")
        XCTAssertTrue(view.contains("\"sticker.sheet.tab.shop\""), "le bouton reprend le mot « Boutique » du kit")
        let host = try code("apps/ios/Meeshy/Features/Settings/Views/PacksSettingsView.swift")
        XCTAssertTrue(host.contains("onOpenShop: { page = .shop }"), "l'hôte ouvre la page Boutique qu'il porte déjà")
    }

    func test_packs_frenchAddressesTheReaderFormally_likeTheSettingsRowThatLeadsThere() throws {
        let kit = try kit()
        let expected = [
            "shop.error.insufficient": "Il vous manque des Meeshes pour ce pack.",
            "shop.viewer.equip.failed": "Impossible d’équiper cet élément. Réessayez.",
            "shop.viewer.download.body": "Installez ce pack pour voir ses éléments.",
            "shop.viewer.zoom.hint": "Pincez ou touchez deux fois pour zoomer"
        ]
        for (key, french) in expected { XCTAssertEqual(kit[key]?["fr"], french, key) }
        for key in ["shop.mine.empty", "shop.error.load"] {
            let french = try XCTUnwrap(kit[key]?["fr"])
            XCTAssertFalse(french.contains("t’attend"), french)
            XCTAssertFalse(french.contains("Réessaie"), french)
        }
    }

    func test_referralLinkToShare_picksTheFirstServedLink_andNilWhenThereIsNone() async throws {
        let service = MockAffiliateService()
        let sut = AffiliatesViewModel(affiliateService: service, currentUserId: "me")
        let none = await sut.referralLinkToShare()
        XCTAssertNil(none, "aucun lien : l'écran « Parrainage » prend le relais")
        service.listTokensResult = .success([
            AffiliateToken(id: "t0", token: "a", name: "sans lien", affiliateLink: nil, maxUses: nil, currentUses: 0, isActive: true, expiresAt: nil, createdAt: "2026-11-01T00:00:00Z", _count: nil, clickCount: 0),
            AffiliateToken(id: "t1", token: "b", name: "avec lien", affiliateLink: "https://meeshy.me/join/b", maxUses: nil, currentUses: 0, isActive: true, expiresAt: nil, createdAt: "2026-11-01T00:00:00Z", _count: nil, clickCount: 0),
        ])
        let link = await sut.referralLinkToShare()
        XCTAssertEqual(link?.absoluteString, "https://meeshy.me/join/b")
    }

    func test_communityConversationWord_replacesChannelAndCanal_withTheWordOfTheTabs() throws {
        let kit = try kit()
        try assertTranslated(kit, "community.addChannel.title", french: "Ajouter une conversation")
        try assertTranslated(kit, "community.detail.channels.empty.action", french: "Créer une conversation")
        try assertTranslated(kit, "community.detail.leave.confirm.message", french: "Vous n'aurez plus accès aux conversations de cette communauté.")
        try assertTranslated(kit, "community.settings.leave.confirm.message", french: "Vous n'aurez plus accès aux conversations de cette communauté.")
        try assertTranslated(kit, "community.settings.delete.confirm.message", french: "Cette action est irréversible. La communauté et la liste de ses membres seront supprimées définitivement ; ses conversations restent, hors de la communauté.")
        XCTAssertEqual(kit["community.detail.channels.empty.title"]?["fr"], "Aucune conversation pour l’instant")
        XCTAssertEqual(kit["community.detail.channels.empty.title"]?["en"], "No conversations yet", "le catalogue anglais disait encore « channels »")
        for key in ["community.detail.leave.confirm.message", "community.settings.leave.confirm.message", "community.settings.delete.confirm.message"] {
            XCTAssertFalse(try XCTUnwrap(kit[key]?["fr"]).contains("canaux"), key)
            XCTAssertFalse(try XCTUnwrap(kit[key]?["fr"]).contains("channels"), key)
        }
        XCTAssertTrue(try XCTUnwrap(kit["community.settings.delete.confirm.message"]?["fr"]).contains("irréversible"), "la conséquence irréversible reste")
    }

    /// La suppression d'une communauté efface ses membres et DÉTACHE ses conversations (`communityId: null`,
    /// `routes/communities/settings.ts`) : la conséquence dite doit être celle que le serveur exécute, ni plus, ni moins.
    func test_communityDeleteConfirmation_saysWhatTheServerDeletes_andThatConversationsRemain() throws {
        let values = try XCTUnwrap(try kit()["community.settings.delete.confirm.message"])
        let french = try XCTUnwrap(values["fr"])
        XCTAssertTrue(french.contains("membres"))
        XCTAssertTrue(french.contains("conversations restent"), "les conversations ne sont pas supprimées : elles quittent la communauté")
        XCTAssertFalse(french.contains("conversations seront supprimées"))
        XCTAssertTrue(try XCTUnwrap(values["en"]).contains("conversations remain"))
        XCTAssertTrue(try XCTUnwrap(values["de"]).contains("unwiderruflich"))
    }

    func test_communitySources_defaultValuesAgreeWithTheCatalog() throws {
        let add = try code("packages/MeeshySDK/Sources/MeeshyUI/Community/CommunityAddChannelScreen.swift")
        XCTAssertTrue(add.contains("defaultValue: \"Ajouter une conversation\""))
        let detail = try code("packages/MeeshySDK/Sources/MeeshyUI/Community/CommunityDetailScreen.swift")
        XCTAssertFalse(detail.contains("No Channels Yet"))
        XCTAssertTrue(detail.contains("defaultValue: \"Créer une conversation\""))
        XCTAssertFalse(detail.contains("channels de cette communauté"))
        let settings = try code("packages/MeeshySDK/Sources/MeeshyUI/Community/CommunitySettingsScreen.swift")
        XCTAssertFalse(settings.contains("canaux"))
    }

    // MARK: - Épure 2/3 (#18088, constats 1 à 4)

    func test_epure2_removedKeys_areGoneFromEveryLanguage_andNoSourceReadsThem() throws {
        let app = try app(), kit = try kit(), sources = try shippedSources()
        for key in ["new_conversation.contacts.empty.subtitle", "circles.offline.empty"] {
            XCTAssertNil(app[key], "\(key) : encore au catalogue de l'app")
            XCTAssertFalse(sources.contains("\"\(key)\""), "\(key) : une source la lit encore")
        }
        XCTAssertNil(kit["community.addChannel.empty.hint"], "encore au catalogue du kit")
        XCTAssertFalse(sources.contains("\"community.addChannel.empty.hint\""))
    }

    func test_newConversationContactsEmpty_isTheTitleAlone_theSearchBarSaysTheRest() throws {
        let source = try code("apps/ios/Meeshy/Features/Main/Views/NewConversationView.swift")
        XCTAssertTrue(source.contains("new_conversation.contacts.empty.title"))
        XCTAssertFalse(source.contains("new_conversation.contacts.empty.subtitle"))
    }

    /// Hors ligne et sans cercle en mémoire, « Hors ligne » seul se lisait comme la présence des personnes : l'état
    /// vide dit en une ligne que c'est le réseau qui manque et ce qui revient avec lui. La bannière, au-dessus d'une
    /// liste déjà affichée, garde le mot seul.
    func test_circlesOfflineEmpty_saysTheNetworkIsMissing_notThatPeopleAreOffline_inEveryLanguage() throws {
        XCTAssertEqual(CirclesTab.offlineEmptyTitle, served("circles.offline.empty.title"))
        let title = "Hors ligne : tes cercles reviennent avec le réseau"
        XCTAssertTrue(title.contains("réseau"))
        XCTAssertLessThanOrEqual(title.count, 60, "une ligne")
        try assertTranslated(try app(), "circles.offline.empty.title", french: title)
        XCTAssertEqual(try app()["circles.offline.banner"]?["fr"], "Hors ligne", "la bannière au-dessus de la liste reste le mot seul")
    }

    func test_starredEmpty_isOneLine_theGestureBehindAQuestion() throws {
        let note = StarredMessagesView.emptyInfoNote
        XCTAssertTrue(note.question.hasSuffix("?"), "le nom accessible du (i) est la question")
        XCTAssertEqual(note.text, served("starred.messages.empty.subtitle"))
        XCTAssertEqual(try app()["starred.messages.empty.subtitle"]?["fr"], "Appui long sur un message, puis « Ajouter aux favoris ».", "le geste reste appris à cet endroit")
        XCTAssertNotEqual(note.question, note.text)
        let source = try code("apps/ios/Meeshy/Features/Main/Views/StarredMessagesView.swift")
        XCTAssertTrue(source.contains("MeeshyInfoNoted(note: Self.emptyInfoNote"))
        XCTAssertFalse(source.contains("description: Text("), "plus de sous-titre sous le titre")
    }

    func test_starredEmptyQuestion_isTranslatedInEveryLanguage_neverCopiedFromFrench() throws {
        try assertTranslated(try app(), "starred.messages.empty.question", french: "Comment ajouter un message aux favoris ?")
    }

    // MARK: - Lot 1/3, passe de relecture : un nom court, une ligne exacte, une promesse tenue (#18088)

    func test_profileProgressionEntry_namesTheThreeThingsWithTheGameWords_inEveryLanguage() throws {
        try assertTranslated(try app(), "profile.progression.subtitle", french: "Médailles, niveau et Flamme")
        let source = try code("apps/ios/Meeshy/Features/Profile/Views/ProfileProgressionEntry.swift")
        XCTAssertTrue(source.contains("defaultValue: \"Médailles, niveau et Flamme\""))
        XCTAssertFalse(source.contains("Badges, niveau et série"), "le mot des réglages et du jeu, pas celui d'avant")
    }

    func test_notificationsReactionsEmpty_isSpelledWithItsAccent_defaultAndCatalog() throws {
        XCTAssertEqual(try kit()["notifications.empty.reactions"]?["fr"], "Aucune réaction")
        let source = try code("packages/MeeshySDK/Sources/MeeshyUI/Notifications/NotificationListScreen.swift")
        XCTAssertTrue(source.contains("defaultValue: \"Aucune réaction\""))
        XCTAssertFalse(source.contains("Aucune reaction"))
    }

    /// Règle 7 : la phrase du consentement est visible au repos, et elle dit la vérité du serveur (#14587) :
    /// on refuse ICI, un partage retiré ne se rallume pas en place — redescendre à Proche, puis refaire le rituel.
    func test_ritualWithdrawal_saysWhereToRefuse_andThatRelightingInPlaceNeedsTheRitualAgain_inEveryLanguage() throws {
        let expected = "Chaque partage se refuse ici ; un partage retiré ne se rallume pas en place : redescends à Proche, puis refais le rituel."
        XCTAssertEqual(BloodRitualConsentCopy.withdrawal, served("circles.ritual.consent.withdrawal"))
        try assertTranslated(try app(), "circles.ritual.consent.withdrawal", french: expected)
        XCTAssertFalse(expected.contains("Bientôt"), "plus de promesse datée")
        XCTAssertFalse(expected.contains("pas encore possible"), "le retrait existe (#14401) ; ce qui n'existe pas, c'est le rallumage en place")
        let presentation = try code("apps/ios/Meeshy/Features/Contacts/CirclesPresentation.swift")
        XCTAssertTrue(presentation.contains("defaultValue: \"\(expected)\""), "le repli suit la phrase du catalogue")
        let view = try code("apps/ios/Meeshy/Features/Contacts/BloodRitualView.swift")
        XCTAssertTrue(view.contains("Text(BloodRitualConsentCopy.withdrawal)"), "la phrase reste visible au repos, sans (i)")
        let stale: [String: String] = [
            "en": "not possible yet", "es": "aún no es posible", "pt-BR": "ainda não é possível",
            "de": "noch nicht möglich", "it": "non è ancora possibile", "ar": "غير متاح بعد",
        ]
        let values = try XCTUnwrap(try app()["circles.ritual.consent.withdrawal"])
        for language in Self.otherLanguages {
            XCTAssertFalse(try XCTUnwrap(values[language], language).contains(stale[language] ?? "\u{0}"), "\(language) : la phrase périmée du retrait impossible est partie")
        }
    }

    func test_ritualConsentIntro_doesNotPromiseAReturnThatIsNotAvailable_inEveryLanguage() throws {
        let expected = "Avant de sceller, choisis ce que tu partages avec %@. Chaque partage est refusable."
        try assertTranslated(try app(), "circles.ritual.consent.intro", french: expected)
        let view = try code("apps/ios/Meeshy/Features/Contacts/BloodRitualView.swift")
        XCTAssertTrue(view.contains("defaultValue: \"\(expected)\""))
        XCTAssertFalse(view.contains("tu pourras y revenir"))
        for language in ["fr"] + Self.otherLanguages {
            XCTAssertEqual(specifiers(in: try XCTUnwrap(try app()["circles.ritual.consent.intro"]?[language])), ["%@"], language)
        }
    }

    /// « Mes amis » et le carnet envoient le même SMS : celui qui porte le lien de parrainage du compte,
    /// jamais le texte de repli sans parrainage.
    func test_myFriendsInvite_sendsTheReferralText_likeThePhonebook() throws {
        for path in ["apps/ios/Meeshy/Features/Contacts/ContactsListTab.swift", "apps/ios/Meeshy/Features/Contacts/PhonebookListView.swift"] {
            let source = try code(path)
            XCTAssertTrue(source.contains("invitationMessage(for: contact)"), path)
            XCTAssertFalse(source.contains("invitationTarget = PhonebookInvitation.prepare(for: contact)"), path)
        }
    }
}
