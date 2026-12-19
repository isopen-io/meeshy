import XCTest
@testable import MeeshySDK

/// **Sept sessions gardées en production, des comptes enregistrés sans limite (#21244).**
///
/// La huitième connexion de production ferme la session gardée la moins
/// récemment utilisée ; le compte reste dans la liste, sa reprise demandera le
/// mot de passe. Le staging n'entre pas dans le compte.
final class KeptSessionLimitTests: XCTestCase {

    private static let production = MeeshyConfig.ServerEnvironment.production.origin
    private static let staging = MeeshyConfig.ServerEnvironment.staging.origin

    private func account(_ id: String, minutesAgo: Double, origin: String = production) -> SavedAccount {
        SavedAccount(id: id, username: id, displayName: nil, avatarURL: nil,
                     lastActiveAt: Date(timeIntervalSince1970: 100_000 - minutesAgo * 60), serverOrigin: origin)
    }

    private func productionAccounts(_ count: Int) -> [SavedAccount] {
        (0..<count).map { account("p\($0)", minutesAgo: Double($0)) }
    }

    func test_evictions_sevenKeptProductionSessions_closeNothing() {
        let accounts = productionAccounts(7)

        let evicted = KeptSessionLimit.evictions(among: accounts, incomingId: "p0", isKept: { _ in true })

        XCTAssertEqual(evicted, [])
    }

    func test_evictions_eighthProductionLogin_closesTheLeastRecentlyUsed() {
        let incoming = account("new", minutesAgo: 0)
        let accounts = [incoming] + productionAccounts(7)

        let evicted = KeptSessionLimit.evictions(among: accounts, incomingId: "new", isKept: { _ in true })

        XCTAssertEqual(evicted, ["p6"])
    }

    func test_evictions_neverCloseTheIncomingAccount_evenIfItLooksOldest() {
        let incoming = account("new", minutesAgo: 999)
        let accounts = productionAccounts(7) + [incoming]

        let evicted = KeptSessionLimit.evictions(among: accounts, incomingId: "new", isKept: { _ in true })

        XCTAssertEqual(evicted, ["p6"])
    }

    func test_evictions_stagingSessionsAreNotCounted() {
        let staging = (0..<5).map { account("s\($0)", minutesAgo: 500 + Double($0), origin: Self.staging) }
        let accounts = productionAccounts(7) + staging

        let evicted = KeptSessionLimit.evictions(among: accounts, incomingId: "p0", isKept: { _ in true })

        XCTAssertEqual(evicted, [], "douze sessions gardées, dont sept en production : rien ne se ferme")
    }

    func test_evictions_stagingLogin_closesNothing_evenAboveTheProductionLimit() {
        let incoming = account("s0", minutesAgo: 0, origin: Self.staging)
        let accounts = [incoming] + productionAccounts(9)

        let evicted = KeptSessionLimit.evictions(among: accounts, incomingId: "s0", isKept: { _ in true })

        XCTAssertEqual(evicted, [], "une connexion au staging ne touche pas aux sessions de production")
    }

    func test_evictions_accountsWithoutSession_doNotCountAndAreNeverClosed() {
        let signedOut = (0..<20).map { account("out\($0)", minutesAgo: 1_000 + Double($0)) }
        let accounts = productionAccounts(7) + signedOut
        let kept = Set(productionAccounts(7).map(\.id))

        let evicted = KeptSessionLimit.evictions(among: accounts, incomingId: "p0", isKept: kept.contains)

        XCTAssertEqual(evicted, [], "comptes enregistrés illimités : seules les sessions gardées comptent")
    }

    func test_evictions_tenKeptProductionSessions_closeTheThreeOldest() {
        let accounts = productionAccounts(10)

        let evicted = KeptSessionLimit.evictions(among: accounts, incomingId: "p0", isKept: { _ in true })

        XCTAssertEqual(Set(evicted), ["p7", "p8", "p9"])
    }
}
