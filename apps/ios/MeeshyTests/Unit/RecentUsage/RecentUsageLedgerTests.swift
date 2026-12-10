import XCTest
import Combine
@testable import Meeshy

/// Le registre persistant des récents (#23181) : par compte, sur disque, effacé à la déconnexion.
@MainActor
final class RecentUsageLedgerTests: XCTestCase {

    private func makeDirectory() -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("RecentUsageLedgerTests-\(UUID().uuidString)", isDirectory: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private func makeSUT(directory: URL, account: String?) -> (RecentUsageLedger, CurrentValueSubject<String?, Never>) {
        let accounts = CurrentValueSubject<String?, Never>(account)
        let sut = RecentUsageLedger(directory: directory, accountChanges: accounts.eraseToAnyPublisher())
        return (sut, accounts)
    }

    /// L'abonnement au compte passe par le fil principal (`receive(on:)`) : un compte
    /// publié n'est adopté qu'au tour suivant de la file principale.
    private func deliverAccount() {
        let delivered = expectation(description: "compte livré sur le fil principal")
        DispatchQueue.main.async { delivered.fulfill() }
        wait(for: [delivered], timeout: 2)
    }

    func test_account_publishedOffTheMainThread_isAdoptedWithoutTrapping() {
        let accounts = PassthroughSubject<String?, Never>()
        let sut = RecentUsageLedger(directory: makeDirectory(), accountChanges: accounts.eraseToAnyPublisher())
        let published = expectation(description: "compte publié hors du fil principal")
        DispatchQueue.global().async {
            accounts.send("u1")
            published.fulfill()
        }
        wait(for: [published], timeout: 2)
        deliverAccount()

        sut.record(RecentUsageEntry(kind: .sticker, id: "s1"))

        XCTAssertEqual(sut.latest(.sticker, limit: 5).map(\.id), ["s1"])
    }

    func test_record_thenReopen_sameAccountReadsItBack() {
        let directory = makeDirectory()
        let (first, _) = makeSUT(directory: directory, account: "u1")
        deliverAccount()
        first.record(RecentUsageEntry(kind: .conversation, id: "c1", thumbnailURL: "t", title: "Alice"))
        first.settle()

        let (reopened, _) = makeSUT(directory: directory, account: "u1")
        deliverAccount()

        let read = reopened.latest(.conversation, limit: 5)
        XCTAssertEqual(read.map(\.id), ["c1"])
        XCTAssertEqual(read.first?.title, "Alice")
    }

    func test_accounts_doNotSeeEachOthersRecents() {
        let directory = makeDirectory()
        let (sut, accounts) = makeSUT(directory: directory, account: "u1")
        deliverAccount()
        sut.record(RecentUsageEntry(kind: .image, id: "img"))

        accounts.send("u2")
        deliverAccount()

        XCTAssertTrue(sut.latest(.image, limit: 5).isEmpty)
        accounts.send("u1")
        deliverAccount()
        XCTAssertEqual(sut.latest(.image, limit: 5).map(\.id), ["img"])
    }

    func test_record_withoutAccount_keepsNothing() {
        let (sut, _) = makeSUT(directory: makeDirectory(), account: nil)
        deliverAccount()

        sut.record(RecentUsageEntry(kind: .emoji, id: "🙂"))

        XCTAssertTrue(sut.latest(.emoji, limit: 5).isEmpty)
    }

    func test_noteLike_likedRecords_unlikedForgets() {
        let (sut, _) = makeSUT(directory: makeDirectory(), account: "u1")
        deliverAccount()

        sut.noteLike(postId: "p1", liked: true)
        sut.noteLike(postId: "p2", liked: true)
        sut.noteLike(postId: "p1", liked: false)

        XCTAssertEqual(sut.latest(.liked, limit: 5).map(\.id), ["p2"])
    }

    func test_purgeAll_erasesEveryAccountOnDisk() {
        let directory = makeDirectory()
        let (sut, _) = makeSUT(directory: directory, account: "u1")
        deliverAccount()
        sut.record(RecentUsageEntry(kind: .published, id: "post"))
        sut.settle()

        sut.purgeAll()
        sut.settle()

        XCTAssertTrue(sut.latest(.published, limit: 5).isEmpty)
        let (reopened, _) = makeSUT(directory: directory, account: "u1")
        deliverAccount()
        XCTAssertTrue(reopened.latest(.published, limit: 5).isEmpty)
    }
}
