import Combine
import XCTest
@testable import MeeshySDK

private final class OffMainNetwork: NetworkMonitorProviding, @unchecked Sendable {
    let subject = PassthroughSubject<Bool, Never>()
    var isOnline: Bool { true }
    var isOfflinePublisher: AnyPublisher<Bool, Never> {
        subject
            .debounce(for: .milliseconds(10), scheduler: DispatchQueue.global(qos: .utility))
            .eraseToAnyPublisher()
    }
}

@MainActor
final class PendingSessionClosureReplayNetworkTests: XCTestCase {
    func test_networkReturns_publisherEmitsOffMainFromMainActorLoop_yieldsEachReturnWithoutTrapping() async {
        let network = OffMainNetwork()
        let listener = Task { @MainActor in
            var returns = 0
            for await _ in PendingSessionClosureReplay.networkReturns(of: network) {
                returns += 1
                if returns == 1 { break }
            }
            return returns
        }
        try? await Task.sleep(for: .milliseconds(50))
        network.subject.send(true)
        try? await Task.sleep(for: .milliseconds(50))
        network.subject.send(false)

        let returns = await listener.value

        XCTAssertEqual(returns, 1)
    }
}
