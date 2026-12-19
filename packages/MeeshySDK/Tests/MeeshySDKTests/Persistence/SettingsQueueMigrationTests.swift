import XCTest
@testable import MeeshySDK

/// **Une édition de profil gravée par une version antérieure se traduit, ou
/// reste sur le disque — jamais jetée en silence** (#24933).
///
/// `SettingsActionQueue` est partie au profit de la file unique ; son FICHIER
/// survit sur les appareils qui ont enregistré un profil hors ligne avant ce
/// lot. Ces témoins éprouvent la traduction, qui est PURE — aucun conteneur
/// d'application, aucun disque.
final class SettingsQueueMigrationTests: XCTestCase {

    private func action(
        id: String = UUID().uuidString,
        endpoint: String = "/api/v1/users/me",
        method: String = "PATCH",
        body: String = #"{"displayName":"Camille"}"#,
        createdAt: Date = Date(timeIntervalSince1970: 1_700_000_000)
    ) -> PersistedSettingsAction {
        PersistedSettingsAction(
            id: id,
            endpoint: endpoint,
            httpMethod: method,
            payload: Data(body.utf8),
            createdAt: createdAt
        )
    }

    // MARK: - Ce qui se traduit

    func test_plan_translatesAProfilePatch_keepingItsBodyVerbatim() throws {
        let engraved = action(body: #"{"displayName":"Camille","declaredCity":"Lyon"}"#)

        let plan = SettingsQueueMigration.plan(for: [engraved])

        XCTAssertEqual(plan.translated.count, 1)
        XCTAssertTrue(plan.unmigrated.isEmpty)
        XCTAssertEqual(
            plan.translated[0].payload.fields,
            engraved.payload,
            "le corps part à l'octet près : le traduire champ par champ en perdrait"
        )
        XCTAssertTrue(
            ClientMutationId.isValid(plan.translated[0].payload.clientMutationId),
            "la charge entre dans la file avec un cmid canonique, sans quoi la passerelle ne peut pas la dédoublonner"
        )
    }

    func test_plan_recognizesTheRouteWhateverItsPrefixOrQuery() {
        for endpoint in ["/users/me", "/api/v1/users/me", "/api/v1/users/me/", "/api/v1/users/me?foo=1"] {
            let plan = SettingsQueueMigration.plan(for: [action(endpoint: endpoint)])
            XCTAssertEqual(plan.translated.count, 1, "`\(endpoint)` est la route du profil")
        }
    }

    // MARK: - Ce qui RESTE

    /// Une adresse qu'on ne reconnaît pas n'est ni rejouée ni jetée : on ne peut
    /// pas prouver qu'elle serait sans effet, donc on ne la perd pas.
    func test_plan_keepsAnUnknownAddressOnDisk() {
        let inconnue = action(endpoint: "/api/v1/users/me/avatar")

        let plan = SettingsQueueMigration.plan(for: [inconnue])

        XCTAssertTrue(plan.translated.isEmpty)
        XCTAssertEqual(plan.unmigrated, [inconnue], "`/users/me/avatar` n'accepte pas le corps du profil")
    }

    func test_plan_keepsAVerbItDoesNotRecognize() {
        let plan = SettingsQueueMigration.plan(for: [action(method: "DELETE")])

        XCTAssertTrue(plan.translated.isEmpty)
        XCTAssertEqual(plan.unmigrated.count, 1, "un DELETE vers la route du profil n'est pas une édition")
    }

    /// Un corps vide n'est pas INCONNU : il ne porte rien. Le garder y ferait
    /// vivre à jamais un fichier sans contenu.
    func test_plan_dropsARecognizedRowWithAnEmptyBody() {
        let plan = SettingsQueueMigration.plan(for: [action(body: "{}")])

        XCTAssertTrue(plan.translated.isEmpty)
        XCTAssertTrue(plan.unmigrated.isEmpty)
        XCTAssertTrue(plan.isEmpty)
    }

    // MARK: - Le reliquat

    func test_remaining_keepsUnknownRowsAndTheOnesTheQueueRefused() {
        let acceptée = action(id: "a", createdAt: Date(timeIntervalSince1970: 1))
        let refusée = action(id: "b", createdAt: Date(timeIntervalSince1970: 2))
        let inconnue = action(id: "c", endpoint: "/api/v1/preferences/privacy", createdAt: Date(timeIntervalSince1970: 3))

        let plan = SettingsQueueMigration.plan(for: [acceptée, refusée, inconnue])
        let remaining = SettingsQueueMigration.remaining(after: plan, refusing: ["b"])

        XCTAssertEqual(
            remaining.map(\.id),
            ["b", "c"],
            "ce que la file a pris part ; ce qu'elle a refusé et ce qu'on ne sait pas lire reste, en ordre de gravure"
        )
    }

    func test_remaining_isEmptyWhenEverythingWasTaken() {
        let plan = SettingsQueueMigration.plan(for: [action(id: "a"), action(id: "b")])

        XCTAssertTrue(
            SettingsQueueMigration.remaining(after: plan, refusing: []).isEmpty,
            "plus rien à garder ⇒ le fichier part"
        )
    }

    // MARK: - Lecture de la forme gravée

    /// La forme sur le disque est celle qu'écrivait `SettingsActionQueue` : la
    /// relire est la condition de tout le reste, et c'est un contrat de
    /// COMPATIBILITÉ, pas un détail de sérialisation.
    func test_persistedSettingsAction_decodesTheShapeTheOldQueueWrote() throws {
        // La forme EXACTE qu'écrivait `SettingsActionQueue` :
        // `MeeshyCoders.encoder(.persistence)` horodate en ISO 8601 et
        // `Data` part en base64.
        let gravé = Data("""
        [{
          "id": "4C2E0A8E-0000-0000-0000-000000000001",
          "endpoint": "/api/v1/users/me",
          "httpMethod": "PATCH",
          "payload": "\(Data(#"{"bio":"Salut"}"#.utf8).base64EncodedString())",
          "createdAt": "2026-08-01T10:00:00Z"
        }]
        """.utf8)

        let decoded = try MeeshyCoders.decoder(.persistence).decode([PersistedSettingsAction].self, from: gravé)

        XCTAssertEqual(decoded.count, 1)
        XCTAssertEqual(decoded[0].endpoint, "/api/v1/users/me")
        XCTAssertEqual(decoded[0].payload, Data(#"{"bio":"Salut"}"#.utf8))
        XCTAssertEqual(decoded[0].createdAt.timeIntervalSince1970, 1_785_578_400, accuracy: 1)
    }
}
