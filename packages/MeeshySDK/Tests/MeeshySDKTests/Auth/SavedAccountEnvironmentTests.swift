import XCTest
@testable import MeeshySDK

/// **Un compte retient son environnement (#21244).**
///
/// Changer de compte reprend la session SANS mot de passe : le jeton du compte
/// doit donc partir vers le serveur qui l'a émis, et ce serveur n'est plus une
/// préférence globale de l'appareil mais une propriété du compte.
final class SavedAccountEnvironmentTests: XCTestCase {

    private static let staging = MeeshyConfig.ServerEnvironment.staging.origin
    private static let production = MeeshyConfig.ServerEnvironment.production.origin

    private func account(id: String = "a1", origin: String) -> SavedAccount {
        SavedAccount(id: id, username: "u_\(id)", displayName: nil, avatarURL: nil,
                     lastActiveAt: Date(timeIntervalSince1970: 1_000), serverOrigin: origin)
    }

    // MARK: - Le format

    func test_decode_entryWrittenBeforeTheOrigin_takesTheOriginPersistedAtMigration() throws {
        let legacy = #"{"id":"a1","username":"alice","lastActiveAt":0,"keepsSession":true}"#
        let decoder = JSONDecoder()
        decoder.userInfo[SavedAccount.fallbackServerOriginKey] = Self.staging

        let decoded = try decoder.decode(SavedAccount.self, from: Data(legacy.utf8))

        XCTAssertEqual(decoded.serverOrigin, Self.staging,
                       "un compte d'avant #21244 appartient à l'environnement où l'appareil était alors")
    }

    func test_decode_entryWithAnOrigin_keepsItsOwn() throws {
        let original = account(origin: Self.staging)
        let decoder = JSONDecoder()
        decoder.userInfo[SavedAccount.fallbackServerOriginKey] = Self.production

        let decoded = try decoder.decode(SavedAccount.self, from: JSONEncoder().encode(original))

        XCTAssertEqual(decoded.serverOrigin, Self.staging)
    }

    /// #20764 — un jeton rafraîchi en arrière-plan, liste jamais lue, écrivait une liste d'un seul compte.
    func test_known_anUnreadList_isReadFromTheKeychain_beforeAnythingIsAddedToIt() {
        let format = SavedAccountsFormat(keychain: CountingKeychainStore([:]), key: AuthStorageKeys.savedAccounts)
        format.save([account(id: "alice", origin: Self.production), account(id: "bob", origin: Self.production)])

        XCTAssertEqual(Set(format.known([]).map(\.id)), ["alice", "bob"])
        XCTAssertEqual(format.known([account(id: "carol", origin: Self.production)]).map(\.id), ["carol"])
    }

    /// #20764 — les comptes gardés, lus sans session : une liste muette ou abîmée ne vaut pas « aucun compte ».
    @MainActor
    func test_accountIds_unionsTheListTheActiveAndTheHistoricAccount_andNeverGuesses() {
        func ids(_ stored: [String: KeychainRead]) -> Set<String>? { StoredSessions.accountIds { stored[$0] ?? .absent } }
        let list = AuthStorageKeys.savedAccounts

        XCTAssertEqual(ids([:]), [])
        XCTAssertEqual(ids([list: .value(#"[{"id":"alice"},{"id":"bob"}]"#), PersistedActiveUser.key: .value("carol")]), ["alice", "bob", "carol"])
        XCTAssertEqual(ids([AuthStorageKeys.legacyUser: .value(#"{"id":"dave"}"#)]), ["dave"])
        XCTAssertNil(ids([list: .unavailable, PersistedActiveUser.key: .value("carol")]))
        XCTAssertNil(ids([list: .value("abîmée")]))
        XCTAssertNil(ids([PersistedActiveUser.key: .unavailable]))
        XCTAssertNil(ids([AuthStorageKeys.legacyUser: .unavailable]))
        XCTAssertEqual(ids([list: .value(#"[{"id":"alice"}]"#), AuthStorageKeys.legacyUser: .value("abîmé")]), ["alice"])
    }

    /// Mise à jour depuis une version d'avant le trousseau : la migration n'a pas encore déplacé ces comptes.
    @MainActor
    func test_accountIds_readsWhatTheMigrationHasNotMovedYet_andTheKeychainWins() {
        let former = [AuthStorageKeys.savedAccounts: #"[{"id":"alice"}]"#, PersistedActiveUser.key: "bob"]

        XCTAssertEqual(StoredSessions.accountIds(reading: { _ in .absent }, former: { former[$0] }), ["alice", "bob"])
        XCTAssertEqual(
            StoredSessions.accountIds(reading: { $0 == PersistedActiveUser.key ? .value("carol") : .absent }, former: { former[$0] }),
            ["alice", "carol"]
        )
    }

    // MARK: - Ce que la rangée dit

    /// M1 — retirer un compte de staging pendant que l'appareil est en
    /// production oublie SA base, pas celle d'un homonyme de production.
    func test_cacheKey_isTheKeyOfTheAccountsOwnEnvironment() {
        XCTAssertEqual(account(id: "sam", origin: Self.staging).cacheKey,
                       MessageStoreAccountKey(userId: "sam", serverOrigin: Self.staging))
        XCTAssertNotEqual(account(id: "sam", origin: Self.staging).cacheKey,
                          MessageStoreAccountKey(userId: "sam", serverOrigin: Self.production))
    }

    func test_productionAccount_saysNoEnvironment() {
        let prod = account(origin: Self.production)

        XCTAssertTrue(prod.isProduction)
        XCTAssertNil(prod.environmentLabel, "la production est le cas nominal : aucune puce")
    }

    func test_stagingAccount_saysStaging() {
        let staging = account(origin: Self.staging)

        XCTAssertFalse(staging.isProduction)
        XCTAssertEqual(staging.environmentLabel, "Staging")
    }

    func test_customAccount_saysItsHost() {
        let custom = account(origin: "https://gate.example.org")

        XCTAssertEqual(custom.environmentLabel, "gate.example.org")
    }

    // MARK: - De l'origine à l'environnement

    func test_environmentForOrigin_knownOrigins_resolveToTheirEnvironment() {
        for env in MeeshyConfig.ServerEnvironment.allCases where env != .custom {
            XCTAssertEqual(MeeshyConfig.ServerEnvironment.resolving(origin: env.origin).environment, env)
            XCTAssertNil(MeeshyConfig.ServerEnvironment.resolving(origin: env.origin).customHost)
        }
    }

    func test_environmentForOrigin_unknownOrigin_isCustomWithItsOrigin() {
        let resolved = MeeshyConfig.ServerEnvironment.resolving(origin: "https://gate.example.org")

        XCTAssertEqual(resolved.environment, .custom)
        XCTAssertEqual(resolved.customHost, "https://gate.example.org")
    }

    func test_applyServerOrigin_roundTripsThroughThePersistedOrigin() {
        let config = MeeshyConfig.shared
        let before = config.persistedServerOrigin
        let host = config.customHost
        defer {
            config.applyServerOrigin(before)
            config.customHost = host
        }

        config.applyServerOrigin(Self.staging)
        XCTAssertEqual(config.persistedServerOrigin, Self.staging)
        XCTAssertEqual(config.serverOrigin, Self.staging, "les requêtes partent vers l'environnement du compte")

        config.applyServerOrigin("https://gate.example.org")
        XCTAssertEqual(config.persistedServerOrigin, "https://gate.example.org")
        XCTAssertEqual(config.serverOrigin, "https://gate.example.org")

        config.applyServerOrigin(Self.production)
        XCTAssertEqual(config.persistedServerOrigin, Self.production)
        XCTAssertEqual(config.selectedEnvironment, .production)
    }
}

/// La migration du format : une liste d'avant #21244 se réécrit une fois.
final class SavedAccountsFormatTests: XCTestCase {

    func test_lacksServerOrigin_legacyEntry_isDetected() {
        let legacy = #"[{"id":"a","username":"a","lastActiveAt":0},{"id":"b","username":"b","lastActiveAt":0,"serverOrigin":"https://gate.meeshy.me"}]"#

        XCTAssertTrue(SavedAccountsFormat.lacksServerOrigin(Data(legacy.utf8)))
    }

    func test_lacksServerOrigin_currentFormat_isNotRewritten() throws {
        let current = [SavedAccount(id: "a", username: "a", displayName: nil, avatarURL: nil, lastActiveAt: Date(),
                                    serverOrigin: MeeshyConfig.ServerEnvironment.staging.origin)]

        XCTAssertFalse(SavedAccountsFormat.lacksServerOrigin(try JSONEncoder().encode(current)))
    }

    // MARK: - L'origine prêtée à un compte d'avant #21244

    func test_migrationOrigin_deviceOnProduction_isProduction() {
        let production = MeeshyConfig.ServerEnvironment.production.origin

        XCTAssertEqual(SavedAccountsFormat.migrationOrigin(current: production), production)
    }

    func test_migrationOrigin_deviceOnStaging_isStaging() {
        let staging = MeeshyConfig.ServerEnvironment.staging.origin

        XCTAssertEqual(SavedAccountsFormat.migrationOrigin(current: staging), staging)
    }

    func test_migrationOrigin_deviceOnCustomHost_isProductionSoNoTokenLeavesForThatHost() {
        XCTAssertEqual(SavedAccountsFormat.migrationOrigin(current: "https://gate.example.com"),
                       MeeshyConfig.ServerEnvironment.production.origin,
                       "l'émetteur d'un jeton ancien est inconnu : il ne part jamais vers un hôte tiers")
    }

    func test_migrationOrigin_deviceOnLocalhost_isProduction() {
        XCTAssertEqual(SavedAccountsFormat.migrationOrigin(current: MeeshyConfig.ServerEnvironment.localhost.origin),
                       MeeshyConfig.ServerEnvironment.production.origin)
    }
}
