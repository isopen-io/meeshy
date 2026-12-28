import XCTest
import MeeshySDK
@testable import Meeshy

/// Le téléphone injoignable sur une fiche (#18737) : à Proche, l'offre « Prévenir {name} » n'arrive qu'une fois et sa
/// case n'est jamais cochée d'avance ; entre Sangs, le partage est déjà actif et se retire.
@MainActor
final class ProfilePhoneReachabilityViewModelTests: XCTestCase {

    private func makeSUT(shared: Bool = false) -> (ProfilePhoneReachabilityViewModel, MockPhoneReachabilityService, MemoryPhoneReachabilityConsent) {
        let service = MockPhoneReachabilityService()
        service.personSettingsResult = .success(PhoneReachabilityPersonSettings(userId: "peer", isShared: shared))
        let consent = MemoryPhoneReachabilityConsent()
        let sut = ProfilePhoneReachabilityViewModel(userId: "peer", service: service, consent: consent, viewerId: { "me" })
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

    func test_load_refused_showsNothing() async {
        let (sut, service, _) = makeSUT()
        service.personSettingsResult = .failure(URLError(.userAuthenticationRequired))
        await sut.load(asksConsent: true)
        XCTAssertNil(sut.settings)
        XCTAssertFalse(sut.showsConsentOffer)
    }

    func test_answerConsent_unchecked_sharesNothing_andNeverAsksAgain() async {
        let (sut, service, consent) = makeSUT()
        await sut.load(asksConsent: true)
        await sut.answerConsent()
        XCTAssertTrue(service.updatePersonSettingsCalls.isEmpty)
        XCTAssertFalse(sut.showsConsentOffer)

        let again = ProfilePhoneReachabilityViewModel(userId: "peer", service: service, consent: consent, viewerId: { "me" })
        await again.load(asksConsent: true)
        XCTAssertFalse(again.showsConsentOffer)
    }

    func test_answerConsent_checked_sharesWithThePerson() async {
        let (sut, service, _) = makeSUT()
        await sut.load(asksConsent: true)
        sut.consentChecked = true
        await sut.answerConsent()
        XCTAssertEqual(service.updatePersonSettingsCalls, [true])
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

    // MARK: - « Me prévenir s'il devient injoignable » (#19433, serveur #19435)

    func test_load_alertNotServed_offersNoAlert() async {
        let (sut, _, _) = makeSUT()
        await sut.load(asksConsent: false)
        XCTAssertFalse(sut.offersAlert)
    }

    func test_load_alertServed_offersIt() async {
        let (sut, service, _) = makeSUT()
        service.personSettingsResult = .success(PhoneReachabilityPersonSettings(userId: "peer", isShared: false, alertsMe: true))
        await sut.load(asksConsent: false)
        XCTAssertTrue(sut.offersAlert)
        XCTAssertEqual(sut.settings?.alertsMe, true)
    }

    func test_setAlertsMe_isOptimistic_andWritesOnlyTheAlert() async {
        let (sut, service, _) = makeSUT()
        service.personSettingsResult = .success(PhoneReachabilityPersonSettings(userId: "peer", isShared: true, alertsMe: true))
        service.updateAlertResult = .success(PhoneReachabilityPersonSettings(userId: "peer", isShared: true, alertsMe: false))
        await sut.load(asksConsent: false)

        await sut.setAlertsMe(false)

        XCTAssertEqual(service.updateAlertCalls, [false])
        XCTAssertTrue(service.updatePersonSettingsCalls.isEmpty)
        XCTAssertEqual(sut.settings?.alertsMe, false)
        XCTAssertEqual(sut.settings?.isShared, true)
    }

    func test_setAlertsMe_refused_rollsBackAndSaysSo() async {
        let (sut, service, _) = makeSUT()
        service.personSettingsResult = .success(PhoneReachabilityPersonSettings(userId: "peer", isShared: false, alertsMe: true))
        service.updateAlertResult = .failure(URLError(.notConnectedToInternet))
        await sut.load(asksConsent: false)

        await sut.setAlertsMe(false)

        XCTAssertEqual(sut.settings?.alertsMe, true)
        XCTAssertNotNil(sut.notice)
    }

    func test_setShared_keepsTheServedAlert() async {
        let (sut, service, _) = makeSUT()
        service.personSettingsResult = .success(PhoneReachabilityPersonSettings(userId: "peer", isShared: false, alertsMe: true))
        await sut.load(asksConsent: false)

        await sut.setShared(true)

        XCTAssertEqual(sut.settings?.isShared, true)
        XCTAssertEqual(sut.settings?.alertsMe, true)
    }

    // MARK: - Un partage changé sur un autre de mes appareils (#22123)

    func test_settingsChanged_forThisPersonsReachability_rereadsTheServedShare() async {
        let (sut, service, _) = makeSUT(shared: true)
        await sut.load(asksConsent: false)
        service.personSettingsResult = .success(PhoneReachabilityPersonSettings(userId: "peer", isShared: false))

        await sut.receive(settingsChanged: RelationSettingsChangedEvent(userId: "peer", scope: .phoneReachability, at: nil))

        XCTAssertEqual(sut.settings?.isShared, false)
        XCTAssertFalse(sut.showsConsentOffer)
    }

    /// La réponse groupée de l'ouverture peut arriver après la relecture : elle est plus ancienne, elle ne la remplace pas.
    func test_load_answeredAfterANewerReading_keepsTheNewerShare_andOffersNothing() async {
        let (sut, service, _) = makeSUT()
        service.onPersonSettings = {
            service.personSettingsResult = .success(PhoneReachabilityPersonSettings(userId: "peer", isShared: true))
            await sut.receive(settingsChanged: RelationSettingsChangedEvent(userId: "peer", scope: .phoneReachability, at: nil))
        }

        await sut.load(asksConsent: true)

        XCTAssertEqual(sut.settings?.isShared, true)
        XCTAssertFalse(sut.showsConsentOffer)
    }

    /// Un réglage changé pendant qu'une relecture est en route : sa réponse date d'avant le geste, elle ne le défait pas.
    func test_setShared_whileAReadingIsStillOut_keepsTheChoice() async {
        let (sut, service, _) = makeSUT(shared: true)
        await sut.load(asksConsent: false)
        service.onPersonSettings = { await sut.setShared(false) }

        await sut.receive(settingsChanged: RelationSettingsChangedEvent(userId: "peer", scope: .phoneReachability, at: nil))

        XCTAssertEqual(service.updatePersonSettingsCalls, [false])
        XCTAssertEqual(sut.settings?.isShared, false)
    }

    func test_setAlertsMe_whileAReadingIsStillOut_keepsTheChoice() async {
        let (sut, service, _) = makeSUT()
        service.personSettingsResult = .success(PhoneReachabilityPersonSettings(userId: "peer", isShared: false, alertsMe: false))
        await sut.load(asksConsent: false)
        service.onPersonSettings = { await sut.setAlertsMe(true) }

        await sut.receive(settingsChanged: RelationSettingsChangedEvent(userId: "peer", scope: .phoneReachability, at: nil))

        XCTAssertEqual(service.updateAlertCalls, [true])
        XCTAssertEqual(sut.settings?.alertsMe, true)
    }

    func test_settingsChanged_forAnotherPersonOrFamily_rereadsNothing() async {
        let (sut, service, _) = makeSUT(shared: true)
        await sut.load(asksConsent: false)
        service.personSettingsResult = .success(PhoneReachabilityPersonSettings(userId: "peer", isShared: false))

        await sut.receive(settingsChanged: RelationSettingsChangedEvent(userId: "other", scope: .phoneReachability, at: nil))
        await sut.receive(settingsChanged: RelationSettingsChangedEvent(userId: "peer", scope: .battery, at: nil))

        XCTAssertEqual(sut.settings?.isShared, true)
    }

    /// #25705 — la fiche est faite du kit : la case, la ligne de partage et le bouton prennent la teinte passée.
    func test_row_isMadeOfTheKit_andHonoursThePassedTint() throws {
        let row = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/PhoneReachability/ProfilePhoneReachabilityRow.swift"))
        XCTAssertFalse(row.contains("Toggle(isOn:"), "le partage est une MeeshyToggleRow, comme « Me prévenir »")
        XCTAssertFalse(row.contains("checkmark.square.fill"), "la case est l'accessoire .checkbox du kit")
        XCTAssertFalse(row.contains(".borderedProminent"), "le bouton est un MeeshyButton teinté")
        XCTAssertFalse(row.contains(".tint(MeeshyColors.indigo500)"), "la teinte passée n'est plus ignorée")
        XCTAssertTrue(row.contains("accessory: .checkbox(isChecked: viewModel.consentChecked)"))
        XCTAssertTrue(row.contains("accessory: .toggle(isOn: settings.isShared)"))
        XCTAssertTrue(row.contains("MeeshyButton(PhoneReachabilitySettingsWording.consentConfirm, kind: .tinted, size: .s44, tint: tint)"))
        for identifier in ["phoneReachability.share.person", "phoneReachability.consent.checkbox", "phoneReachability.consent.confirm"] {
            XCTAssertTrue(row.contains(identifier), "\(identifier) reste l'ancre des tests d'interface")
        }
    }
}

/// Le réglage global de l'émetteur : prévenir mes Proches si mon téléphone est injoignable.
@MainActor
final class PhoneReachabilitySharingSettingsViewModelTests: XCTestCase {

    func test_load_thenTurnOff_sendsTheChoice() async {
        let service = MockPhoneReachabilityService()
        let sut = PhoneReachabilitySharingSettingsViewModel(service: service)
        await sut.load()
        XCTAssertEqual(sut.sharingEnabled, true)
        await sut.setSharing(false)
        XCTAssertEqual(sut.sharingEnabled, false)
        XCTAssertEqual(service.updateEmitterSettingsCalls, [false])
    }

    func test_setSharing_failure_restores() async {
        let service = MockPhoneReachabilityService()
        service.updateEmitterSettingsResult = .failure(URLError(.timedOut))
        let sut = PhoneReachabilitySharingSettingsViewModel(service: service)
        await sut.load()
        await sut.setSharing(false)
        XCTAssertEqual(sut.sharingEnabled, true)
        XCTAssertNotNil(sut.notice)
    }
}
