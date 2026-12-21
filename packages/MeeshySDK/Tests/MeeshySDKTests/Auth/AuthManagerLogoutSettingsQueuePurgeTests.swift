import XCTest
@testable import MeeshySDK

/// P0 (revue local-first 2026-08-01, fiche outbox-02) — la fin de session doit
/// effacer les éditions de réglages encore GRAVÉES sur le disque.
///
/// La file qui les écrivait (`SettingsActionQueue`) est partie avec #24933 : une
/// édition de profil hors ligne entre désormais dans l'`OfflineQueue`, que le
/// crochet de fin de session purge déjà (`OutboxLogoutHookCoverageTests`). Mais
/// son FICHIER survit sur les appareils qui ont enregistré un profil avant ce
/// lot, et il ne porte ni `userId` ni jeton : traduit au démarrage suivant, un
/// `PATCH /users/me` composé par le compte A s'appliquerait au profil du compte
/// B — écriture inter-comptes destructive et invisible.
///
/// **La garde devait donc SUIVRE la file, pas disparaître avec elle**, et c'est
/// ce que ce témoin tient.
@MainActor
final class AuthManagerLogoutSettingsQueuePurgeTests: XCTestCase {

    private var fileURL: URL { SettingsQueueMigration.fileURL }

    override func setUp() async throws {
        try await super.setUp()
        SettingsQueueMigration.discardEngravedActions()
    }

    override func tearDown() async throws {
        SettingsQueueMigration.discardEngravedActions()
        try await super.tearDown()
    }

    private func engraveOneProfileEdit() throws {
        _ = MeeshyCacheDirectory.ensured()
        let action = PersistedSettingsAction(
            id: UUID().uuidString,
            endpoint: "/api/v1/users/me",
            httpMethod: "PATCH",
            payload: Data(#"{"displayName":"Compte A"}"#.utf8),
            createdAt: Date()
        )
        let data = try MeeshyCoders.encoder(.persistence).encode([action])
        try data.write(to: fileURL, options: [.atomic])
    }

    func test_logout_discardsEngravedSettingsActions() async throws {
        try engraveOneProfileEdit()
        XCTAssertEqual(
            SettingsQueueMigration.engravedActions().count, 1,
            "precondition: one engraved profile edit"
        )

        await AuthManager.shared.logout()

        XCTAssertTrue(
            SettingsQueueMigration.engravedActions().isEmpty,
            "la sortie de session doit effacer les éditions gravées — traduites au démarrage suivant, "
            + "elles partiraient sous le jeton du compte d'après"
        )
        XCTAssertFalse(
            FileManager.default.fileExists(atPath: fileURL.path),
            "le fichier lui-même part : un reliquat vide serait relu à chaque démarrage"
        )
    }
}
