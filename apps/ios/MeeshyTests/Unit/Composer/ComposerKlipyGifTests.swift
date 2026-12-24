import XCTest
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **La puce GIF du produit** (#22998, #22991, décision #22989) : elle n'existe
/// que si `/integrations` sert une clé KLIPY à iOS ; le GIF choisi part par sa
/// référence, jamais par son fichier (#23146).
@MainActor
final class ComposerKlipyGifTests: XCTestCase {

    private static let key = "abcdefghijklmnop_0123"

    // MARK: Absence de clé ⇒ pas de puce

    func test_client_withoutKlipyKey_isAbsent() {
        XCTAssertNil(KlipyAvailability.client(for: .none))
    }

    func test_client_withKlipyKey_isServed() {
        XCTAssertNotNil(KlipyAvailability.client(for: ClientIntegrations(klipy: .init(key: Self.key))))
    }

    func test_panelChips_withoutGif_haveNoGifChip() {
        let chips = ComposerStickerShelf.chips(suggested: nil, recents: [], favorites: [], gif: false)
        XCTAssertFalse(chips.contains(.gif))
    }

    func test_panelChips_withGif_endWithGifChip() {
        let chips = ComposerStickerShelf.chips(suggested: nil, recents: [], favorites: [], gif: true)
        XCTAssertEqual(chips.last, .gif)
    }

    func test_drawerState_servesGifChipOnlyWhenOffered() {
        let reading = ComposerTextReading(text: "")
        let usage = StickerUsageStore(defaults: UserDefaults(suiteName: "gif.\(UUID().uuidString)")!)
        let without = ComposerStickerDrawerState(reading: reading, pick: nil, chosen: nil, usage: usage) { _ in }
        let with = ComposerStickerDrawerState(reading: reading, pick: nil, chosen: nil, usage: usage, gif: true) { _ in }
        XCTAssertFalse(without.chips.contains(.gif))
        XCTAssertTrue(with.chips.contains(.gif))
    }

    // MARK: Le GIF part par sa référence, jamais par ses octets (#23146)

    private static func media(_ slug: String = "chat-roux", kind: KlipyKind = .gifs) -> KlipyMedia {
        KlipyMedia(id: slug, kind: kind, title: "Chat roux",
                   preview: KlipyRendition(url: URL(string: "https://static.klipy.com/\(slug)-sm.webp")!, width: 220, height: 160),
                   full: KlipyRendition(url: URL(string: "https://static.klipy.com/\(slug)-md.gif")!, width: 480, height: 350))
    }

    func test_pick_ofAKlipyGif_isAProviderReferenceWithoutURL() throws {
        let pick = try XCTUnwrap(KlipyReferencePick.pick(for: Self.media()))
        guard case .provider(let ref) = pick.reference else { return XCTFail("une référence de fournisseur était attendue") }
        XCTAssertEqual(ref.slug, "chat-roux")
        XCTAssertEqual(ref.media, .gif)
        let json = String(decoding: try JSONEncoder().encode(pick.reference), as: UTF8.self)
        XCTAssertFalse(json.contains("http"))
    }

    func test_pick_ofAKlipySticker_isAStickerReference() throws {
        let pick = try XCTUnwrap(KlipyReferencePick.pick(for: Self.media(kind: .stickers)))
        guard case .provider(let ref) = pick.reference else { return XCTFail("une référence de fournisseur était attendue") }
        XCTAssertEqual(ref.media, .sticker)
    }

    /// Hors chiffrement, la référence part en message `sticker` : une référence, AUCUNE pièce jointe, aucun
    /// octet téléversé.
    func test_sendRoute_ofAKlipyReference_sendsTheReferenceAlone() throws {
        let pick = try XCTUnwrap(KlipyReferencePick.pick(for: Self.media()))
        let sticker = MessageSticker.byReference(pick.reference)
        guard case .reference(let routed) = StickerSendRoute.route(for: sticker, endToEnd: false) else {
            return XCTFail("le GIF doit partir par sa référence")
        }
        let outgoing = StickerSendRoute.outgoing(sticker: routed, conversationId: ConversationID("c1"),
                                                 relation: .none, protection: nil, originalLanguage: "fr")
        XCTAssertEqual(outgoing.optimisticMessageType, .sticker)
        XCTAssertNil(outgoing.attachments.ids)
        XCTAssertNil(outgoing.attachments.previews)
        XCTAssertEqual(outgoing.sticker?.ref, pick.reference)
        XCTAssertEqual(outgoing.content, "")
    }

    func test_sendRoute_ofAKlipyReference_inAnEncryptedConversation_travelsSealed_neverInClear() throws {
        let pick = try XCTUnwrap(KlipyReferencePick.pick(for: Self.media()))
        XCTAssertEqual(StickerSendRoute.route(for: MessageSticker.byReference(pick.reference), endToEnd: true), .sealed(pick.reference))
    }

    func test_choosingInTheShelf_handsTheReferenceToTheDestination() throws {
        let client = try XCTUnwrap(KlipyAvailability.client(for: ClientIntegrations(klipy: .init(key: Self.key))))
        var received: [StickerReferencePick] = []
        let shelf = try XCTUnwrap(KlipyReferencePick.shelf(client: client) { received.append($0) })
        shelf.onPick(Self.media())
        XCTAssertEqual(received.count, 1)
        XCTAssertEqual(received.first, KlipyReferencePick.pick(for: Self.media()))
    }

    /// Une destination qui ne reçoit pas de référence (conversation chiffrée) n'a pas de puce GIF : absente,
    /// jamais grisée.
    func test_shelf_withoutReferenceDestination_isAbsent() throws {
        let client = try XCTUnwrap(KlipyAvailability.client(for: ClientIntegrations(klipy: .init(key: Self.key))))
        XCTAssertNil(KlipyReferencePick.shelf(client: client, onReference: nil))
        XCTAssertNil(KlipyReferencePick.shelf(client: nil) { _ in })
    }

    func test_drawerGifChip_followsTheSameLaw() throws {
        let client = try XCTUnwrap(KlipyAvailability.client(for: ClientIntegrations(klipy: .init(key: Self.key))))
        let plain = StickerSheetDestination(diesCut: true) { _ in }
        XCTAssertFalse(KlipyReferencePick.offersGif(client: client, drawer: plain))
        XCTAssertFalse(KlipyReferencePick.offersGif(client: nil, drawer: plain.receivingReferences { _ in }))
        XCTAssertTrue(KlipyReferencePick.offersGif(client: client, drawer: plain.receivingReferences { _ in }))
    }

    /// Aucun site de l'app ne télécharge plus le fichier d'un GIF choisi pour le renvoyer (réhébergement).
    func test_noSite_downloadsTheChosenGifToSendIt() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy")
        let files = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)?
            .compactMap { $0 as? URL }.filter { $0.pathExtension == "swift" } ?? []
        XCTAssertFalse(files.isEmpty)
        let offenders = try files.filter {
            let code = try String(contentsOf: $0, encoding: .utf8)
            return code.contains("KlipyGifPayload") || code.contains("case gif(KlipyMedia)")
        }.map(\.lastPathComponent)
        XCTAssertEqual(offenders, [])
    }

    // MARK: Aucun avertissement d'adresse IP dans l'app (#23190)

    func test_gifShelf_carriesTheClientWithoutAnyNotice() throws {
        let client = try XCTUnwrap(KlipyAvailability.client(for: ClientIntegrations(klipy: .init(key: Self.key))))
        let shelf = KlipyAvailability.shelf(client: client) { _ in }
        XCTAssertTrue(shelf.search is KlipyClient)
        XCTAssertEqual(Mirror(reflecting: shelf).children.compactMap(\.label), ["search", "onPick"])
    }

    @MainActor
    func test_termsOfService_sayWhatKlipyReceives_inEveryLanguage() {
        XCTAssertEqual(Set(TermsOfServiceView.sections.keys), ["fr", "en"])
        for (language, sections) in TermsOfServiceView.sections {
            let thirdParty = sections.filter { $0.content.contains("KLIPY") }
            XCTAssertEqual(thirdParty.count, 1, language)
            XCTAssertTrue(thirdParty.first?.content.contains("IP") == true, language)
            XCTAssertEqual(sections.last?.title, "Contact", language)
        }
    }

    // MARK: L'inscription et la connexion sont dites dans les conditions, plus sur les écrans (#24003)

    @MainActor
    func test_termsOfService_sayHowSignUpAndSignInWork_inEveryLanguage() {
        for (language, sections) in TermsOfServiceView.sections {
            // Une section s'ajoute, aucune ne se perd, et les deux langues en disent autant (#26309 : la seizième).
            XCTAssertGreaterThanOrEqual(sections.count, 16, language)
            XCTAssertEqual(sections.count, TermsOfServiceView.sections["fr"]?.count, language)
            let access = sections[1].content
            for figure in ["7 ", "28 ", "365 ", "30 ", "10 "] {
                XCTAssertTrue(access.contains(figure), "\(language) \(figure)")
            }
            XCTAssertTrue(access.contains("e-mail") || access.contains("email"), language)
        }
    }

    // MARK: Le cercle de Sang est dit dans les conditions : le mode fantôme n'y retient rien (#25220)

    @MainActor
    func test_termsOfService_sayWhatTheBloodCircleOpens_inEveryLanguage() {
        let titles = ["fr": "Cercle de Sang", "en": "Blood Circle"]
        let traces = [
            "fr": ["accusés de remise", "accusés de lecture", "vues de stories", "présence dans la conversation", "indicateur de frappe", "médias que vous avez consultés"],
            "en": ["delivery receipts", "read receipts", "story views", "presence in the conversation", "typing indicator", "media you have viewed"],
        ]
        let rules = [
            "fr": ["Le mode fantôme ne retient aucune", "quel que soit votre âge", "coupée pour tout le monde", "de Sang à Proche", "signalez-le"],
            "en": ["Ghost mode holds back none", "whatever your age", "cut off for everyone", "from Blood to Close", "report them"],
        ]
        for (language, sections) in TermsOfServiceView.sections {
            let blood = sections.filter { $0.title == titles[language] }
            XCTAssertEqual(blood.count, 1, language)
            let content = blood.first?.content ?? ""
            for expected in (traces[language] ?? []) + (rules[language] ?? []) {
                XCTAssertTrue(content.contains(expected), "\(language) \(expected)")
            }
            XCTAssertEqual(traces[language]?.count, 6, language)
            let position = sections.firstIndex { $0.title == titles[language] } ?? -1
            XCTAssertTrue(position > 0 && sections[position - 1].content.contains("7 "), language)
        }
    }

    // MARK: L'âge minimal et les règles des mineurs sont dits dans les conditions (#24033)

    @MainActor
    func test_termsOfService_sayTheMinimumAgeAndTheRulesForMinors_inEveryLanguage() {
        for (language, sections) in TermsOfServiceView.sections {
            let minors = sections[2].content
            for expected in ["13", "17", "safety@meeshy.me", "privacy@meeshy.me", "meeshy.me/minors"] {
                XCTAssertTrue(minors.contains(expected), "\(language) \(expected)")
            }
            for otherAge in ["15", "16"] {
                XCTAssertFalse(minors.contains(otherAge), "\(language) \(otherAge)")
            }
        }
    }
}
