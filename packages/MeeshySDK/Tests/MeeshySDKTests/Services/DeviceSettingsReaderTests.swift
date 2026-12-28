import XCTest
@testable import MeeshySDK

/// Mes réglages d'appareil en une réponse (#26646) : combien de requêtes quand les sections d'un écran s'ouvrent ensemble,
/// et le repli sur les routes unitaires, qui ne fait jamais passer un réglage absent pour un réglage coupé.
///
/// Les charges sont celles que la passerelle rend (`GET /me/device/settings`, et son 404 avant #26646), relevées telles
/// quelles, décodées par le décodeur d'`APIClient` dans le type que chaque SERVICE demande.
final class DeviceSettingsReaderTests: XCTestCase {

    // MARK: - Le banc

    /// Retient chaque rafale tant que le témoin n'a pas vu tous ses lecteurs s'y joindre : une ouverture, une rafale.
    private actor Gate {
        private var openings = 0
        private var isHeld = true
        private var waiters: [CheckedContinuation<Void, Never>] = []
        private(set) var arrivals = 0

        func pass() async {
            arrivals += 1
            guard isHeld else { return }
            guard openings == 0 else {
                openings -= 1
                return
            }
            await withCheckedContinuation { waiters.append($0) }
        }

        func open() {
            guard !waiters.isEmpty else {
                openings += 1
                return
            }
            waiters.removeFirst().resume()
        }

        /// Plus rien n'est retenu : une rafale que le témoin n'attend pas se compte, elle ne le suspend pas.
        func release() {
            isHeld = false
            waiters.forEach { $0.resume() }
            waiters.removeAll()
        }
    }

    private final class Clock: Sendable {
        private let instant = Locked(Date(timeIntervalSince1970: 1_800_000_000))
        var now: Date { instant.read { $0 } }
        func advance(_ seconds: TimeInterval) { instant.mutate { $0 = $0.addingTimeInterval(seconds) } }
    }

    private struct Rig: Sendable {
        let api: MockAPIClient
        let gate: Gate
        let clock: Clock
        let reader: DeviceSettingsReader

        var requested: [String] { api.requests.map(\.endpoint) }

        func everyoneAsked(_ count: Int, file: StaticString = #filePath, line: UInt = #line) async {
            await expect("\(count) lecteurs joints à la rafale", file: file, line: line) { await reader.asked.count >= count }
        }

        /// Bornée : une régression rougit le témoin en disant ce qui manque, elle ne le suspend jamais.
        func expect(
            _ what: String, file: StaticString = #filePath, line: UInt = #line, _ isMet: () async -> Bool
        ) async {
            let deadline = Date().addingTimeInterval(5)
            while await !isMet() {
                guard Date() < deadline else { return XCTFail("jamais vu : \(what)", file: file, line: line) }
                await Task.yield()
            }
        }
    }

    /// Ce que l'écran a pour chaque section ; `nil` : aucune valeur, donc aucun interrupteur (jamais « éteint »).
    private struct Screen: Equatable {
        let activity: DailyActivityConsentSettings?
        let battery: BatteryEmitterSettings?
        let call: PhoneCallEmitterSettings?
        let callAvailability: CallAvailabilityWindow?
        let fall: FallConsentSettings?
        let motion: MotionEmitterSettings?
        let reachability: PhoneReachabilityEmitterSettings?
        let sleep: SleepConsentSettings?
        let timeZone: LocalTimeEmitterSettings?
        let unwell: UnwellConsentSettings?
        let wellness: InactivityCheckSettings?
    }

    private static let together = "/me/device/settings"

    private static let unitPaths: [String: String] = [
        "activity": "/me/device/activity/settings",
        "battery": "/me/device/battery/settings",
        "call": "/me/device/call/settings",
        "call-availability": "/me/call-availability",
        "fall": "/me/health/fall/settings",
        "motion": "/me/device/motion/settings",
        "reachability": "/me/device/reachability/settings",
        "sleep": "/me/device/sleep/settings",
        "time-zone": "/me/device/time-zone/settings",
        "unwell": "/me/health/unwell/settings",
        "wellness": "/me/wellness/settings",
    ]

    private static let served: [String: String] = [
        "activity": #"{"consentedAt":"2026-10-01T00:00:00.000Z","consentVersion":"2026-12-04","currentVersion":"2026-12-04"}"#,
        "battery": #"{"sharingEnabled":false}"#,
        "call": #"{"sharingEnabled":true}"#,
        "call-availability": #"{"available":true,"since":"2026-10-31T12:00:00.000Z","availableUntil":"2026-10-31T13:00:00.000Z"}"#,
        "fall": #"{"consentedAt":"2026-10-01T00:00:00.000Z","consentVersion":"2026-11-19","currentVersion":"2026-11-19"}"#,
        "motion": #"{"sharingEnabled":true}"#,
        "reachability": #"{"sharingEnabled":true}"#,
        "sleep": #"{"consentedAt":"2026-10-01T00:00:00.000Z","consentVersion":"2026-11-30","currentVersion":"2026-11-30"}"#,
        "time-zone": #"{"sharingEnabled":true}"#,
        "unwell": #"{"consentedAt":"2026-10-01T00:00:00.000Z","consentVersion":"2026-11-30","currentVersion":"2026-11-30"}"#,
        "wellness": #"{"delayHours":24}"#,
    ]

    /// Une passerelle d'avant la route : le corps du 404 de Fastify, passé par le verdict qu'`APIClient` rend sur cette
    /// adresse. Une session expirée si ce verdict changeait de nature : aucun témoin de repli n'y survivrait.
    private static let olderGateway: MeeshyError = {
        let body = #"{"message":"Route GET:/api/v1/me/device/settings?domains=battery,sleep not found","error":"Not Found","statusCode":404}"#
        let verdict = APIFailureVerdict.classify(
            statusCode: 404, data: Data(body.utf8), authKind: MeEndpoint.deviceSettings.authKind,
            rejectionPolicy: MeEndpoint.deviceSettings.rejectionPolicy, dailyLimit: nil, slowMode: nil,
            decoder: MeeshyCoders.decoder(.api)
        )
        guard case .thrown(let error) = verdict else { return .auth(.sessionExpired) }
        return error
    }()

    private static func grouped(_ blocks: [String: String]) -> String {
        let domains = blocks.sorted { $0.key < $1.key }.map { "\"\($0.key)\":\($0.value)" }.joined(separator: ",")
        return #"{"success":true,"data":{"domains":{"# + domains + "}}}"
    }

    /// Les routes unitaires répondent toujours ; `blocks` est ce que la réponse groupée porte.
    private func makeRig(blocks: [String: String] = DeviceSettingsReaderTests.served) throws -> Rig {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "DeviceSettingsReaderTests.\(UUID().uuidString)"))
        let api = MockAPIClient()
        api.stubWire(Self.together, json: Self.grouped(blocks))
        for (domain, path) in Self.unitPaths {
            let data = try XCTUnwrap(Self.served[domain])
            api.stubWire(path, json: #"{"success":true,"data":"# + data + "}")
        }
        let gate = Gate()
        let clock = Clock()
        let reader = DeviceSettingsReader(
            api: api,
            capabilities: GatewayCapabilityMemory(defaults: defaults, now: { clock.now }),
            origin: { "https://gate.test" },
            pause: { await gate.pass() }
        )
        return Rig(api: api, gate: gate, clock: clock, reader: reader)
    }

    /// Les onze sections de « Ce que je partage avec mes proches » s'ouvrent dans la même image. `gathers: false` quand la
    /// passerelle est déjà connue pour ne pas grouper : personne n'attend alors personne.
    private func openScreen(_ rig: Rig, gathers: Bool = true) async -> Screen {
        let api = rig.api
        let reader = rig.reader
        if !gathers { await rig.gate.release() }
        async let activity = try? await DailyActivityService(api: api, deviceSettings: reader).consentSettings()
        async let battery = try? await BatteryService(api: api, deviceSettings: reader).emitterSettings()
        async let call = try? await PhoneCallService(api: api, deviceSettings: reader).emitterSettings()
        async let callAvailability = try? await CallAvailabilityService(api: api, deviceSettings: reader).mine()
        async let fall = try? await FallDetectionService(api: api, deviceSettings: reader).consentSettings()
        async let motion = try? await MotionService(api: api, deviceSettings: reader).emitterSettings()
        async let reachability = try? await PhoneReachabilityService(api: api, deviceSettings: reader).emitterSettings()
        async let sleep = try? await SleepService(api: api, deviceSettings: reader).consentSettings()
        async let timeZone = try? await LocalTimeService(api: api, deviceSettings: reader).emitterSettings()
        async let unwell = try? await UnwellService(api: api, deviceSettings: reader).consentSettings()
        async let wellness = try? await InactivityCheckService(api: api, deviceSettings: reader).settings()
        if gathers {
            await rig.everyoneAsked(Self.unitPaths.count)
            await rig.gate.open()
        }
        return await Screen(
            activity: activity, battery: battery, call: call, callAvailability: callAvailability, fall: fall, motion: motion,
            reachability: reachability, sleep: sleep, timeZone: timeZone, unwell: unwell, wellness: wellness
        )
    }

    private func assertShowsEverySetting(_ screen: Screen, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(screen.activity?.isConsented, true, file: file, line: line)
        XCTAssertEqual(screen.battery, BatteryEmitterSettings(sharingEnabled: false), file: file, line: line)
        XCTAssertEqual(screen.call, PhoneCallEmitterSettings(sharingEnabled: true), file: file, line: line)
        XCTAssertEqual(screen.callAvailability?.until, WireDate.date(from: "2026-10-31T13:00:00.000Z"), file: file, line: line)
        XCTAssertEqual(screen.fall?.isConsented, true, file: file, line: line)
        XCTAssertEqual(screen.motion, MotionEmitterSettings(sharingEnabled: true), file: file, line: line)
        XCTAssertEqual(screen.reachability, PhoneReachabilityEmitterSettings(sharingEnabled: true), file: file, line: line)
        XCTAssertEqual(screen.sleep?.isConsented, true, file: file, line: line)
        XCTAssertEqual(screen.timeZone, LocalTimeEmitterSettings(sharingEnabled: true), file: file, line: line)
        XCTAssertEqual(screen.unwell?.isConsented, true, file: file, line: line)
        XCTAssertEqual(screen.wellness, InactivityCheckSettings(delay: .twentyFourHours), file: file, line: line)
    }

    // MARK: - Une réponse par ouverture

    func test_read_settingsAskedTogether_leaveInOneRequest_andEachServiceReceivesItsBlock() async throws {
        let rig = try makeRig()

        let screen = await openScreen(rig)

        XCTAssertEqual(rig.requested, [Self.together])
        XCTAssertEqual(rig.api.lastRequest?.method, "GET")
        XCTAssertEqual(rig.api.lastRequest?.queryItems, [URLQueryItem(
            name: "domains",
            value: "activity,battery,call,call-availability,fall,motion,reachability,sleep,time-zone,unwell,wellness"
        )])
        assertShowsEverySetting(screen)
    }

    func test_read_aSettingAskedAlone_readsItsOwnRoute() async throws {
        let rig = try makeRig()
        let battery = BatteryService(api: rig.api, deviceSettings: rig.reader)

        async let settings = battery.emitterSettings()
        await rig.everyoneAsked(1)
        await rig.gate.open()
        let shown = try await settings

        XCTAssertEqual(rig.requested, ["/me/device/battery/settings"])
        XCTAssertFalse(shown.sharingEnabled)
    }

    // MARK: - Aucune fraîcheur perdue

    /// Un accord retiré sur un autre appareil : aucun événement ne l'annonce, la réouverture doit le voir.
    func test_read_reopeningTheScreen_readsAgain() async throws {
        let withdrawn = Self.served.merging(
            ["sleep": #"{"consentedAt":null,"consentVersion":null,"currentVersion":"2026-11-30"}"#], uniquingKeysWith: { $1 }
        )
        let rig = try makeRig()
        rig.api.stubWireSequence(Self.together, jsons: [Self.grouped(Self.served), Self.grouped(withdrawn)])

        let first = await openScreen(rig)
        let second = await openScreen(rig)

        XCTAssertEqual(rig.requested, [Self.together, Self.together])
        XCTAssertEqual(first.sleep?.isConsented, true)
        XCTAssertEqual(second.sleep?.isConsented, false)
    }

    func test_read_askedWhileAReadingIsInFlight_neverReceivesTheAnswerThatLeftBefore() async throws {
        let rig = try makeRig()
        let flight = Gate()
        let together = Self.together
        rig.api.beforeResponse = { endpoint, _ in
            if endpoint == together { await flight.pass() }
        }
        let api = rig.api
        let reader = rig.reader
        async let sleep = SleepService(api: api, deviceSettings: reader).consentSettings()
        async let firstBattery = BatteryService(api: api, deviceSettings: reader).emitterSettings()
        await rig.everyoneAsked(2)
        await rig.gate.open()
        await rig.expect("la réponse commune en vol") { await flight.arrivals == 1 }

        api.stubWire("/me/device/battery/settings", json: #"{"success":true,"data":{"sharingEnabled":true}}"#)
        async let secondBattery = BatteryService(api: api, deviceSettings: reader).emitterSettings()
        await rig.everyoneAsked(1)
        await rig.gate.open()
        await rig.expect("la relecture partie sans attendre la réponse en vol") {
            rig.requested.contains("/me/device/battery/settings")
        }
        await flight.release()
        let after = try await secondBattery
        let before = try await firstBattery
        let consent = try await sleep

        XCTAssertTrue(after.sharingEnabled)
        XCTAssertFalse(before.sharingEnabled)
        XCTAssertTrue(consent.isConsented)
        XCTAssertEqual(rig.requested, [Self.together, "/me/device/battery/settings"])
    }

    // MARK: - Un bloc absent n'est pas « éteint »

    func test_read_missingNullOrUnreadableBlocks_readTheirUnitRoutes_andOnlyTheirs() async throws {
        let partial = Self.served
            .filter { $0.key != "sleep" }
            .merging(["motion": "null", "fall": #"{"consentedAt":null}"#], uniquingKeysWith: { $1 })
        let rig = try makeRig(blocks: partial)

        let screen = await openScreen(rig)

        XCTAssertEqual(rig.requested.first, Self.together)
        XCTAssertEqual(rig.requested.dropFirst().sorted(),
                       ["/me/device/motion/settings", "/me/device/sleep/settings", "/me/health/fall/settings"])
        assertShowsEverySetting(screen)
    }

    func test_read_aMissingBlockWhoseRouteFailsToo_showsNoValue_neverOff() async throws {
        let rig = try makeRig(blocks: Self.served.filter { $0.key != "sleep" && $0.key != "motion" })
        rig.api.stubError("/me/device/sleep/settings", error: MeeshyError.server(statusCode: 500, message: "panne"))
        rig.api.stubError("/me/device/motion/settings", error: MeeshyError.server(statusCode: 429, message: "Trop de requetes"))

        let screen = await openScreen(rig)

        XCTAssertNil(screen.sleep)
        XCTAssertNil(screen.motion)
        XCTAssertEqual(screen.battery, BatteryEmitterSettings(sharingEnabled: false))
        XCTAssertEqual(screen.unwell?.isConsented, true)
    }

    /// L'autre sens de la même règle : « pas dispo », « jamais » et un accord retiré sont des RÉPONSES. Elles se montrent
    /// coupées sans relire leur route, où les routes unitaires du banc les diraient allumées.
    func test_read_settingsServedOff_areShownOff_withoutReadingTheirUnitRoutes() async throws {
        let off = Self.served.merging([
            "call-availability": #"{"available":false,"since":null,"availableUntil":null}"#,
            "sleep": #"{"consentedAt":null,"consentVersion":null,"currentVersion":"2026-11-30"}"#,
            "wellness": #"{"delayHours":null}"#,
        ], uniquingKeysWith: { $1 })
        let rig = try makeRig(blocks: off)

        let screen = await openScreen(rig)

        XCTAssertEqual(rig.requested, [Self.together])
        XCTAssertNil(screen.callAvailability)
        XCTAssertEqual(screen.sleep?.isConsented, false)
        XCTAssertEqual(screen.wellness, InactivityCheckSettings(delay: .off))
    }

    func test_read_anAnswerWithoutAnyBlock_readsEveryUnitRoute() async throws {
        let rig = try makeRig()
        rig.api.stubWire(Self.together, json: #"{"success":true,"data":{}}"#)

        let screen = await openScreen(rig)

        XCTAssertEqual(rig.requested.dropFirst().sorted(), Self.unitPaths.values.sorted())
        assertShowsEverySetting(screen)
    }

    // MARK: - Une passerelle plus ancienne (production du 2026-12-24)

    func test_read_anOlderGateway_readsEveryUnitRoute_andIsNotAskedAgain() async throws {
        let rig = try makeRig()
        rig.api.stubError(Self.together, error: Self.olderGateway)

        let first = await openScreen(rig)

        XCTAssertEqual(rig.requested.first, Self.together)
        XCTAssertEqual(rig.requested.dropFirst().sorted(), Self.unitPaths.values.sorted())
        assertShowsEverySetting(first)

        let second = await openScreen(rig, gathers: false)

        XCTAssertEqual(rig.requested.filter { $0 == Self.together }.count, 1, "l'absence apprise ne se redemande pas")
        XCTAssertEqual(rig.requested.count, 1 + 2 * Self.unitPaths.count)
        XCTAssertEqual(second, first)
    }

    func test_read_anUpgradedGateway_isAskedAgainLater() async throws {
        let rig = try makeRig()
        rig.api.errorForRequest = { $0.endpoint == Self.together ? Self.olderGateway : nil }
        _ = await openScreen(rig)
        let beforeTheUpgrade = rig.requested.count
        rig.api.errorForRequest = nil
        rig.clock.advance(GatewayCapabilityMemory.absenceLifetime + 1)

        let screen = await openScreen(rig)

        XCTAssertEqual(Array(rig.requested.dropFirst(beforeTheUpgrade)), [Self.together])
        assertShowsEverySetting(screen)
    }

    // MARK: - Une panne n'est pas une ancienne passerelle

    /// Un 200 illisible en entier sort d'`APIClient` en statut 0, jamais en `DecodingError` : le double, lui, rendrait
    /// l'erreur brute.
    func test_read_aBrokenOrUnreadableGroupedAnswer_fallsBackThisTimeOnly() async throws {
        let unreadable = APIFailureMapping.normalize(
            DecodingError.valueNotFound(DeviceSettingsSnapshot.self, .init(codingPath: [], debugDescription: "data: null"))
        )
        let failures: [any Error] = [MeeshyError.server(statusCode: 500, message: "panne"), unreadable]
        for failure in failures {
            let rig = try makeRig()
            rig.api.stubError(Self.together, error: failure)

            let first = await openScreen(rig)
            _ = await openScreen(rig)

            assertShowsEverySetting(first)
            XCTAssertEqual(rig.requested.filter { $0 == Self.together }.count, 2, "\(failure)")
        }
    }

    func test_read_offlineLimitedOrUnavailable_showsNoValue_withoutFloodingTheUnitRoutes() async throws {
        let failures: [MeeshyError] = [
            .network(.noConnection),
            .server(statusCode: 429, message: "Trop de requetes"),
            .server(statusCode: 503, message: "Erreur serveur"),
        ]
        for failure in failures {
            let rig = try makeRig()
            rig.api.stubError(Self.together, error: failure)

            let screen = await openScreen(rig)

            XCTAssertEqual(rig.requested, [Self.together], "\(failure)")
            XCTAssertNil(screen.battery, "\(failure)")
            XCTAssertNil(screen.sleep, "\(failure)")
            XCTAssertNil(screen.wellness, "\(failure)")
        }
    }

    // MARK: - Le câblage livré

    /// Des lecteurs séparés ne se joindraient jamais : l'app relirait onze routes sans qu'aucun autre témoin ne le voie.
    func test_shared_everyServiceReadsThroughTheSameReader() {
        let readers = [
            BatteryService.shared.deviceSettings, CallAvailabilityService.shared.deviceSettings,
            DailyActivityService.shared.deviceSettings, FallDetectionService.shared.deviceSettings,
            InactivityCheckService.shared.deviceSettings, LocalTimeService.shared.deviceSettings,
            MotionService.shared.deviceSettings, PhoneCallService.shared.deviceSettings,
            PhoneReachabilityService.shared.deviceSettings, SleepService.shared.deviceSettings,
            UnwellService.shared.deviceSettings,
        ]
        XCTAssertEqual(readers.count, DeviceSettingsDomain.allCases.count)
        XCTAssertTrue(readers.allSatisfy { $0 === DeviceSettingsReader.shared })
    }
}
