import XCTest
@testable import Meeshy

/// L'extension de notification agit au nom du compte que le push VISE (#21308) :
/// l'accusé de réception part avec le jeton de CE compte, vers SON serveur, et la
/// bulle pré-enregistrée tombe dans SA base. Un push qui vise un compte dont
/// l'appareil ne garde pas la session n'agit au nom de personne.
final class NSEPushAddresseeTests: XCTestCase {

    private let active = "65f0c0ffee0000000000aaaa"
    private let kept = "65f0c0ffee0000000000bbbb"
    private let production = "https://gate.meeshy.me"
    private let staging = "https://gate.staging.meeshy.me"

    private func resolve(
        _ userInfo: [AnyHashable: Any],
        activeUserId: String? = "65f0c0ffee0000000000aaaa",
        origins: [String: String] = ["65f0c0ffee0000000000bbbb": "https://gate.staging.meeshy.me"],
        keptSessions: Set<String> = ["65f0c0ffee0000000000bbbb"],
        trusted: Set<String> = ["https://gate.meeshy.me", "https://gate.staging.meeshy.me"]
    ) -> NSEPushAddressee {
        NSEPushAddressee.resolve(
            userInfo: userInfo,
            activeUserId: activeUserId,
            savedAccountOrigin: { origins[$0] },
            hasKeptSession: { keptSessions.contains($0) },
            isTrustedOrigin: { trusted.contains($0) }
        )
    }

    // MARK: - Le compte actif : rien ne change

    func test_resolve_chargeSansDestinataire_compteActif() {
        XCTAssertEqual(resolve(["type": "new_message"]), .activeAccount)
    }

    func test_resolve_destinataireEgalAuCompteActif_compteActif() {
        XCTAssertEqual(resolve(["recipientUserId": active]), .activeAccount)
    }

    func test_resolve_destinataireActifEntoureDEspaces_compteActif() {
        XCTAssertEqual(resolve(["recipientUserId": " \(active) "]), .activeAccount)
    }

    func test_resolve_destinataireVide_compteActif() {
        XCTAssertEqual(resolve(["recipientUserId": "  "]), .activeAccount)
    }

    func test_resolve_cleRecipientIdReconnue() {
        XCTAssertEqual(resolve(["recipientId": kept]), .keptAccount(userId: kept, serverOrigin: staging))
    }

    // MARK: - Un autre compte gardé : son jeton, son serveur

    func test_resolve_autreCompteGarde_sonServeur() {
        XCTAssertEqual(resolve(["recipientUserId": kept]), .keptAccount(userId: kept, serverOrigin: staging))
    }

    func test_resolve_autreCompteGardeSansCompteActif_sonServeur() {
        XCTAssertEqual(
            resolve(["recipientUserId": kept], activeUserId: nil),
            .keptAccount(userId: kept, serverOrigin: staging)
        )
    }

    // MARK: - Sinon : personne

    func test_resolve_autreCompteSansSession_aucun() {
        XCTAssertEqual(resolve(["recipientUserId": kept], keptSessions: []), .unreachable)
    }

    func test_resolve_compteInconnuDeLAppareil_aucun() {
        XCTAssertEqual(resolve(["recipientUserId": kept], origins: [:]), .unreachable)
    }

    func test_resolve_origineHorsListeDeConfiance_aucun() {
        XCTAssertEqual(
            resolve(["recipientUserId": kept], origins: [kept: "https://evil.example"]),
            .unreachable
        )
    }

    // MARK: - Le propriétaire des écritures

    func test_owner_compteActif_identiteEtOrigineActives() {
        let owner = NSEPushAddressee.activeAccount.owner(activeUserId: active, activeOrigin: production)
        XCTAssertEqual(owner, NSEPushAddressee.Owner(userId: active, serverOrigin: production))
    }

    func test_owner_compteActifSansSession_aucun() {
        XCTAssertNil(NSEPushAddressee.activeAccount.owner(activeUserId: nil, activeOrigin: production))
    }

    func test_owner_compteGarde_sonIdentiteEtSonOrigine_jamaisLesActives() {
        let owner = NSEPushAddressee.keptAccount(userId: kept, serverOrigin: staging)
            .owner(activeUserId: active, activeOrigin: production)
        XCTAssertEqual(owner, NSEPushAddressee.Owner(userId: kept, serverOrigin: staging))
    }

    func test_owner_injoignable_aucun() {
        XCTAssertNil(NSEPushAddressee.unreachable.owner(activeUserId: active, activeOrigin: production))
    }

    // MARK: - La liste des comptes telle que le trousseau la garde

    func test_savedAccountOrigins_decodeLaListeDuTrousseau() {
        let json = """
        [{"id":"\(kept)","username":"b","lastActiveAt":0,"keepsSession":true,"serverOrigin":"\(staging)"},
         {"id":"\(active)","username":"a","lastActiveAt":0,"keepsSession":true}]
        """
        let origins = NSEPushAddressee.savedAccountOrigins(fromKeychainJSON: json)
        XCTAssertEqual(origins, [kept: staging])
    }

    func test_savedAccountOrigins_jsonIllisible_vide() {
        XCTAssertEqual(NSEPushAddressee.savedAccountOrigins(fromKeychainJSON: "pas du json"), [:])
        XCTAssertEqual(NSEPushAddressee.savedAccountOrigins(fromKeychainJSON: nil), [:])
    }
}
