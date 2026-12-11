import XCTest
@testable import MeeshySDK

/// #23242 — la version d'identité d'une personne : le cache la garde, une version différente remplace l'entrée
/// entière (un contour retiré se propage), et ce qui manque ou a changé se demande par lot à la passerelle.
final class KnownPeopleIdentityVersionTests: XCTestCase {

    private func makeSUT() -> KnownPeopleCache {
        let cache = KnownPeopleCache(fileURL: nil, capacity: 100)
        cache.waitUntilRestored()
        return cache
    }

    private func ring(_ item: String) -> ServedProfileDecorItem {
        ServedProfileDecorItem(pack: "meeshy-rings", item: item, origin: .builtin)
    }

    // MARK: - Fusion par version

    func test_remember_newVersionWithoutRing_dropsTheKnownRing() {
        let sut = makeSUT()
        sut.remember([KnownPerson(id: "u1", name: "Ada", username: "ada", avatarURL: "a.jpg", ring: ring("aurora"), identityVersion: "aaaa0001")])
        sut.remember([KnownPerson(id: "u1", name: "Ada", username: "ada", avatarURL: "a.jpg", ring: nil, identityVersion: "bbbb0002")])
        XCTAssertNil(sut.ring(for: "u1"))
        XCTAssertEqual(sut.person(for: "u1")?.identityVersion, "bbbb0002")
    }

    func test_remember_sameVersionPartialObservation_keepsWhatWasKnown() {
        let sut = makeSUT()
        sut.remember([KnownPerson(id: "u1", name: "Ada", username: "ada", avatarURL: "a.jpg", ring: ring("aurora"), identityVersion: "aaaa0001")])
        sut.remember([KnownPerson(id: "u1", name: nil, username: "ada", avatarURL: nil, ring: nil, identityVersion: "aaaa0001")])
        XCTAssertEqual(sut.person(for: "u1")?.name, "Ada")
        XCTAssertEqual(sut.ring(for: "u1"), ring("aurora"))
    }

    func test_remember_observationWithoutVersion_keepsTheKnownVersionAndRing() {
        let sut = makeSUT()
        sut.remember([KnownPerson(id: "u1", name: "Ada", username: "ada", avatarURL: nil, ring: ring("aurora"), identityVersion: "aaaa0001")])
        sut.remember([KnownPerson(id: "u1", name: "Ada L.", username: "ada", avatarURL: nil, ring: nil)])
        XCTAssertEqual(sut.person(for: "u1")?.identityVersion, "aaaa0001")
        XCTAssertEqual(sut.ring(for: "u1"), ring("aurora"))
        XCTAssertEqual(sut.person(for: "u1")?.name, "Ada L.")
    }

    func test_knownPerson_decodesAnEntryWrittenBeforeVersions() throws {
        let legacy = #"[{"id":"u1","name":"Ada","username":"ada","avatarURL":null,"ring":null}]"#
        let people = try JSONDecoder().decode([KnownPerson].self, from: Data(legacy.utf8))
        XCTAssertEqual(people.first?.id, "u1")
        XCTAssertNil(people.first?.identityVersion)
    }

    // MARK: - Ce qui reste à demander

    func test_idsNeedingIdentity_returnsUnknownAndStaleAndUnversioned_onlyOnce() {
        let sut = makeSUT()
        sut.remember([
            KnownPerson(id: "fresh", name: "A", username: "a", avatarURL: nil, ring: nil, identityVersion: "00000001"),
            KnownPerson(id: "stale", name: "B", username: "b", avatarURL: nil, ring: nil, identityVersion: "00000001"),
            KnownPerson(id: "unversioned", name: "C", username: "c", avatarURL: nil, ring: nil),
        ])
        let refs = [
            IdentityRef(id: "fresh", identityVersion: "00000001"),
            IdentityRef(id: "stale", identityVersion: "00000002"),
            IdentityRef(id: "unversioned", identityVersion: "00000003"),
            IdentityRef(id: "unknown", identityVersion: "00000004"),
            IdentityRef(id: "unknown", identityVersion: "00000004"),
        ]
        XCTAssertEqual(sut.idsNeedingIdentity(refs), ["stale", "unversioned", "unknown"])
    }

    // MARK: - Résolution par lot

    private func identities(_ people: [PersonIdentity]) -> APIResponse<PersonIdentitiesPayload> {
        APIResponse(success: true, data: PersonIdentitiesPayload(people: people), error: nil)
    }

    func test_resolve_fetchesOnlyWhatIsMissing_andRemembersIt() async {
        let cache = makeSUT()
        cache.remember([KnownPerson(id: "fresh", name: "A", username: "a", avatarURL: nil, ring: nil, identityVersion: "00000001")])
        let api = MockAPIClient()
        api.stub("/users/identities", result: identities([
            PersonIdentity(id: "unknown", username: "bob", displayName: "Bob", avatar: "b.jpg",
                           profileDecor: PersonIdentityDecor(avatarRing: ring("ember")), identityVersion: "0000000b"),
        ]))
        let sut = IdentityRefResolver(service: PersonIdentitiesService(api: api), cache: cache)

        await sut.resolve([IdentityRef(id: "fresh", identityVersion: "00000001"), IdentityRef(id: "unknown", identityVersion: "0000000b")])

        XCTAssertEqual(api.requestCount, 1)
        XCTAssertEqual(api.lastRequest?.queryItems?.first(where: { $0.name == "ids" })?.value, "unknown")
        XCTAssertEqual(cache.person(for: "unknown")?.name, "Bob")
        XCTAssertEqual(cache.ring(for: "unknown"), ring("ember"))
        XCTAssertEqual(cache.person(for: "unknown")?.identityVersion, "0000000b")
    }

    func test_resolve_nothingMissing_doesNotCallTheNetwork() async {
        let cache = makeSUT()
        cache.remember([KnownPerson(id: "fresh", name: "A", username: "a", avatarURL: nil, ring: nil, identityVersion: "00000001")])
        let api = MockAPIClient()
        let sut = IdentityRefResolver(service: PersonIdentitiesService(api: api), cache: cache)

        await sut.resolve([IdentityRef(id: "fresh", identityVersion: "00000001")])

        XCTAssertEqual(api.requestCount, 0)
    }

    func test_resolve_splitsLargeBatchesAtTheGatewayLimit() async {
        let cache = makeSUT()
        let api = MockAPIClient()
        api.stub("/users/identities", result: identities([]))
        let sut = IdentityRefResolver(service: PersonIdentitiesService(api: api), cache: cache)
        let refs = (0..<(PersonIdentitiesService.maxIdsPerRequest + 1)).map { IdentityRef(id: "u\($0)", identityVersion: "00000001") }

        await sut.resolve(refs)

        XCTAssertEqual(api.requestCount, 2)
    }

    func test_resolve_concurrentCallsForTheSamePerson_askOnce() async {
        let cache = makeSUT()
        let api = MockAPIClient()
        api.stub("/users/identities", result: identities([]))
        api.beforeResponse = { _, _ in try? await Task.sleep(for: .milliseconds(50)) }
        let sut = IdentityRefResolver(service: PersonIdentitiesService(api: api), cache: cache)
        let ref = IdentityRef(id: "u1", identityVersion: "00000001")

        async let first: Void = sut.resolve([ref])
        async let second: Void = sut.resolve([ref])
        _ = await (first, second)

        XCTAssertEqual(api.requestCount, 1)
    }

    func test_resolve_networkFailure_leavesTheCacheUntouched() async {
        let cache = makeSUT()
        let api = MockAPIClient()
        api.errorToThrow = URLError(.notConnectedToInternet)
        let sut = IdentityRefResolver(service: PersonIdentitiesService(api: api), cache: cache)

        await sut.resolve([IdentityRef(id: "u1", identityVersion: "00000001")])

        XCTAssertNil(cache.person(for: "u1"))
    }
}
