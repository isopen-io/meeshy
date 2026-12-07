import XCTest
@testable import Meeshy
import MeeshySDK

/// L'aperçu d'une personne dans toutes les listes (vue Amis v3, K1–K3, O2, Q1, #22739) : le menu par relation, la
/// personne telle que l'aperçu la lit, l'en-tête en bannière et le bloc Jeu selon ce qui est servi, les réponses
/// libellées d'une demande, et — au niveau de la source — l'aperçu posé sur la LIGNE ENTIÈRE de chaque liste.
@MainActor
final class PersonPreviewTests: XCTestCase {

    private let everything = Set(PersonPreviewAction.allCases)

    private func menu(_ relation: PersonPreviewRelation, _ gestures: Set<PersonPreviewAction>? = nil) -> [[PersonPreviewAction]] {
        PersonPreviewActions.groups(relation: relation, gestures: gestures ?? everything)
    }

    // MARK: - K1 · le menu par relation

    func test_menu_requestReceived_offersProfileWrite_thenAnswers_thenBlock() {
        XCTAssertEqual(menu(.requestReceived), [[.profile, .write], [.accept, .ritual, .decline], [.block]])
    }

    func test_menu_requestSent_offersCancel_neverAcceptNorDecline() {
        XCTAssertEqual(menu(.requestSent), [[.profile, .write], [.ritual, .cancel], [.block]])
    }

    func test_menu_stranger_offersOnlyItsGestures() {
        XCTAssertEqual(menu(.stranger), [[.profile, .write], [.block]], "ni accepter, ni refuser, ni annuler, ni rituel")
    }

    func test_menu_anActionShows_onlyIfTheHostKnowsIt() {
        XCTAssertEqual(menu(.requestReceived, [.accept, .decline, .block]), [[.accept, .decline], [.block]])
        XCTAssertEqual(menu(.stranger, [.block]), [[.block]])
        XCTAssertEqual(menu(.stranger, []), [], "un groupe vide n'existe pas")
    }

    func test_menu_everyActionHasWordsAndAGlyph() {
        for action in PersonPreviewAction.allCases {
            XCTAssertFalse(PersonPreviewCopy.title(action).isEmpty, "\(action)")
            XCTAssertFalse(PersonPreviewCopy.symbol(action).isEmpty, "\(action)")
        }
        XCTAssertEqual(PersonPreviewCopy.title(.accept), FriendRequestAnswerCopy.accept, "le menu et le bouton disent le même mot")
        XCTAssertEqual(PersonPreviewCopy.title(.decline), FriendRequestAnswerCopy.decline)
    }

    // MARK: - La personne, telle que l'aperçu la lit

    func test_person_fromASuggestion_keepsItsServedDecor() {
        let ring = ServedProfileDecorItem(pack: "builtin", item: "aurora", origin: .builtin)
        let suggestion = FriendSuggestion(id: "u1", username: "awa", displayName: "Awa", avatarUrl: "https://cdn/a.jpg",
                                          reasons: [.inYourContacts], profileDecor: ServedProfileDecor(avatarRing: ring))
        let person = FriendRequestUser(previewing: suggestion)
        XCTAssertEqual(person.id, "u1")
        XCTAssertEqual(person.username, "awa")
        XCTAssertEqual(person.shownName, "Awa")
        XCTAssertEqual(person.avatar, "https://cdn/a.jpg")
        XCTAssertEqual(person.profileDecor?.avatarRing, ring)
    }

    func test_person_fromACirclePerson_carriesTheNameIGiveHer_andOnlyHerRing() {
        let ring = ServedProfileDecorItem(pack: "builtin", item: "aurora", origin: .builtin)
        let person = FriendRequestUser(previewing: CirclePerson(id: "u2", name: "Awa", username: nil, avatarURL: nil, ring: ring),
                                       name: "Awa ma sœur")
        XCTAssertEqual(person.shownName, "Awa ma sœur")
        XCTAssertEqual(person.username, "", "sans pseudo servi, l'aperçu ne l'écrit pas")
        XCTAssertEqual(person.profileDecor?.avatarRing, ring)
        XCTAssertNil(person.profileDecor?.banner)
        XCTAssertNil(FriendRequestUser(previewing: CirclePerson(id: "u3", name: "Léo", username: "leo", avatarURL: nil), name: "Léo").profileDecor)
    }

    // MARK: - K2 · l'en-tête en bannière, si elle est servie

    func test_banner_isServed_withAPhoto_orADrawableDesign_only() {
        XCTAssertTrue(FriendPreviewBanner.isServed(photo: "https://cdn/banner.jpg", decor: nil))
        XCTAssertFalse(FriendPreviewBanner.isServed(photo: nil, decor: nil), "rien de servi : l'en-tête d'avant")
        XCTAssertFalse(FriendPreviewBanner.isServed(photo: "", decor: .empty))
        let unknown = ServedProfileDecor(banner: ServedProfileDecorItem(pack: "no-such-pack", item: "no-such-item", origin: .unknown))
        XCTAssertFalse(FriendPreviewBanner.isServed(photo: nil, decor: unknown), "un décor que l'appareil ne sait pas dessiner ne pose pas de bannière")
    }

    // MARK: - K3 · le bloc Jeu, selon ce qui est servi

    private func game(glory: Int? = 11_000, pocket: Int? = nil) -> GameBannerBadgeModel {
        GameBannerBadgeModel(userId: "u1", level: 14, tier: .lueur, prestige: 0, rank: .murmure, division: .ii,
                             mythic: nil, pocket: pocket, glory: glory, levelMax: 14)
    }

    func test_gameBlock_nothingServed_orGameHidden_showsNoBlock() {
        XCTAssertNil(FriendPreviewGameFacts.make(nil, isHidden: false), "rien de servi : pas de bloc")
        XCTAssertNil(FriendPreviewGameFacts.make(game(), isHidden: true), "« Jeu masqué » le retire")
    }

    func test_gameBlock_saysLevelTierRankAndGlory() throws {
        let model = game()
        let facts = try XCTUnwrap(FriendPreviewGameFacts.make(model, isHidden: false))
        XCTAssertEqual(facts.level, GameText.bannerLevel(level: GameCopy.formatCount(14)))
        XCTAssertEqual(facts.tier, model.levelName)
        XCTAssertEqual(facts.tierKey, .lueur)
        XCTAssertEqual(facts.rank, model.rankName)
        XCTAssertEqual(facts.glory, model.gloryText)
        XCTAssertEqual(facts.progress, model.levelProgress)
        for said in [facts.level, facts.tier, facts.rank, GameCopy.gloryAmount(GameCopy.formatCount(11_000))] {
            XCTAssertTrue(facts.spoken.contains(said), "VoiceOver lit ce que le bloc montre : \(said)")
        }
    }

    func test_gameBlock_glory_onlyWhenServed() throws {
        let bare = try XCTUnwrap(FriendPreviewGameFacts.make(game(glory: nil), isHidden: false))
        XCTAssertNil(bare.glory, "la Gloire n'est pas servie à ce lecteur : elle ne s'écrit pas")
        XCTAssertFalse(bare.spoken.contains(GameBannerBadgeModel.gloryGlyph))
        XCTAssertEqual(bare.spoken, [bare.level, bare.tier, bare.rank].joined(separator: GameText.bannerSeparator))
    }

    /// La Flamme du jeu d'une personne ne se montre sur aucune fiche (#10093) — la carte d'aperçu comprise : le bloc
    /// ne la porte pas, même servie. La flamme de la carte est celle de notre série, sa pastille de la v2.
    func test_gameBlock_neverPaintsThePersonalFlame() throws {
        let standing = GameStanding(level: 14, tier: .lueur, prestige: 0, flame: .brasier, rank: .murmure, division: .ii)
        let model = try XCTUnwrap(GameBannerBadgeModel.of(GameStandingContent(standing: standing, treasuryTier: nil), userId: "u1"))
        let facts = try XCTUnwrap(FriendPreviewGameFacts.make(model, isHidden: false))
        XCTAssertFalse(facts.spoken.contains(GameCopy.flameFormName(.brasier)))
        let dress = try code("FriendPreviewDress.swift")
        XCTAssertFalse(dress.contains("FlameView"), "aucune vue du bloc ne peint la Flamme")
        XCTAssertFalse(dress.contains(".flame"))
    }

    // MARK: - O2 · les réponses libellées d'une demande reçue

    private func request(_ level: String?) -> FriendRequest {
        FriendRequest(
            id: "q1", senderId: "alice", receiverId: "bob", status: "pending",
            sender: FriendRequestUser(id: "alice", username: "alice", displayName: "Alice"),
            receiver: FriendRequestUser(id: "bob", username: "bob", displayName: "Bob"),
            createdAt: Date(timeIntervalSince1970: 0), targetLevel: level
        )
    }

    func test_requestRow_received_answersAreLabelled_declineThenAccept() {
        let content = FriendRequestRowContent.make(request: request(nil), direction: .received)
        XCTAssertEqual(content.answers, [.decline, .accept])
        XCTAssertEqual(content.glyphs, [], "plus de rond à glyphe pour répondre")
        XCTAssertEqual(content.relation, .requestReceived)
    }

    func test_requestRow_receivedBlood_keepsTheRitual_andOnlyDeclineIsLabelled() {
        let content = FriendRequestRowContent.make(request: request("BLOOD"), direction: .received)
        XCTAssertEqual(content.answers, [.decline], "un Sang ne s'accepte pas d'ici")
        XCTAssertEqual(content.glyphs, [.ritual], "le rituel du Sang reste")
    }

    func test_requestRow_sent_hasNoAnswer_cancelStaysAGlyph() {
        let content = FriendRequestRowContent.make(request: request(nil), direction: .sent)
        XCTAssertEqual(content.answers, [])
        XCTAssertEqual(content.glyphs, [.cancel])
        XCTAssertEqual(content.relation, .requestSent)
        XCTAssertEqual(FriendRequestRowContent.make(request: request("BLOOD"), direction: .sent).glyphs, [.ritual, .cancel])
    }

    func test_answerWords_areShort_andNameThePersonForVoiceOver() {
        XCTAssertEqual(FriendRequestAnswerCopy.accept.split(separator: " ").count, 1)
        XCTAssertEqual(FriendRequestAnswerCopy.decline.split(separator: " ").count, 1)
        XCTAssertTrue(FriendRequestAnswerCopy.acceptSpoken(name: "Awa").contains("Awa"))
        XCTAssertTrue(FriendRequestAnswerCopy.declineSpoken(name: "Awa").contains("Awa"))
    }

    // MARK: - K1 · l'aperçu se pose sur la LIGNE ENTIÈRE, dans toutes les listes de personnes

    private func code(_ file: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Contacts/\(file)"))
    }

    private func flat(_ source: String) -> String {
        source.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }

    /// La porteuse : « le long press est absent, on a juste un menu sans la carte ». L'aperçu était posé sur la seule
    /// identité : il manquait sous les gestes et dans le vide de la ligne. Il se pose sur la ligne, marges comprises.
    func test_friendRow_posesThePreviewOnTheWholeRow_notOnTheIdentityAlone() throws {
        let tab = flat(try code("ContactsListTab.swift"))
        XCTAssertTrue(
            tab.contains(".contentShape(Rectangle()) .modifier(FriendPreviewMenu("),
            "la ligne entière — sa forme de contact d'abord — porte l'aperçu"
        )
        XCTAssertFalse(tab.contains(".buttonStyle(.plain) .modifier(FriendPreviewMenu("), "plus sur la seule identité")
        let row = try XCTUnwrap(tab.range(of: ".modifier(FriendPreviewMenu("))
        let element = try XCTUnwrap(tab.range(of: ".accessibilityElement(children: .contain)", range: row.upperBound..<tab.endIndex))
        XCTAssertLessThan(tab.distance(from: row.upperBound, to: element.lowerBound), 400, "… avant que la ligne ne devienne un conteneur d'accessibilité")
    }

    /// Aucun geste de la ligne ne prend l'appui long à l'aperçu (Q1 a retiré celui du glyphe photo).
    func test_friendRow_noGestureTakesTheLongPress() throws {
        let tab = try code("ContactsListTab.swift")
        XCTAssertFalse(tab.contains("onLongPressGesture"))
        XCTAssertFalse(try code("FriendRowLive.swift").contains("onLongPressGesture"))
    }

    func test_everyPersonList_posesAPreviewOnItsRow() throws {
        XCTAssertTrue(try code("RequestsTab.swift").contains(".modifier(PersonPreview(preview))"), "« À répondre », « En attente », Mes cercles")
        XCTAssertTrue(try code("FriendSuggestionRow.swift").contains(".modifier(PersonPreview(PersonPreviewMenu("), "les suggestions")
        XCTAssertTrue(try code("ContactsShared.swift").contains(".modifier(PersonPreview(preview))"), "le carnet « Sur Meeshy »")
        XCTAssertTrue(try code("ContactsListTab.swift").contains("preview: preview(of: contact)"), "« Mes amis » : le carnet sur Meeshy")
        XCTAssertTrue(try code("PhonebookListView.swift").contains("PersonPreviewMenu("), "le carnet de la vue Amis")
        XCTAssertTrue(try code("CircleRows.swift").contains(".modifier(CirclePersonPreview("), "les personnes d'un cercle")
        XCTAssertTrue(try code("DiscoverTab.swift").contains(".modifier(PersonPreview(PersonPreviewMenu("), "les comptes trouvés")
    }

    /// Un menu contextuel ne s'ouvre jamais sans sa carte : chaque `contextMenu` des listes de personnes a son aperçu.
    func test_noContextMenuWithoutItsPreview_inThePersonLists() throws {
        for file in ["FriendPreview.swift", "PersonPreview.swift"] {
            let source = flat(try code(file))
            var rest = source[...]
            var menus = 0
            while let menu = rest.range(of: ".contextMenu {") {
                menus += 1
                let after = rest[menu.upperBound...].prefix(120)
                XCTAssertTrue(after.contains("} preview: {"), "\(file) : un menu sans carte")
                rest = rest[menu.upperBound...]
            }
            XCTAssertEqual(menus, 1, file)
        }
        for file in ["ContactsListTab.swift", "RequestsTab.swift", "FriendSuggestionRow.swift", "ContactsShared.swift",
                     "CircleRows.swift", "DiscoverTab.swift", "FriendRowLive.swift", "PhonebookListView.swift"] {
            XCTAssertFalse(try code(file).contains(".contextMenu"), "\(file) : l'aperçu passe par `FriendPreviewMenu` ou `PersonPreviewMenu`")
        }
    }

    func test_card_headsWithTheBanner_andCarriesTheGameBlock() throws {
        let card = try code("FriendPreview.swift")
        XCTAssertTrue(card.contains("FriendPreviewBanner.isServed(photo: bannerURL, decor: friend.profileDecor)"))
        XCTAssertTrue(card.contains("FriendSuggestionBanner("), "la bannière et son cadre : la peinture de la fiche")
        XCTAssertTrue(card.contains("FriendPreviewGameBlock(userId: friend.id)"))
    }

    // MARK: - Q1 · le glyphe photo ouvre le panneau d'ajout

    func test_photoGlyph_opensTheAddPanel_neverTheCameraDirectly() throws {
        let tab = try code("ContactsListTab.swift")
        XCTAssertTrue(tab.contains("Button { onReach(.attachments) }"))
        XCTAssertFalse(tab.contains("onReach(.camera)"), "plus de caméra directe au toucher")
        XCTAssertTrue(tab.contains("\"friends.row.send.a11y\""))
    }

    // MARK: - R · le catalogue, dans les sept langues

    private func catalog() throws -> [String: Any] {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Localizable.xcstrings")
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        return try XCTUnwrap(json["strings"] as? [String: Any])
    }

    func test_catalog_newWordsAreTranslatedInTheSevenLanguages() throws {
        let strings = try catalog()
        let keys = ["friends.answer.accept", "friends.answer.decline", "friends.preview.cancel-request", "friends.row.send.a11y"]
        for key in keys {
            let entry = try XCTUnwrap(strings[key] as? [String: Any], key)
            let localizations = try XCTUnwrap(entry["localizations"] as? [String: Any], key)
            for language in ["ar", "de", "en", "es", "fr", "it", "pt-BR"] {
                let unit = try XCTUnwrap((localizations[language] as? [String: Any])?["stringUnit"] as? [String: Any], "\(key) \(language)")
                XCTAssertFalse((unit["value"] as? String ?? "").isEmpty, "\(key) \(language)")
            }
        }
        XCTAssertNil(strings["friends.row.photo.a11y"], "la clé morte quitte le catalogue")
        XCTAssertNil(strings["friends.row.attach.a11y"])
        let send = try XCTUnwrap(((strings["friends.row.send.a11y"] as? [String: Any])?["localizations"] as? [String: Any])?["fr"] as? [String: Any])
        XCTAssertEqual((send["stringUnit"] as? [String: Any])?["value"] as? String, "Envoyer une photo ou un fichier à %@")
    }
}
