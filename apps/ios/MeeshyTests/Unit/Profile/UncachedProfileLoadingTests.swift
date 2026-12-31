import XCTest
import MeeshySDK
@testable import Meeshy

@MainActor
final class UncachedProfileLoadingTests: XCTestCase {

    func test_cachedProfile_rendEmpty() async {
        let sut = UncachedProfileLoading()

        let result = await sut.cachedProfile(for: "u-bob")

        guard case .empty = result else { return XCTFail("attendu .empty, reçu \(result)") }
    }

    func test_cachedStats_rendEmpty() async {
        let sut = UncachedProfileLoading()

        let result = await sut.cachedStats(for: "u-bob")

        guard case .empty = result else { return XCTFail("attendu .empty, reçu \(result)") }
    }
}

/// Lire un profil en cache n'est pas le revalider (#18937). La lecture remettait l'horloge à zéro
/// (`touch`), si bien qu'un profil revisité toutes les quatre minutes restait `.fresh` pour toujours :
/// une nouvelle bio, un renommage manqué pendant une coupure n'étaient jamais relus, et chaque lecteur
/// qui s'arrête au `.fresh` (l'appel, l'export d'une story) servait un profil figé.
@MainActor
final class LiveProfileLoadingTests: XCTestCase {

    private func makeUser(id: String) -> MeeshyUser {
        MeeshyUser(id: id, username: "carla", displayName: "Carla")
    }

    private func seedProfile(id: String, age: TimeInterval) async throws {
        let store = await CacheCoordinator.shared.profiles
        try await store.save([makeUser(id: id)], for: id)
        await store.debugRewindFetchTimestamp(by: age, for: id)
    }

    private func forget(_ id: String) async {
        let store = await CacheCoordinator.shared.profiles
        await store.invalidate(for: id)
    }

    func test_cachedProfile_readingAFreshProfile_keepsItsAge() async throws {
        let id = "u-carla-\(UUID().uuidString)"
        try await seedProfile(id: id, age: 240)

        let read = await LiveProfileLoading().cachedProfile(for: id)

        let store = await CacheCoordinator.shared.profiles
        let after = await store.load(for: id)
        await forget(id)
        guard case .fresh = read else { return XCTFail("un profil relu il y a quatre minutes est frais, reçu \(read)") }
        guard case .fresh(_, let age) = after else { return XCTFail("attendu .fresh, reçu \(after)") }
        XCTAssertGreaterThanOrEqual(age, 240, "une lecture ne remet pas l'horloge de fraîcheur à zéro")
    }

    func test_cachedProfile_beyondTheFreshWindow_staysStaleAcrossReads() async throws {
        let id = "u-carla-\(UUID().uuidString)"
        try await seedProfile(id: id, age: 360)

        let first = await LiveProfileLoading().cachedProfile(for: id)
        let second = await LiveProfileLoading().cachedProfile(for: id)

        await forget(id)
        guard case .stale(let users, _) = first else { return XCTFail("au-delà de cinq minutes, attendu .stale, reçu \(first)") }
        XCTAssertEqual(users.map(\.id), [id], "le profil se peint depuis le cache, sans squelette")
        guard case .stale = second else {
            return XCTFail("la première lecture ne doit pas rendre le profil frais à la seconde, reçu \(second)")
        }
    }

    /// #24850 — nos conversations en commun survivent à la fermeture de la fiche : la prochaine ouverture les peint
    /// depuis le magasin chiffré, avant le réseau.
    func test_storeSharedConversations_isReadBackByTheNextOpening() async {
        let userId = "u-carla-\(UUID().uuidString)"
        let conversations = [MeeshyConversation(id: "c-1", identifier: "c-1", type: .direct),
                             MeeshyConversation(id: "c-2", identifier: "c-2", type: .group)]

        await LiveProfileLoading().storeSharedConversations(conversations, with: userId)
        let read = await LiveProfileLoading().cachedSharedConversations(with: userId)

        await CacheCoordinator.shared.profileSharedConversations.invalidate(for: userId)
        guard case .fresh(let cached, _) = read else { return XCTFail("attendu .fresh, reçu \(read)") }
        XCTAssertEqual(cached.map(\.id), ["c-1", "c-2"])
    }

    /// La fiche d'une personne ne nomme pas le groupe rangé dans le Kernel, même gardé à l'ouverture d'avant (#26777).
    func test_cachedSharedConversations_neverNameAKernelChat() async {
        let userId = "u-carla-\(UUID().uuidString)"
        let conversations = ["c-1", "c-2"].map { MeeshyConversation(id: $0, identifier: $0, type: .group) }

        await LiveProfileLoading().storeSharedConversations(conversations, with: userId)
        let read = await LiveProfileLoading(keptInKernel: { ["c-1"] }).cachedSharedConversations(with: userId)

        await CacheCoordinator.shared.profileSharedConversations.invalidate(for: userId)
        guard case .fresh(let cached, _) = read else { return XCTFail("attendu .fresh, reçu \(read)") }
        XCTAssertEqual(cached.map(\.id), ["c-2"])
    }

    func test_cachedSharedConversations_neverStored_isEmpty() async {
        let read = await LiveProfileLoading().cachedSharedConversations(with: "u-inconnu-\(UUID().uuidString)")

        guard case .empty = read else { return XCTFail("attendu .empty, reçu \(read)") }
    }
}

/// « Faire connaissance » (#19456) : le verdict « écrire part en demande » se lit du lien servi. L'envoi vit dans
/// `ProfileQuickComposerModel` (#21921, #21940).
@MainActor
final class LiveProfileAcquaintanceTests: XCTestCase {

    private func makeSUT(link: Result<RelationLink, Error>) -> LiveProfileAcquaintance {
        let relations = MockRelationsService()
        relations.linkResult = link
        return LiveProfileAcquaintance(relations: relations)
    }

    func test_writesARequest_publicLink_isARequest() async {
        let sut = makeSUT(link: .success(RelationLink(userId: "u-rui", effectiveLevel: .public, grantedByMe: .public)))

        let verdict = await sut.writesARequest(to: "U-RUI")

        XCTAssertEqual(verdict, true)
    }

    func test_writesARequest_fromAcquaintance_isNotARequest() async {
        let sut = makeSUT(link: .success(RelationLink(userId: "u-rui", effectiveLevel: .acquaintance,
                                                            grantedByMe: .acquaintance)))

        let verdict = await sut.writesARequest(to: "u-rui")

        XCTAssertEqual(verdict, false)
    }

    /// #16623 — entre deux comptes de l'équipe, le niveau servi aux outils de cercle juge aussi l'écriture.
    func test_writesARequest_aServedBloodToolLevelWithoutALink_isNotARequest() async {
        let sut = makeSUT(link: .success(RelationLink(userId: "u-rui", effectiveLevel: .public, grantedByMe: .public,
                                                            accessLevel: .blood)))

        let verdict = await sut.writesARequest(to: "u-rui")

        XCTAssertEqual(verdict, false)
    }

    func test_writesARequest_unreadOrSomeoneElse_isUnknown() async {
        let failing = makeSUT(link: .failure(NSError(domain: "test", code: 500)))
        let other = makeSUT(link: .success(RelationLink(userId: "u-leo", effectiveLevel: .public, grantedByMe: .public)))

        let unread = await failing.writesARequest(to: "u-rui")
        let mismatched = await other.writesARequest(to: "u-rui")

        XCTAssertNil(unread, "sans lien lu, la fiche ne pose rien")
        XCTAssertNil(mismatched, "le lien d'un autre ne juge pas cette fiche")
    }
}
