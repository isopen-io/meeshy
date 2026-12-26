import XCTest
import MeeshySDK
@testable import Meeshy

/// « Agent Meeshy » dans les Réglages (#24284) — l'accord lu avant d'activer, couper qui gagne toujours, les réglages
/// posés tout de suite puis rendus un par un s'ils sont refusés, et l'oubli de l'échange.
@MainActor
final class AgentSettingsViewModelTests: XCTestCase {
    private typealias Served = MockAgentAssistantService
    private struct Refused: Error {}

    @MainActor
    private final class Told {
        var notices: [AgentSettingsViewModel.Notice] = []
        var opened: [String] = []
    }

    private struct Harness {
        let sut: AgentSettingsViewModel
        let service: MockAgentAssistantService
        let told: Told
    }

    private func makeDefaults() -> UserDefaults {
        let name = "AgentSettingsViewModelTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: name)!
        defaults.removePersistentDomain(forName: name)
        return defaults
    }

    private func makeSUT(
        served: AgentAssistantState = Served.served(),
        online: Bool = true,
        defaults: UserDefaults? = nil,
        accountId: String? = "u1"
    ) -> Harness {
        let service = MockAgentAssistantService()
        service.stateResult = .success(served)
        let told = Told()
        let sut = AgentSettingsViewModel(
            service: service,
            networkMonitor: FakeNetworkMonitor(isOnline: online),
            cache: AgentAssistantCache(defaults: defaults ?? makeDefaults(), accountId: accountId),
            openConversation: { told.opened.append($0) },
            tell: { told.notices.append($0) }
        )
        return Harness(sut: sut, service: service, told: told)
    }

    /// Attend qu'un appel soit retenu par le faux service, sans horloge.
    private func waitUntilHeld(_ service: MockAgentAssistantService, count: Int = 1) async {
        for _ in 0..<10_000 where service.heldCount < count { await Task.yield() }
        XCTAssertEqual(service.heldCount, count, "l'appel attendu n'est pas parti")
    }

    // MARK: - Lire

    func test_load_firstOpening_goesFromLoadingToLoaded() async {
        let h = makeSUT()
        XCTAssertEqual(h.sut.loadState, .loading)
        await h.sut.load()
        XCTAssertEqual(h.sut.loadState, .loaded)
        XCTAssertEqual(h.sut.state, Served.served())
    }

    func test_load_failureWithoutCache_isUnavailable_andCanBeRetried() async {
        let h = makeSUT()
        h.service.stateResult = .failure(Refused())
        await h.sut.load()
        XCTAssertEqual(h.sut.loadState, .unavailable)
        h.service.stateResult = .success(Served.served())
        await h.sut.load()
        XCTAssertEqual(h.sut.loadState, .loaded)
    }

    func test_init_withCacheOfTheSameAccount_showsItAtOnce_andKeepsItWhenTheNetworkFails() async {
        let defaults = makeDefaults()
        await makeSUT(served: Served.served(granted: true), defaults: defaults).sut.load()

        let reopened = makeSUT(defaults: defaults)
        XCTAssertEqual(reopened.sut.loadState, .loaded)
        XCTAssertEqual(reopened.sut.state?.granted, true)
        reopened.service.stateResult = .failure(Refused())
        await reopened.sut.load()
        XCTAssertEqual(reopened.sut.loadState, .loaded)
        XCTAssertEqual(reopened.sut.state?.granted, true)
    }

    func test_init_withCacheOfAnotherAccount_showsNothingOfIt() async {
        let defaults = makeDefaults()
        await makeSUT(served: Served.served(granted: true), defaults: defaults, accountId: "u1").sut.load()
        XCTAssertNil(makeSUT(defaults: defaults, accountId: "u2").sut.state)
        XCTAssertNil(makeSUT(defaults: defaults, accountId: nil).sut.state)
    }

    func test_cachePurge_forgetsEveryAccount() async {
        let defaults = makeDefaults()
        defaults.set("autre", forKey: "unrelated")
        await makeSUT(defaults: defaults, accountId: "u1").sut.load()
        await makeSUT(defaults: defaults, accountId: "u2").sut.load()
        AgentAssistantCache.purge(defaults)
        XCTAssertNil(AgentAssistantCache(defaults: defaults, accountId: "u1").read())
        XCTAssertNil(AgentAssistantCache(defaults: defaults, accountId: "u2").read())
        XCTAssertEqual(defaults.string(forKey: "unrelated"), "autre")
    }

    // MARK: - Activer

    func test_toggleOn_opensTheConsentText_andSendsNothing() async {
        let h = makeSUT()
        await h.sut.load()
        await h.sut.toggle(true)
        XCTAssertTrue(h.sut.isConsentPresented)
        XCTAssertEqual(h.sut.state?.granted, false)
        XCTAssertEqual(h.service.calls, [.state])
    }

    func test_acceptConsent_activatesOnTheVersionRead() async {
        let h = makeSUT(served: Served.served(policyVersion: "v7"))
        h.service.activateResults = [.saved(Served.served(granted: true, policyVersion: "v7", conversationId: "c1"))]
        await h.sut.load()
        await h.sut.toggle(true)
        await h.sut.acceptConsent()
        XCTAssertEqual(h.service.calls, [.state, .activate("v7")])
        XCTAssertEqual(h.sut.state?.granted, true)
        XCTAssertEqual(h.sut.state?.conversationId, "c1")
        XCTAssertFalse(h.sut.isConsentPresented)
        XCTAssertEqual(h.told.notices, [])
    }

    func test_acceptConsent_whenTheAgentCannotReply_turnsBackOff_andSaysSo() async {
        let h = makeSUT()
        h.service.activateResults = [.unavailable]
        await h.sut.load()
        await h.sut.acceptConsent()
        XCTAssertEqual(h.sut.state?.granted, false)
        XCTAssertEqual(h.told.notices, [.failure(AgentWording.notActivated)])
    }

    func test_acceptConsent_whenTheTextChanged_showsTheNewOne_andActivatesOnIt() async {
        let h = makeSUT(served: Served.served(policyVersion: "v1"))
        h.service.activateResults = [.policyChanged, .saved(Served.served(granted: true, policyVersion: "v2", conversationId: "c1"))]
        await h.sut.load()
        h.service.stateResult = .success(Served.served(policyVersion: "v2"))
        await h.sut.acceptConsent()
        XCTAssertTrue(h.sut.isConsentPresented)
        XCTAssertEqual(h.sut.state?.granted, false)
        await h.sut.acceptConsent()
        XCTAssertEqual(h.service.calls, [.state, .activate("v1"), .state, .activate("v2")])
        XCTAssertEqual(h.sut.state?.granted, true)
    }

    func test_acceptConsent_offline_sendsNothing_andSaysSo() async {
        let h = makeSUT(online: false)
        await h.sut.load()
        await h.sut.acceptConsent()
        XCTAssertEqual(h.service.calls, [.state])
        XCTAssertEqual(h.sut.state?.granted, false)
        XCTAssertEqual(h.told.notices, [.failure(AgentWording.offline)])
    }

    func test_canSwitch_needsAnAvailableAgentToTurnOn_neverToTurnOff() async {
        let off = makeSUT(served: Served.served(available: false))
        XCTAssertFalse(off.sut.canSwitch, "rien n'est lu : rien ne s'active")
        await off.sut.load()
        XCTAssertFalse(off.sut.canSwitch)
        let on = makeSUT(served: Served.served(available: false, granted: true))
        await on.sut.load()
        XCTAssertTrue(on.sut.canSwitch)
    }

    // MARK: - Couper

    func test_toggleOff_turnsOffWithoutAsking() async {
        let h = makeSUT(served: Served.served(granted: true, conversationId: "c1"))
        h.service.deactivateResults = [.saved(Served.served(conversationId: "c1"))]
        await h.sut.load()
        await h.sut.toggle(false)
        XCTAssertEqual(h.service.calls, [.state, .deactivate("v1")])
        XCTAssertEqual(h.sut.state?.granted, false)
        XCTAssertFalse(h.sut.isConsentPresented)
    }

    func test_toggleOff_whileAnotherGestureRuns_triesAgainOnce() async {
        let h = makeSUT(served: Served.served(granted: true))
        h.service.deactivateResults = [.busy, .saved(Served.served())]
        await h.sut.load()
        await h.sut.toggle(false)
        XCTAssertEqual(h.service.calls, [.state, .deactivate("v1"), .deactivate("v1")])
        XCTAssertEqual(h.sut.state?.granted, false)
        XCTAssertEqual(h.told.notices, [])
    }

    func test_toggleOff_refused_showsTheTruth() async {
        let h = makeSUT(served: Served.served(granted: true))
        h.service.deactivateResults = [.failed]
        await h.sut.load()
        await h.sut.toggle(false)
        XCTAssertEqual(h.sut.state?.granted, true)
        XCTAssertEqual(h.told.notices, [.failure(AgentWording.notTurnedOff)])
    }

    func test_toggleOff_duringASlowActivation_wins() async {
        let h = makeSUT()
        h.service.activateResults = [.saved(Served.served(granted: true, conversationId: "c1"))]
        h.service.deactivateResults = [.saved(Served.served(conversationId: "c1"))]
        await h.sut.load()
        h.service.hold()
        let activation = Task { await h.sut.acceptConsent() }
        await waitUntilHeld(h.service)
        XCTAssertEqual(h.sut.state?.granted, true, "l'interrupteur répond tout de suite")
        let turningOff = Task { await h.sut.toggle(false) }
        await waitUntilHeld(h.service, count: 2)
        XCTAssertEqual(h.sut.state?.granted, false)
        h.service.release()
        await activation.value
        await turningOff.value
        XCTAssertEqual(h.sut.state?.granted, false)
    }

    // MARK: - Régler

    func test_change_showsAtOnce_andKeepsWhatTheGatewayServed() async {
        let h = makeSUT(served: Served.served(granted: true))
        let funny = AgentSettings.defaults.applying(.tone(.funny))
        h.service.updateResults = [.saved(Served.served(granted: true, settings: funny))]
        await h.sut.load()
        h.service.hold()
        let change = Task { await h.sut.change(.tone(.funny)) }
        await waitUntilHeld(h.service)
        XCTAssertEqual(h.sut.state?.settings.tone, .funny)
        h.service.release()
        await change.value
        XCTAssertEqual(h.sut.state?.settings, funny)
        XCTAssertEqual(h.service.calls, [.state, .update(.tone(.funny))])
    }

    func test_change_refused_undoesThatSettingOnly() async {
        let h = makeSUT(served: Served.served(granted: true, settings: AgentSettings.defaults.applying(.length(.long))))
        h.service.updateResults = [.tooManyRequests]
        await h.sut.load()
        await h.sut.change(.tone(.calm))
        XCTAssertEqual(h.sut.state?.settings.tone, .friendly)
        XCTAssertEqual(h.sut.state?.settings.length, .long)
        XCTAssertEqual(h.told.notices, [.failure(AgentWording.tooManyRequests)])
    }

    func test_change_toTheSameValue_sendsNothing() async {
        let h = makeSUT(served: Served.served(granted: true))
        await h.sut.load()
        await h.sut.change(.tone(.friendly))
        XCTAssertEqual(h.service.calls, [.state])
    }

    func test_change_severalInARow_goOneByOne_andOnlyTheLastOfASettingIsSent() async {
        let h = makeSUT(served: Served.served(granted: true))
        let afterFirst = AgentSettings.defaults.applying(.tone(.funny))
        let afterLength = afterFirst.applying(.length(.long))
        let afterTone = afterLength.applying(.tone(.direct))
        h.service.updateResults = [afterFirst, afterLength, afterTone].map { .saved(Served.served(granted: true, settings: $0)) }
        await h.sut.load()
        h.service.hold()
        let first = Task { await h.sut.change(.tone(.funny)) }
        await waitUntilHeld(h.service)
        await h.sut.change(.tone(.calm))
        await h.sut.change(.length(.long))
        await h.sut.change(.tone(.direct))
        XCTAssertEqual(h.sut.state?.settings, afterTone)
        h.service.release()
        await first.value
        XCTAssertEqual(h.service.calls, [.state, .update(.tone(.funny)), .update(.length(.long)), .update(.tone(.direct))])
        XCTAssertEqual(h.sut.state?.settings, afterTone)
    }

    func test_change_answeredWhileTurningOff_doesNotTurnBackOn() async {
        let h = makeSUT(served: Served.served(granted: true))
        h.service.updateResults = [.saved(Served.served(granted: true, settings: AgentSettings.defaults.applying(.tone(.calm))))]
        h.service.deactivateResults = [.saved(Served.served())]
        await h.sut.load()
        h.service.hold()
        let change = Task { await h.sut.change(.tone(.calm)) }
        await waitUntilHeld(h.service)
        let turningOff = Task { await h.sut.toggle(false) }
        await waitUntilHeld(h.service, count: 2)
        h.service.release()
        await change.value
        await turningOff.value
        XCTAssertEqual(h.sut.state?.granted, false)
        XCTAssertEqual(h.sut.state?.settings.tone, .calm)
    }

    func test_load_startedBeforeAGesture_doesNotOverwriteIt() async {
        let defaults = makeDefaults()
        await makeSUT(served: Served.served(granted: true), defaults: defaults).sut.load()
        let h = makeSUT(served: Served.served(granted: true), defaults: defaults)
        h.service.deactivateResults = [.saved(Served.served())]
        h.service.hold()
        let load = Task { await h.sut.load() }
        await waitUntilHeld(h.service)
        let turningOff = Task { await h.sut.toggle(false) }
        await waitUntilHeld(h.service, count: 2)
        h.service.release()
        await load.value
        await turningOff.value
        XCTAssertEqual(h.sut.state?.granted, false)
    }

    // MARK: - Écrire, oublier

    func test_write_opensTheConversation() async {
        let h = makeSUT(served: Served.served(granted: true, conversationId: "c1"))
        await h.sut.load()
        await h.sut.write()
        XCTAssertEqual(h.told.opened, ["c1"])
        XCTAssertEqual(h.service.calls, [.state])
    }

    func test_write_afterForgetting_reopensAConversationFirst() async {
        let h = makeSUT(served: Served.served(granted: true))
        h.service.activateResults = [.saved(Served.served(granted: true, conversationId: "c2"))]
        await h.sut.load()
        await h.sut.write()
        XCTAssertEqual(h.service.calls, [.state, .activate("v1")])
        XCTAssertEqual(h.told.opened, ["c2"])
    }

    func test_write_whenTheAgentIsOff_doesNothing() async {
        let h = makeSUT(served: Served.served(conversationId: "c1"))
        await h.sut.load()
        await h.sut.write()
        XCTAssertEqual(h.told.opened, [])
        XCTAssertEqual(h.service.calls, [.state])
    }

    func test_forgetExchange_dropsTheConversation_andKeepsConsentAndSettings() async {
        let calm = AgentSettings.defaults.applying(.tone(.calm))
        let h = makeSUT(served: Served.served(granted: true, conversationId: "c1", settings: calm))
        h.service.forgetResults = [.saved(Served.served(granted: true, settings: calm))]
        await h.sut.load()
        await h.sut.forgetExchange()
        XCTAssertNil(h.sut.state?.conversationId)
        XCTAssertEqual(h.sut.state?.granted, true)
        XCTAssertEqual(h.sut.state?.settings, calm)
        XCTAssertEqual(h.told.notices, [.success(AgentWording.forgotten)])
    }

    func test_forgetExchange_refused_neverClaimsItIsForgotten() async {
        let h = makeSUT(served: Served.served(granted: true, conversationId: "c1"))
        h.service.forgetResults = [.failed]
        await h.sut.load()
        await h.sut.forgetExchange()
        XCTAssertEqual(h.sut.state?.conversationId, "c1")
        XCTAssertEqual(h.told.notices, [.failure(AgentWording.notForgotten)])
    }

    // MARK: - Les mots

    func test_wording_namesTheProviderBeforeConsent() {
        XCTAssertTrue(AgentWording.dataSent(to: "anthropic").contains("Anthropic"))
        XCTAssertTrue(AgentWording.dataSent(to: "openai").contains("OpenAI"))
        XCTAssertTrue(AgentWording.dataSent(to: nil).contains(AgentWording.providerUnknown))
        XCTAssertTrue(AgentDisclosure.items(provider: "anthropic").contains { $0.text == AgentWording.dataSent(to: "anthropic") })
    }

    func test_wording_quota_saysWhatIsLeftThenTheLimit() {
        let text = AgentWording.quota(AgentQuota(limit: 30, remaining: 7))
        let numbers = text.components(separatedBy: CharacterSet.decimalDigits.inverted).compactMap(Int.init)
        XCTAssertEqual(numbers, [7, 30])
    }
}
