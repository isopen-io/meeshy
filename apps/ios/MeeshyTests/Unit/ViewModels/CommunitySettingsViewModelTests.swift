import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

@MainActor
final class CommunitySettingsViewModelTests: XCTestCase {

    private func makeSUT(service: MockCommunityService = MockCommunityService(), isPrivate: Bool = true) -> CommunitySettingsViewModel {
        let community = MeeshyCommunity(id: "c-settings-test", identifier: "mshy_x", name: "Alpha", isPrivate: isPrivate, createdBy: "u-creator")
        return CommunitySettingsViewModel(community: community, service: service, currentUserId: { "u-creator" })
    }

    func test_init_createurDeLaCommunaute_estCreateur() {
        XCTAssertTrue(makeSUT().isCreator)
    }

    func test_hasChanges_faux_puisVraiApresRenommage() {
        let sut = makeSUT()
        XCTAssertFalse(sut.hasChanges)

        sut.name = "Beta"

        XCTAssertTrue(sut.hasChanges)
    }

    func test_save_appelleUpdate_avecLeSeulChampModifie() async {
        let service = MockCommunityService()
        let sut = makeSUT(service: service)
        sut.name = "Beta"

        let updated = await sut.save()

        XCTAssertNotNil(updated)
        XCTAssertEqual(service.updateCallCount, 1)
        XCTAssertEqual(service.lastUpdateName, "Beta")
        UserDefaults.standard.removeObject(forKey: "community.color.c-settings-test")
        UserDefaults.standard.removeObject(forKey: "community.emoji.c-settings-test")
    }

    func test_save_echec_afficheLErreur() async {
        let service = MockCommunityService()
        service.updateResult = .failure(MeeshyError.server(statusCode: 403, message: "non"))
        let sut = makeSUT(service: service)

        let updated = await sut.save()

        XCTAssertNil(updated)
        XCTAssertTrue(sut.showError)
        XCTAssertFalse(sut.isSaving)
    }

    // MARK: - Passer en privée au-delà du plafond se dit avec le plafond servi (#22208)

    func test_save_refusTropDEntrants_ditLePlafondServi() async {
        let service = MockCommunityService()
        service.updateResult = .failure(MeeshyError.rejected(APIRejection(
            statusCode: 409, code: CommunityAdditionBudget.tooManyCode, message: "Un même geste…", limit: 30
        )))
        let sut = makeSUT(service: service, isPrivate: false)
        sut.isPrivate = true

        let updated = await sut.save()

        XCTAssertNil(updated)
        XCTAssertTrue(sut.showError)
        XCTAssertEqual(sut.errorMessage, CommunityAdditionBudget.Refusal.tooMany(limit: 30).text)
        XCTAssertTrue(sut.errorMessage?.contains("30") == true)
    }

    func test_save_budgetEpuise_ditReessayerPlusTard() async {
        let service = MockCommunityService()
        service.updateResult = .failure(MeeshyError.rejected(APIRejection(
            statusCode: 429, code: CommunityAdditionBudget.refusalCode, message: "Trop"
        )))
        let sut = makeSUT(service: service, isPrivate: false)
        sut.isPrivate = true

        _ = await sut.save()

        XCTAssertEqual(sut.errorMessage, CommunityAdditionBudget.Refusal.throttled.text)
    }

    // MARK: - Rendre la communauté privée se confirme (#16787)

    func test_needsPrivacyConfirmation_publiqueRenduePrivee_vrai() {
        let sut = makeSUT(isPrivate: false)
        XCTAssertFalse(sut.needsPrivacyConfirmation)

        sut.isPrivate = true

        XCTAssertTrue(sut.needsPrivacyConfirmation)
    }

    func test_needsPrivacyConfirmation_priveeRouverteOuAutreChangement_faux() {
        let privee = makeSUT(isPrivate: true)
        privee.isPrivate = false
        XCTAssertFalse(privee.needsPrivacyConfirmation)

        let publique = makeSUT(isPrivate: false)
        publique.name = "Beta"
        XCTAssertFalse(publique.needsPrivacyConfirmation)
    }

    func test_showPrivacyConfirm_fermeParDefaut() {
        XCTAssertFalse(makeSUT(isPrivate: false).showPrivacyConfirm)
    }

    // MARK: - Quitter une communauté publique garde ses conversations (#18139)

    func test_leavingKeepsConversations_publique_vrai() {
        XCTAssertTrue(makeSUT(isPrivate: false).leavingKeepsConversations)
    }

    func test_leavingKeepsConversations_privee_faux() {
        XCTAssertFalse(makeSUT(isPrivate: true).leavingKeepsConversations)
    }

    // MARK: - Quitter ou supprimer depuis les réglages (#19311)

    private static let postsKey = CommunityPostsViewModel.cacheKey(communityId: "c-settings-test")

    private static func seededPostsCache() -> InMemoryFeedPostsCache {
        let post: APIPost = JSONStub.decode(#"{"id":"p1","type":"POST","content":"Bonjour","createdAt":"2026-11-01T00:00:00.000Z","author":{"id":"a1","username":"alice"}}"#)
        return InMemoryFeedPostsCache(seed: [postsKey: [post.toFeedPost(preferredLanguages: ["fr"])]], freshness: .fresh)
    }

    private final class RemovedIds {
        var ids: [String] = []
    }

    private func departureSUT(
        service: MockCommunityService = MockCommunityService()
    ) -> (CommunitySettingsViewModel, InMemoryFeedPostsCache, RemovedIds) {
        let cache = Self.seededPostsCache()
        let removed = RemovedIds()
        let community = MeeshyCommunity(id: "c-settings-test", identifier: "mshy_x", name: "Alpha", isPrivate: true, createdBy: "u-creator")
        let sut = CommunitySettingsViewModel(
            community: community, service: service, currentUserId: { "u-creator" },
            postsCache: { cache },
            myCommunities: MyCommunitiesWrites(add: { _ in }, remove: { removed.ids.append($0) })
        )
        return (sut, cache, removed)
    }

    func test_leaveCommunity_succes_oublieLesPublicationsEtSortDeMesCommunautes() async {
        let (sut, cache, removed) = departureSUT()

        let left = await sut.leaveCommunity()

        XCTAssertTrue(left)
        let stored = await cache.stored(for: Self.postsKey)
        XCTAssertNil(stored, "une communauté quittée ne laisse pas ses publications sur l'appareil")
        XCTAssertEqual(removed.ids, ["c-settings-test"])
        XCTAssertFalse(sut.showError)
    }

    func test_leaveCommunity_echec_gardeToutEtDitLErreur() async {
        let service = MockCommunityService()
        service.voidResult = .failure(MeeshyError.server(statusCode: 500, message: "panne"))
        let (sut, cache, removed) = departureSUT(service: service)

        let left = await sut.leaveCommunity()

        XCTAssertFalse(left, "l'écran ne se ferme pas sur un échec")
        let stored = await cache.stored(for: Self.postsKey)
        XCTAssertEqual(stored?.map(\.id), ["p1"])
        XCTAssertTrue(removed.ids.isEmpty)
        XCTAssertTrue(sut.showError)
    }

    func test_deleteCommunity_succes_oublieLesPublicationsEtSortDeMesCommunautes() async {
        let (sut, cache, removed) = departureSUT()

        let deleted = await sut.deleteCommunity()

        XCTAssertTrue(deleted)
        let stored = await cache.stored(for: Self.postsKey)
        XCTAssertNil(stored)
        XCTAssertEqual(removed.ids, ["c-settings-test"])
    }

    func test_deleteCommunity_echec_gardeToutEtDitLErreur() async {
        let service = MockCommunityService()
        service.voidResult = .failure(MeeshyError.server(statusCode: 403, message: "non"))
        let (sut, cache, removed) = departureSUT(service: service)

        let deleted = await sut.deleteCommunity()

        XCTAssertFalse(deleted)
        let stored = await cache.stored(for: Self.postsKey)
        XCTAssertEqual(stored?.map(\.id), ["p1"])
        XCTAssertTrue(removed.ids.isEmpty)
        XCTAssertTrue(sut.showError)
    }
}
