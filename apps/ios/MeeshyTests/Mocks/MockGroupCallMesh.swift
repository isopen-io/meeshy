import Foundation
import MeeshySDK
@testable import Meeshy

// Les doubles du maillage d'un appel de groupe : l'hôte, la signalisation, les liens et leur fabrique.

@MainActor
final class MockGroupPeerLink: GroupPeerLinkProviding {
    let remoteUserId: String
    let configuration: GroupPeerLinkConfiguration
    var remoteVideoTrack: Any?
    var audioLevelResult: Double?
    private(set) var offerCallCount = 0
    private(set) var received: [GroupCallIncomingSignal] = []
    private(set) var audioEnabled: [Bool] = []
    private(set) var videoEnabled: [Bool] = []
    private(set) var iceServerUpdateCount = 0
    private(set) var closeCallCount = 0
    private(set) var videoBudgets: [CallVideoBudget] = []

    init(configuration: GroupPeerLinkConfiguration) {
        self.configuration = configuration
        self.remoteUserId = configuration.remoteUserId
    }

    func offer() async { offerCallCount += 1 }
    func receive(_ signal: GroupCallIncomingSignal) async { received.append(signal) }
    func setAudioEnabled(_ enabled: Bool) { audioEnabled.append(enabled) }
    func setVideoEnabled(_ enabled: Bool) async { videoEnabled.append(enabled) }
    func updateIceServers(_ servers: [IceServer]) { iceServerUpdateCount += 1 }
    func audioLevel() async -> Double? { audioLevelResult }
    func close() { closeCallCount += 1 }
    func sendControl(_ data: Data) {}
    func applyVideoBudget(_ budget: CallVideoBudget) { videoBudgets.append(budget) }
}

@MainActor
final class MockGroupPeerLinkFactory: GroupPeerLinkFactoryProviding {
    private(set) var links: [MockGroupPeerLink] = []
    private(set) var handlers: [String: @MainActor (GroupPeerLinkEvent) -> Void] = [:]

    func makeLink(
        _ configuration: GroupPeerLinkConfiguration,
        onEvent: @escaping @MainActor (GroupPeerLinkEvent) -> Void
    ) -> any GroupPeerLinkProviding {
        let link = MockGroupPeerLink(configuration: configuration)
        links.append(link)
        handlers[configuration.remoteUserId] = onEvent
        return link
    }

    func link(to userId: String) -> MockGroupPeerLink? { links.last { $0.remoteUserId == userId } }
}

@MainActor
final class MockGroupCallSignaling: GroupCallSignalingProviding {
    private(set) var emitted: [(callId: String, type: String, payload: [String: Any])] = []

    func emitCallSignal(callId: String, type: String, payload: [String: Any]) {
        emitted.append((callId, type, payload))
    }
}

@MainActor
final class MockGroupCallHost: GroupCallHostProviding {
    var groupCallId: String? = "call1"
    var groupConversationId: String? = "group1"
    var groupLocalUserId = "me"
    var groupPrimaryUserId: String? = "b"
    var groupPrimaryDisplayName: String? = "Bob"
    var isGroupCallLive = true
    var isGroupCallEngaged = true
    var isGroupPrimaryConnected = true
    var isGroupPrimaryReconnecting = false
    var isLocalMicMuted = false
    var isLocalVideoEnabled = false
    var primaryRemoteVideoTrack: Any?
    var primaryAudioLevelResult: Double?
    var localAudioLevelResult: Double?
    private(set) var vacateCallCount = 0
    private(set) var titles: [String] = []

    func primaryAudioLevels() async -> GroupCallAudioLevels? {
        GroupCallAudioLevels(primary: primaryAudioLevelResult, local: localAudioLevelResult)
    }
    func groupPrimaryDidVacate() { vacateCallCount += 1 }
    func groupCallTitleDidChange(_ title: String) { titles.append(title) }
    private(set) var groupVideoCeilings: [CallVideoBudget?] = []
    func recordVideoCeiling(_ budget: CallVideoBudget?) { groupVideoCeilings.append(budget) }
    private(set) var systemCallNames: [String] = []
    func recordSystemCallName(_ name: String) { systemCallNames.append(name) }
}
