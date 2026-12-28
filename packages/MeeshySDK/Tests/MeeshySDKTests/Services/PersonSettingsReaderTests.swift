import XCTest
@testable import MeeshySDK

/// Mes réglages pour une personne en une réponse (#26646) : combien de requêtes quand les rangées de sa fiche s'ouvrent
/// ensemble, et le repli sur les routes unitaires, qui ne fait jamais passer un réglage absent pour un réglage coupé.
///
/// Les charges sont celles que la passerelle rend (`GET /relations/:userId/settings`, avec et sans `include`), relevées
/// telles quelles, décodées par le décodeur d'`APIClient` dans le type que chaque SERVICE demande.
final class PersonSettingsReaderTests: XCTestCase {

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
        let reader: PersonSettingsReader

        var requested: [String] { api.requests.map(\.endpoint) }
        var includes: [String?] { api.requests.map { $0.queryItems?.first { $0.name == "include" }?.value } }

        func everyoneAsked(
            _ count: Int, of userId: String = PersonSettingsReaderTests.peer, file: StaticString = #filePath, line: UInt = #line
        ) async {
            await expect("\(count) lecteurs joints à la rafale", file: file, line: line) {
                await reader.asked(of: userId).count >= count
            }
        }

        /// Bornée : une régression rougit le témoin en disant ce qui manque, et relâche la rafale — elle ne le suspend jamais.
        func expect(
            _ what: String, file: StaticString = #filePath, line: UInt = #line, _ isMet: () async -> Bool
        ) async {
            let deadline = Date().addingTimeInterval(5)
            while await !isMet() {
                guard Date() < deadline else {
                    await gate.release()
                    return XCTFail("jamais vu : \(what)", file: file, line: line)
                }
                await Task.yield()
            }
        }
    }

    /// Ce que la fiche a pour chaque rangée ; `nil` : aucune valeur, donc aucun interrupteur (jamais « éteint »).
    private struct Sheet: Equatable {
        let base: RelationPersonSettings?
        let activity: DailyActivityPersonSettings?
        let battery: BatteryPersonSettings?
        let callAvailability: CallAvailabilityPersonSettings?
        let fall: FallPersonSettings?
        let inactivity: InactivityPersonSettings?
        let motion: MotionPersonSettings?
        let phoneCall: PhoneCallPersonSettings?
        let phoneReachability: PhoneReachabilityPersonSettings?
        let sleep: SleepPersonSettings?
        let unwell: UnwellPersonSettings?
    }

    private static let peer = "507f1f77bcf86cd799439022"
    private static let other = "507f1f77bcf86cd799439033"
    private static let everyDomain = "activity,battery,call-availability,fall,inactivity,motion,phone-call,phone-reachability,sleep,unwell"

    private static func together(_ userId: String = peer) -> String { "/relations/\(userId)/settings" }

    private static func unitPath(_ domain: String, of userId: String = peer) -> String {
        "/relations/\(userId)/\(domain)/settings"
    }

    private static let base = """
    "userId":"\(peer)","bringBlocked":false,"talkieBlocked":true,"togetherBlocked":false,"bloodLocationMuted":false,\
    "listeningCategoryShared":true,"newsNotify":true,"listeningTitleShared":false,"locationShared":false,\
    "locationHistoryShared":false,"proximityShared":false,"lockedByLevel":true,"bloodBundleAccepted":true,"ritualSharesLocked":true
    """

    private static func lockable(_ fields: String) -> String {
        #"{"lockedByLevel":true,"bloodBundleAccepted":true,"userId":"\#(peer)",\#(fields)}"#
    }

    private static let served: [String: String] = [
        "activity": lockable(#""shared":true"#),
        "battery": lockable(#""shared":true,"receive":"critical""#),
        "call-availability": #"{"userId":"\#(peer)","shared":true}"#,
        "fall": lockable(#""shared":true"#),
        "inactivity": lockable(#""shared":true"#),
        "motion": lockable(#""shared":true"#),
        "phone-call": lockable(#""shared":true"#),
        "phone-reachability": lockable(#""shared":true"#),
        "sleep": lockable(#""shared":true"#),
        "unwell": lockable(#""shared":true"#),
    ]

    private static func grouped(_ blocks: [String: String]) -> String {
        let domains = blocks.sorted { $0.key < $1.key }.map { "\"\($0.key)\":\($0.value)" }.joined(separator: ",")
        return #"{"success":true,"data":{\#(base),"accessLevel":"BLOOD","domains":{\#(domains)}}}"#
    }

    /// Une passerelle d'avant `include` (production du 2026-12-24) : elle ignore la question et sert ses réglages, en 200.
    private static let olderAnswer = #"{"success":true,"data":{\#(base)}}"#

    /// Les routes unitaires répondent toujours ; `blocks` est ce que la réponse groupée porte.
    private func makeRig(blocks: [String: String] = PersonSettingsReaderTests.served) throws -> Rig {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "PersonSettingsReaderTests.\(UUID().uuidString)"))
        let api = MockAPIClient()
        for userId in [Self.peer, Self.other] {
            api.stubWire(Self.together(userId), json: Self.grouped(blocks))
            for (domain, data) in Self.served {
                api.stubWire(Self.unitPath(domain, of: userId), json: #"{"success":true,"data":\#(data)}"#)
            }
        }
        let gate = Gate()
        let clock = Clock()
        let reader = PersonSettingsReader(
            api: api,
            capabilities: GatewayCapabilityMemory(defaults: defaults, now: { clock.now }),
            origin: { "https://gate.test" },
            pause: { await gate.pass() }
        )
        return Rig(api: api, gate: gate, clock: clock, reader: reader)
    }

    /// Les rangées de la fiche d'un Sang s'ouvrent dans la même image. `gathers: false` quand la passerelle est déjà connue
    /// pour ne pas grouper : personne n'attend alors personne.
    private func openSheet(_ rig: Rig, gathers: Bool = true) async -> Sheet {
        let api = rig.api
        let reader = rig.reader
        let peer = Self.peer
        if !gathers { await rig.gate.release() }
        async let base = try? await BringService(api: api, personReader: reader).personSettings(userId: peer)
        async let activity = try? await DailyActivityService(api: api, personReader: reader).personSettings(userId: peer)
        async let battery = try? await BatteryService(api: api, personReader: reader).personSettings(userId: peer)
        async let callAvailability = try? await CallAvailabilityService(api: api, personReader: reader).personSettings(userId: peer)
        async let fall = try? await FallDetectionService(api: api, personReader: reader).personSettings(userId: peer)
        async let inactivity = try? await InactivityCheckService(api: api, personReader: reader).personSettings(userId: peer)
        async let motion = try? await MotionService(api: api, personReader: reader).personSettings(userId: peer)
        async let phoneCall = try? await PhoneCallService(api: api, personReader: reader).personSettings(userId: peer)
        async let reachability = try? await PhoneReachabilityService(api: api, personReader: reader).personSettings(userId: peer)
        async let sleep = try? await SleepService(api: api, personReader: reader).personSettings(userId: peer)
        async let unwell = try? await UnwellService(api: api, personReader: reader).personSettings(userId: peer)
        if gathers {
            await rig.everyoneAsked(Self.served.count + 1)
            await rig.gate.open()
        }
        return await Sheet(
            base: base, activity: activity, battery: battery, callAvailability: callAvailability, fall: fall,
            inactivity: inactivity, motion: motion, phoneCall: phoneCall, phoneReachability: reachability, sleep: sleep,
            unwell: unwell
        )
    }

    private func assertShowsTheBaseSettings(_ sheet: Sheet, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(sheet.base?.talkieBlocked, true, file: file, line: line)
        XCTAssertEqual(sheet.base?.listeningCategoryShared, true, file: file, line: line)
        XCTAssertEqual(sheet.base?.newsNotify, true, file: file, line: line)
        XCTAssertEqual(sheet.base?.bloodLock, RelationBloodLock(lockedByLevel: true, ritualSharesLocked: true), file: file, line: line)
    }

    private func assertShowsEverySetting(_ sheet: Sheet, file: StaticString = #filePath, line: UInt = #line) {
        assertShowsTheBaseSettings(sheet, file: file, line: line)
        XCTAssertEqual(sheet, Sheet(
            base: sheet.base,
            activity: DailyActivityPersonSettings(userId: Self.peer, isShared: true, lockedByLevel: true),
            battery: BatteryPersonSettings(userId: Self.peer, isShared: true, receive: .critical, lockedByLevel: true),
            callAvailability: CallAvailabilityPersonSettings(userId: Self.peer, isShared: true),
            fall: FallPersonSettings(userId: Self.peer, isShared: true, lockedByLevel: true),
            inactivity: InactivityPersonSettings(userId: Self.peer, isShared: true, lockedByLevel: true),
            motion: MotionPersonSettings(userId: Self.peer, isShared: true, lockedByLevel: true),
            phoneCall: PhoneCallPersonSettings(userId: Self.peer, isShared: true, lockedByLevel: true),
            phoneReachability: PhoneReachabilityPersonSettings(userId: Self.peer, isShared: true, lockedByLevel: true),
            sleep: SleepPersonSettings(userId: Self.peer, isShared: true),
            unwell: UnwellPersonSettings(userId: Self.peer, isShared: true, lockedByLevel: true)
        ), file: file, line: line)
    }

    // MARK: - Une réponse par ouverture

    func test_personSettings_askedTogether_leaveInOneRequest_andEachServiceReceivesItsBlock() async throws {
        let rig = try makeRig()

        let sheet = await openSheet(rig)

        XCTAssertEqual(rig.requested, [Self.together()])
        XCTAssertEqual(rig.api.lastRequest?.method, "GET")
        XCTAssertEqual(rig.api.lastRequest?.queryItems, [URLQueryItem(name: "include", value: Self.everyDomain)])
        assertShowsEverySetting(sheet)
    }

    func test_personSettings_aDomainAskedAlone_readsItsOwnRoute() async throws {
        let rig = try makeRig()
        let battery = BatteryService(api: rig.api, personReader: rig.reader)

        async let settings = battery.personSettings(userId: Self.peer)
        await rig.everyoneAsked(1)
        await rig.gate.open()
        let shown = try await settings

        XCTAssertEqual(rig.requested, [Self.unitPath("battery")])
        XCTAssertEqual(shown.receive, .critical)
    }

    /// La fiche d'un lien : le verrou et chaque interrupteur lisaient la même route, chacun de leur côté.
    func test_personSettings_baseAskedByEveryone_leavesOnce_withoutInclude() async throws {
        let rig = try makeRig()
        rig.api.stubWire(Self.together(), json: Self.olderAnswer)
        let bring = BringService(api: rig.api, personReader: rig.reader)
        let peer = Self.peer

        async let lock = bring.personSettings(userId: peer)
        async let talkie = bring.personSettings(userId: peer)
        async let listening = bring.personSettings(userId: peer)
        await rig.everyoneAsked(3)
        await rig.gate.open()
        let shown = try await [lock, talkie, listening]

        XCTAssertEqual(rig.requested, [Self.together()])
        XCTAssertEqual(rig.includes, [nil])
        XCTAssertTrue(shown.allSatisfy { $0.talkieBlocked && $0.bloodLock.isLocked })
    }

    func test_personSettings_theBaseAndOneDomain_leaveTogether() async throws {
        let rig = try makeRig(blocks: Self.served.filter { $0.key == "sleep" })
        let bring = BringService(api: rig.api, personReader: rig.reader)
        let sleep = SleepService(api: rig.api, personReader: rig.reader)
        let peer = Self.peer

        async let base = bring.personSettings(userId: peer)
        async let night = sleep.personSettings(userId: peer)
        await rig.everyoneAsked(2)
        await rig.gate.open()
        let shown = try await (base, night)

        XCTAssertEqual(rig.requested, [Self.together()])
        XCTAssertEqual(rig.includes, ["sleep"])
        XCTAssertTrue(shown.0.talkieBlocked)
        XCTAssertTrue(shown.1.isShared)
    }

    func test_personSettings_ofTwoPeople_neverShareAnAnswer() async throws {
        let rig = try makeRig()
        let theirSleep = #"{"userId":"\#(Self.other)","shared":false}"#
        rig.api.stubWire(Self.together(Self.other), json: Self.grouped(["sleep": theirSleep]))
        let bring = BringService(api: rig.api, personReader: rig.reader)
        let sleep = SleepService(api: rig.api, personReader: rig.reader)
        let peer = Self.peer
        let other = Self.other

        async let myBase = bring.personSettings(userId: peer)
        async let theirBase = bring.personSettings(userId: other)
        async let mine = sleep.personSettings(userId: peer)
        async let theirs = sleep.personSettings(userId: other)
        await rig.everyoneAsked(2, of: peer)
        await rig.everyoneAsked(2, of: other)
        await rig.gate.release()
        let shown = try await (mine, theirs)
        _ = try await (myBase, theirBase)

        XCTAssertEqual(shown.0, SleepPersonSettings(userId: peer, isShared: true))
        XCTAssertEqual(shown.1, SleepPersonSettings(userId: other, isShared: false))
        XCTAssertEqual(rig.requested.sorted(), [Self.together(peer), Self.together(other)])
        XCTAssertEqual(rig.includes, ["sleep", "sleep"])
    }

    // MARK: - Aucune fraîcheur perdue

    /// Un partage retiré depuis un autre appareil : aucun événement ne l'annonce, la réouverture doit le voir.
    func test_personSettings_reopeningTheSheet_readsAgain() async throws {
        let withdrawn = Self.served.merging(["sleep": Self.lockable(#""shared":false"#)], uniquingKeysWith: { $1 })
        let rig = try makeRig()
        rig.api.stubWireSequence(Self.together(), jsons: [Self.grouped(Self.served), Self.grouped(withdrawn)])

        let first = await openSheet(rig)
        let second = await openSheet(rig)

        XCTAssertEqual(rig.requested, [Self.together(), Self.together()])
        XCTAssertEqual(first.sleep?.isShared, true)
        XCTAssertEqual(second.sleep?.isShared, false)
    }

    // MARK: - Un bloc absent n'est pas « éteint »

    func test_personSettings_missingNullOrUnreadableBlocks_readTheirUnitRoutes_andOnlyTheirs() async throws {
        let partial = Self.served
            .filter { $0.key != "sleep" }
            .merging(["motion": "null", "fall": #"{"shared":true}"#], uniquingKeysWith: { $1 })
        let rig = try makeRig(blocks: partial)

        let sheet = await openSheet(rig)

        XCTAssertEqual(rig.requested.first, Self.together())
        XCTAssertEqual(rig.requested.dropFirst().sorted(), ["fall", "motion", "sleep"].map { Self.unitPath($0) })
        assertShowsEverySetting(sheet)
    }

    func test_personSettings_aMissingBlockWhoseRouteFailsToo_showsNoValue_neverOff() async throws {
        let rig = try makeRig(blocks: Self.served.filter { $0.key != "sleep" && $0.key != "motion" })
        rig.api.stubError(Self.unitPath("sleep"), error: MeeshyError.server(statusCode: 500, message: "panne"))
        rig.api.stubError(Self.unitPath("motion"), error: MeeshyError.server(statusCode: 429, message: "Trop de requetes"))

        let sheet = await openSheet(rig)

        XCTAssertNil(sheet.sleep)
        XCTAssertNil(sheet.motion)
        XCTAssertEqual(sheet.battery?.isShared, true)
        assertShowsTheBaseSettings(sheet)
    }

    /// L'autre sens de la même règle : un partage coupé est une RÉPONSE. Il se montre coupé sans relire sa route, où les
    /// routes unitaires du banc le diraient allumé.
    func test_personSettings_servedOff_areShownOff_withoutReadingTheirUnitRoutes() async throws {
        let off = Self.served.merging([
            "battery": #"{"userId":"\#(Self.peer)","shared":false,"receive":"none"}"#,
            "call-availability": #"{"userId":"\#(Self.peer)","shared":false}"#,
        ], uniquingKeysWith: { $1 })
        let rig = try makeRig(blocks: off)

        let sheet = await openSheet(rig)

        XCTAssertEqual(rig.requested, [Self.together()])
        XCTAssertEqual(sheet.battery?.isShared, false)
        XCTAssertEqual(sheet.battery?.receive, BatteryReceiveMode.none)
        XCTAssertEqual(sheet.callAvailability?.isShared, false)
    }

    /// `domains` présent mais vide : la passerelle sait grouper, elle n'a rien pu servir cette fois. Elle se redemande.
    func test_personSettings_anAnswerWithoutAnyBlock_readsEveryUnitRoute_andIsAskedAgain() async throws {
        for domains in ["{}", "null"] {
            let rig = try makeRig()
            rig.api.stubWire(Self.together(), json: #"{"success":true,"data":{\#(Self.base),"domains":\#(domains)}}"#)

            let sheet = await openSheet(rig)
            _ = await openSheet(rig)

            XCTAssertEqual(rig.requested.filter { $0 != Self.together() }.count, 2 * Self.served.count, domains)
            XCTAssertEqual(rig.requested.filter { $0 == Self.together() }.count, 2, domains)
            assertShowsEverySetting(sheet)
        }
    }

    // MARK: - Une passerelle plus ancienne (production du 2026-12-24)

    func test_personSettings_anOlderGateway_readsEveryUnitRoute_showsTheBase_andIsNotAskedToGroupAgain() async throws {
        let rig = try makeRig()
        rig.api.stubWire(Self.together(), json: Self.olderAnswer)

        let first = await openSheet(rig)

        XCTAssertEqual(rig.requested.first, Self.together())
        XCTAssertEqual(rig.requested.dropFirst().sorted(), Self.served.keys.map { Self.unitPath($0) }.sorted(),
                       "les réglages de base viennent d'être servis : eux ne se relisent pas")
        assertShowsEverySetting(first)

        let second = await openSheet(rig, gathers: false)

        XCTAssertEqual(rig.includes.compactMap { $0 }, [Self.everyDomain], "l'absence apprise ne se redemande pas")
        XCTAssertEqual(rig.requested.count, 2 * (1 + Self.served.count))
        XCTAssertEqual(second, first)
    }

    func test_personSettings_anUpgradedGateway_isAskedToGroupAgainLater() async throws {
        let rig = try makeRig()
        rig.api.stubWireSequence(Self.together(), jsons: [Self.olderAnswer, Self.grouped(Self.served)])
        _ = await openSheet(rig)
        let beforeTheUpgrade = rig.requested.count
        rig.clock.advance(GatewayCapabilityMemory.absenceLifetime + 1)

        let sheet = await openSheet(rig)

        XCTAssertEqual(Array(rig.requested.dropFirst(beforeTheUpgrade)), [Self.together()])
        XCTAssertEqual(rig.includes.last, Self.everyDomain)
        assertShowsEverySetting(sheet)
    }

    // MARK: - Une panne n'est pas une ancienne passerelle

    /// Un 200 illisible en entier sort d'`APIClient` en statut 0, jamais en `DecodingError` : le double, lui, rendrait
    /// l'erreur brute.
    func test_personSettings_aBrokenOrUnreadableGroupedAnswer_fallsBackThisTimeOnly() async throws {
        let unreadable = APIFailureMapping.normalize(
            DecodingError.valueNotFound(PersonSettingsSnapshot.self, .init(codingPath: [], debugDescription: "data: null"))
        )
        let failures: [any Error] = [MeeshyError.server(statusCode: 500, message: "panne"), unreadable]
        for failure in failures {
            let rig = try makeRig()
            let peerPath = Self.together()
            rig.api.stubWire(peerPath, json: Self.olderAnswer)
            rig.api.errorForRequest = { $0.endpoint == peerPath && $0.queryItems != nil ? failure : nil }

            let first = await openSheet(rig)
            _ = await openSheet(rig)

            assertShowsEverySetting(first)
            XCTAssertEqual(rig.includes.compactMap { $0 }, [Self.everyDomain, Self.everyDomain], "\(failure)")
        }
    }

    func test_personSettings_offlineLimitedOrUnavailable_showNoValue_withoutFloodingTheUnitRoutes() async throws {
        let failures: [MeeshyError] = [
            .network(.noConnection),
            .server(statusCode: 429, message: "Trop de requetes"),
            .server(statusCode: 503, message: "Erreur serveur"),
        ]
        for failure in failures {
            let rig = try makeRig()
            rig.api.stubError(Self.together(), error: failure)

            let sheet = await openSheet(rig)

            XCTAssertEqual(rig.requested, [Self.together()], "\(failure)")
            XCTAssertNil(sheet.base, "\(failure)")
            XCTAssertNil(sheet.battery, "\(failure)")
            XCTAssertNil(sheet.sleep, "\(failure)")
        }
    }

    // MARK: - Les écritures ne changent pas

    func test_updatePersonSettings_everyDomain_stillPutsOnItsOwnRoute_withoutGathering() async throws {
        let rig = try makeRig()
        let api = rig.api
        let reader = rig.reader
        let peer = Self.peer
        let batteryShared = try XCTUnwrap(BatteryPersonSettingsUpdate(isShared: true))

        _ = try await DailyActivityService(api: api, personReader: reader).updatePersonSettings(userId: peer, isShared: true)
        _ = try await BatteryService(api: api, personReader: reader).updatePersonSettings(userId: peer, batteryShared)
        _ = try await CallAvailabilityService(api: api, personReader: reader).updatePersonSettings(userId: peer, isShared: true)
        _ = try await FallDetectionService(api: api, personReader: reader).updatePersonSettings(userId: peer, isShared: true)
        _ = try await InactivityCheckService(api: api, personReader: reader).updatePersonSettings(userId: peer, isShared: true)
        _ = try await MotionService(api: api, personReader: reader).updatePersonSettings(userId: peer, isShared: true)
        _ = try await PhoneCallService(api: api, personReader: reader).updatePersonSettings(userId: peer, isShared: true)
        _ = try await PhoneReachabilityService(api: api, personReader: reader).updatePersonSettings(userId: peer, isShared: true)
        _ = try await SleepService(api: api, personReader: reader).updatePersonSettings(userId: peer, isShared: true)
        _ = try await UnwellService(api: api, personReader: reader).updatePersonSettings(userId: peer, isShared: true)
        _ = try await BringService(api: api, personReader: reader).setReceptionBlocked(.talkie, userId: peer, blocked: true)

        XCTAssertEqual(rig.requested, Self.served.keys.sorted().map { Self.unitPath($0) } + [Self.together()])
        XCTAssertTrue(api.requests.allSatisfy { $0.method == "PUT" && $0.queryItems == nil })
        XCTAssertTrue(api.requests.dropLast().allSatisfy { $0.bodyJSON?["shared"] as? Bool == true })
        XCTAssertEqual(api.lastRequest?.bodyJSON?["talkieBlocked"] as? Bool, true)
    }

    // MARK: - Le câblage livré

    /// Des lecteurs séparés ne se joindraient jamais : la fiche relirait onze routes sans qu'aucun autre témoin ne le voie.
    func test_shared_everyServiceReadsThroughTheSameReader() {
        let readers = [
            BatteryService.shared.personReader, CallAvailabilityService.shared.personReader,
            DailyActivityService.shared.personReader, FallDetectionService.shared.personReader,
            InactivityCheckService.shared.personReader, MotionService.shared.personReader,
            PhoneCallService.shared.personReader, PhoneReachabilityService.shared.personReader,
            SleepService.shared.personReader, UnwellService.shared.personReader,
        ]
        XCTAssertEqual(readers.count, PersonSettingsDomain.allCases.count)
        XCTAssertTrue((readers + [BringService.shared.personReader]).allSatisfy { $0 === PersonSettingsReader.shared })
    }
}
