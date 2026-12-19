import XCTest
@testable import MeeshySDK

/// #24912 — ma fiche gardée par le cache (sous mon identifiant ET sous mon pseudo, quand je l'ai ouverte par un lien)
/// suit ce que je viens d'écrire sur mon compte : la rouvrir ne montre pas l'ancienne bio avant le réseau.
final class OwnProfileCacheRepaintTests: XCTestCase {

    private func cached() -> MeeshyUser {
        MeeshyUser(id: "u-me", username: "me", displayName: "Moi", bio: "Ancienne bio",
                   avatar: "https://cdn/old.png", isOnline: true,
                   voiceSampleUrl: "https://cdn/voice.m4a", city: "Madrid")
    }

    func test_carryingOwnEdits_editedAccount_takesNameBioPhotoAndCity() throws {
        let me = MeeshyUser(id: "u-me", username: "moi", displayName: "Moi bis", bio: "Nouvelle bio",
                            avatar: "https://cdn/new.png", city: "Lyon")
        let repainted = try XCTUnwrap(cached().carryingOwnEdits(from: me))
        XCTAssertEqual(repainted.username, "moi")
        XCTAssertEqual(repainted.displayName, "Moi bis")
        XCTAssertEqual(repainted.bio, "Nouvelle bio")
        XCTAssertEqual(repainted.avatar, "https://cdn/new.png")
        XCTAssertEqual(repainted.city, "Lyon")
    }

    func test_carryingOwnEdits_keepsWhatTheAccountDoesNotCarry() throws {
        let me = MeeshyUser(id: "u-me", username: "me", displayName: "Moi", bio: "Nouvelle bio")
        let repainted = try XCTUnwrap(cached().carryingOwnEdits(from: me))
        XCTAssertEqual(repainted.voiceSampleUrl, "https://cdn/voice.m4a")
        XCTAssertEqual(repainted.isOnline, true)
    }

    func test_carryingOwnEdits_bioClearedOnTheAccount_isClearedInTheCache() throws {
        let me = MeeshyUser(id: "u-me", username: "me", displayName: "Moi", bio: nil,
                            avatar: "https://cdn/old.png", city: "Madrid")
        XCTAssertNil(try XCTUnwrap(cached().carryingOwnEdits(from: me)).bio)
    }

    func test_carryingOwnEdits_nothingChanged_isNil() {
        let me = MeeshyUser(id: "u-me", username: "me", displayName: "Moi", bio: "Ancienne bio",
                            avatar: "https://cdn/old.png", city: "Madrid")
        XCTAssertNil(cached().carryingOwnEdits(from: me))
    }

    func test_carryingOwnEdits_someoneElse_isNil() {
        XCTAssertNil(cached().carryingOwnEdits(from: MeeshyUser(id: "u-bob", username: "bob", bio: "x")))
    }
}
