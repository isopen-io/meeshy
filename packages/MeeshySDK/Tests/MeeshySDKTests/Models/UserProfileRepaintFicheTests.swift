import XCTest
@testable import MeeshySDK

/// #24912 — la passerelle pousse à chaque lecteur SA fiche dans `user:updated` : bio, décor, voix, ville, adresses,
/// fuseau, composés pour lui. Le groupe se reconnaît à `voicePublic` ; une valeur à `null` dit « plus servi à toi »
/// et efface ce que la copie gardait, une charge sans le groupe ne touche à rien de la fiche.
final class UserProfileRepaintFicheTests: XCTestCase {

    private func event(_ changes: String, userId: String = "u-bob") throws -> UserUpdatedEvent {
        let json = #"{"userId":"\#(userId)","changes":\#(changes)}"#
        return try JSONDecoder().decode(UserUpdatedEvent.self, from: Data(json.utf8))
    }

    private let fullFiche = #"""
    {"bio":"Nouvelle bio","bioLanguage":"fr","bioTranslation":null,"languages":["fr"],
     "profileDecor":{"avatarRing":{"pack":"p","item":"ring-1","origin":"builtin"}},
     "voicePublic":true,"voiceSampleUrl":"https://cdn/voice.m4a","voiceSampleDurationMs":4200,"voiceQuality":0.8,
     "city":"Lyon","addresses":[{"id":"a1","title":"Site","url":"https://exemple.fr","glyph":"site"}],
     "lockedAddresses":[{"circle":"CLOSE","count":2}],"timezone":"Europe/Paris"}
    """#

    private let closedFiche = #"""
    {"bio":null,"bioLanguage":null,"bioTranslation":null,"languages":[],"profileDecor":null,
     "voicePublic":false,"voiceSampleUrl":null,"voiceSampleDurationMs":null,"voiceQuality":null,
     "city":null,"addresses":[],"lockedAddresses":[],"timezone":null}
    """#

    private func bob() -> MeeshyUser {
        MeeshyUser(
            id: "u-bob", username: "bob", displayName: "Bob", bio: "Ancienne bio",
            timezone: "Europe/Madrid",
            voicePublic: true, voiceSampleUrl: "https://cdn/old.m4a", voiceSampleDurationMs: 1000, voiceQuality: 0.5,
            addresses: ServedProfileAddresses([]), city: "Madrid", cityCircle: "FRIEND"
        )
    }

    func test_decode_ficheGroup_readsEveryServedField() throws {
        let fiche = try XCTUnwrap(try event(fullFiche).fiche)
        XCTAssertEqual(fiche.bio, "Nouvelle bio")
        XCTAssertEqual(fiche.city, "Lyon")
        XCTAssertEqual(fiche.timezone, "Europe/Paris")
        XCTAssertTrue(fiche.voicePublic)
        XCTAssertEqual(fiche.voiceSampleUrl, "https://cdn/voice.m4a")
        XCTAssertEqual(fiche.voiceSampleDurationMs, 4200)
        XCTAssertEqual(fiche.addresses.items.map(\.id), ["a1"])
        XCTAssertEqual(fiche.lockedAddresses.groups, [.init(circle: .close, count: 2)])
        XCTAssertEqual(fiche.profileDecor?.avatarRing?.item, "ring-1")
    }

    func test_decode_payloadWithoutFicheGroup_hasNoFiche() throws {
        XCTAssertNil(try event(#"{"avatar":"https://cdn/new.png"}"#).fiche)
    }

    func test_repaintedUser_ficheGroup_appliesBioVoiceCityAddressesAndTimezone() throws {
        let repainted = try XCTUnwrap(try event(fullFiche).repainted(bob()))
        XCTAssertEqual(repainted.bio, "Nouvelle bio")
        XCTAssertEqual(repainted.city, "Lyon")
        XCTAssertEqual(repainted.timezone, "Europe/Paris")
        XCTAssertEqual(repainted.voiceSampleUrl, "https://cdn/voice.m4a")
        XCTAssertEqual(repainted.voiceSampleDurationMs, 4200)
        XCTAssertEqual(repainted.addresses?.items.map(\.id), ["a1"])
        XCTAssertEqual(repainted.lockedAddresses?.groups.first?.count, 2)
        XCTAssertEqual(repainted.profileDecor?.avatarRing?.item, "ring-1")
        XCTAssertEqual(repainted.displayName, "Bob")
    }

    func test_repaintedUser_closedFiche_erasesWhatTheCircleNoLongerServes() throws {
        let repainted = try XCTUnwrap(try event(closedFiche).repainted(bob()))
        XCTAssertNil(repainted.bio)
        XCTAssertNil(repainted.city)
        XCTAssertNil(repainted.timezone)
        XCTAssertEqual(repainted.voicePublic, false)
        XCTAssertNil(repainted.voiceSampleUrl)
        XCTAssertEqual(repainted.addresses?.items, [])
    }

    func test_repaintedUser_identicalFiche_isNil() throws {
        let once = try XCTUnwrap(try event(fullFiche).repainted(bob()))
        XCTAssertNil(try event(fullFiche).repainted(once))
    }

    func test_repaintedUser_eventWithoutFiche_keepsTheFicheFields() throws {
        let repainted = try XCTUnwrap(try event(#"{"avatar":"https://cdn/new.png"}"#).repainted(bob()))
        XCTAssertEqual(repainted.bio, "Ancienne bio")
        XCTAssertEqual(repainted.city, "Madrid")
        XCTAssertEqual(repainted.voiceSampleUrl, "https://cdn/old.m4a")
    }

    func test_repaintedUser_otherUser_isNil() throws {
        XCTAssertNil(try event(fullFiche, userId: "u-alice").repainted(bob()))
    }
}
