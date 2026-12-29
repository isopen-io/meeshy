import XCTest
import MeeshySDK
@testable import Meeshy

/// La batterie sur une fiche (#14147) : à Proche, l'offre de partage n'arrive qu'une fois et sa case n'est jamais
/// cochée d'avance ; entre Sangs, le partage est déjà actif ; la demande de relevé lit les refus de la passerelle.
@MainActor
final class ProfileBatteryViewModelTests: XCTestCase {

    private func makeSUT(
        shared: Bool = false, asker: MockBatteryAsker? = nil
    ) -> (ProfileBatteryViewModel, MockBatteryService, MemoryBatteryConsent) {
        let service = MockBatteryService()
        service.personSettingsResult = .success(BatteryPersonSettings(userId: "peer", isShared: shared, receive: .all))
        let consent = MemoryBatteryConsent()
        let sut = ProfileBatteryViewModel(userId: "peer", service: service, consent: consent, viewerId: { "me" },
                                          asker: asker ?? MockBatteryAsker())
        return (sut, service, consent)
    }

    func test_load_atClose_notShared_offersConsentOnce_unchecked() async {
        let (sut, _, _) = makeSUT()
        await sut.load(asksConsent: true)
        XCTAssertTrue(sut.showsConsentOffer)
        XCTAssertFalse(sut.consentChecked)
    }

    func test_load_betweenBloods_neverAsks() async {
        let (sut, _, _) = makeSUT()
        await sut.load(asksConsent: false)
        XCTAssertFalse(sut.showsConsentOffer)
    }

    func test_load_alreadyShared_neverAsks() async {
        let (sut, _, _) = makeSUT(shared: true)
        await sut.load(asksConsent: true)
        XCTAssertFalse(sut.showsConsentOffer)
    }

    func test_answerConsent_unchecked_sharesNothing_andNeverAsksAgain() async {
        let (sut, service, consent) = makeSUT()
        await sut.load(asksConsent: true)
        await sut.answerConsent()
        XCTAssertTrue(service.updatePersonSettingsCalls.isEmpty)
        XCTAssertFalse(sut.showsConsentOffer)

        let again = ProfileBatteryViewModel(userId: "peer", service: service, consent: consent, viewerId: { "me" })
        await again.load(asksConsent: true)
        XCTAssertFalse(again.showsConsentOffer)
    }

    func test_answerConsent_checked_sharesWithThePerson() async {
        let (sut, service, _) = makeSUT()
        await sut.load(asksConsent: true)
        sut.consentChecked = true
        await sut.answerConsent()
        XCTAssertEqual(service.updatePersonSettingsCalls.first?.isShared, true)
        XCTAssertEqual(sut.settings?.isShared, true)
    }

    func test_setShared_failure_restoresThePreviousValue() async {
        let (sut, service, _) = makeSUT(shared: true)
        await sut.load(asksConsent: false)
        service.updatePersonSettingsResult = .failure(URLError(.notConnectedToInternet))
        await sut.setShared(false)
        XCTAssertEqual(sut.settings?.isShared, true)
        XCTAssertNotNil(sut.notice)
    }

    func test_askCharge_asked_marksTheAskAsSent_andAsksThisPerson() async {
        let asker = MockBatteryAsker()
        let (sut, service, _) = makeSUT(asker: asker)

        let outcome = await sut.askCharge()

        XCTAssertEqual(outcome, asker.result)
        XCTAssertEqual(sut.askState, .requested)
        XCTAssertEqual(asker.askedUserIds, ["peer"])
        XCTAssertEqual(service.pullCallCount, 0, "« Tu as la charge ? » remplace le relevé silencieux")
    }

    func test_askCharge_refusals_areHandedToTheScreen() async {
        for outcome: BatteryAskOutcome in [.forbidden, .failed, .tooSoon] {
            let asker = MockBatteryAsker()
            asker.result = outcome
            let (sut, _, _) = makeSUT(asker: asker)

            let answered = await sut.askCharge()

            XCTAssertEqual(answered, outcome)
            XCTAssertEqual(sut.askState, outcome == .tooSoon ? .requested : .idle)
        }
    }

    // MARK: - Un partage changé sur un autre de mes appareils (#22123)

    func test_settingsChanged_forThisPersonsBattery_rereadsAndWithdrawsTheOffer() async {
        let (sut, service, _) = makeSUT()
        await sut.load(asksConsent: true)
        XCTAssertTrue(sut.showsConsentOffer)
        service.personSettingsResult = .success(BatteryPersonSettings(userId: "peer", isShared: true, receive: .all))

        await sut.receive(settingsChanged: RelationSettingsChangedEvent(userId: "peer", scope: .battery, at: nil))

        XCTAssertEqual(sut.settings?.isShared, true)
        XCTAssertFalse(sut.showsConsentOffer)
    }

    /// La réponse groupée de l'ouverture peut arriver après la relecture : elle est plus ancienne, elle ne la remplace pas.
    func test_load_answeredAfterANewerReading_keepsTheNewerShare_andOffersNothing() async {
        let (sut, service, _) = makeSUT()
        service.onPersonSettings = {
            service.personSettingsResult = .success(BatteryPersonSettings(userId: "peer", isShared: true, receive: .all))
            await sut.receive(settingsChanged: RelationSettingsChangedEvent(userId: "peer", scope: .battery, at: nil))
        }

        await sut.load(asksConsent: true)

        XCTAssertEqual(sut.settings?.isShared, true)
        XCTAssertFalse(sut.showsConsentOffer)
    }

    /// La relecture échoue : la réponse de l'ouverture reste la seule, elle se montre.
    func test_load_answeredAfterANewerReadingThatFailed_isShown() async {
        let (sut, service, _) = makeSUT()
        service.onPersonSettings = {
            service.personSettingsResult = .failure(URLError(.timedOut))
            await sut.receive(settingsChanged: RelationSettingsChangedEvent(userId: "peer", scope: .battery, at: nil))
        }

        await sut.load(asksConsent: true)

        XCTAssertEqual(sut.settings?.isShared, false)
        XCTAssertTrue(sut.showsConsentOffer)
    }

    /// Couper le partage pendant qu'une relecture est en route : sa réponse date d'avant le geste, elle ne le défait pas.
    func test_setShared_whileAReadingIsStillOut_keepsTheChoice() async {
        let (sut, service, _) = makeSUT(shared: true)
        await sut.load(asksConsent: false)
        service.onPersonSettings = { await sut.setShared(false) }

        await sut.receive(settingsChanged: RelationSettingsChangedEvent(userId: "peer", scope: .battery, at: nil))

        XCTAssertEqual(service.updatePersonSettingsCalls.map(\.isShared), [false])
        XCTAssertEqual(sut.settings?.isShared, false)
    }

    func test_settingsChanged_forAnotherPersonOrFamily_rereadsNothing() async {
        let (sut, service, _) = makeSUT()
        await sut.load(asksConsent: true)
        service.personSettingsResult = .success(BatteryPersonSettings(userId: "peer", isShared: true, receive: .all))

        await sut.receive(settingsChanged: RelationSettingsChangedEvent(userId: "other", scope: .battery, at: nil))
        await sut.receive(settingsChanged: RelationSettingsChangedEvent(userId: "peer", scope: .phoneReachability, at: nil))

        XCTAssertEqual(sut.settings?.isShared, false)
        XCTAssertTrue(sut.showsConsentOffer)
    }
}

/// Ce que je reçois de la batterie d'une personne : posé tout de suite, rendu à l'échec.
@MainActor
final class BatteryReceiveModeChoiceTests: XCTestCase {

    /// Un Proche : le réglage n'existe qu'à partir de ce niveau (#14147).
    private func closeRelations() -> MockRelationsService {
        let relations = MockRelationsService()
        relations.linkResult = .success(RelationLink(userId: "peer", effectiveLevel: .close, grantedByMe: .close, accessLevel: nil))
        return relations
    }

    func test_setReceive_appliesAndSends() async {
        let service = MockBatteryService()
        let sut = BatteryReceiveModeViewModel(userId: "peer", service: service, relations: closeRelations())
        await sut.load()
        await sut.setReceive(.pill)
        XCTAssertEqual(sut.settings?.receive, .pill)
        XCTAssertEqual(service.updatePersonSettingsCalls.first?.receive, .pill)
    }

    func test_setReceive_failure_restores() async {
        let service = MockBatteryService()
        service.updatePersonSettingsResult = .failure(URLError(.timedOut))
        let sut = BatteryReceiveModeViewModel(userId: "peer", service: service, relations: closeRelations())
        await sut.load()
        await sut.setReceive(.none)
        XCTAssertEqual(sut.settings?.receive, .all)
        XCTAssertNotNil(sut.notice)
    }

    func test_load_refused_showsNothing() async {
        let service = MockBatteryService()
        service.personSettingsResult = .failure(URLError(.userAuthenticationRequired))
        let sut = BatteryReceiveModeViewModel(userId: "peer", service: service, relations: closeRelations())
        await sut.load()
        XCTAssertNil(sut.settings)
    }
}

/// Le réglage global de l'émetteur.
@MainActor
final class BatterySharingSettingsViewModelTests: XCTestCase {

    func test_load_thenTurnOff_sendsTheChoice() async {
        let service = MockBatteryService()
        let sut = BatterySharingSettingsViewModel(service: service)
        await sut.load()
        XCTAssertEqual(sut.sharingEnabled, true)
        await sut.setSharing(false)
        XCTAssertEqual(sut.sharingEnabled, false)
        XCTAssertEqual(service.updateEmitterSettingsCalls, [false])
    }

    func test_setSharing_failure_restores() async {
        let service = MockBatteryService()
        service.updateEmitterSettingsResult = .failure(URLError(.timedOut))
        let sut = BatterySharingSettingsViewModel(service: service)
        await sut.load()
        await sut.setSharing(false)
        XCTAssertEqual(sut.sharingEnabled, true)
    }
}
