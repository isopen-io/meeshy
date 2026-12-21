import Combine
import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// La fiche d'une personne sur la carte unifiée (#21325, vues A2 à A4 et E2, E3) : ce qu'elle dit et ce qu'elle offre
/// ne dépasse jamais ce qui est SERVI ni ce que la loi d'accès ouvre au cercle.
@MainActor
final class UnifiedMapPersonCardModelTests: XCTestCase {

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)
    private let me = UnifiedMapPoint(latitude: 48.85, longitude: 2.35)

    private func pin(_ id: String = "awa", circle: RelationLevel?, precision: SharedLocationPrecision = .exact,
                     latitude: Double = 48.86, motion: SharedLocationMotion? = nil,
                     arrival: SharedLocationArrival? = nil) -> SharedLocationPin {
        SharedLocationPin(id: id, latitude: latitude, longitude: 2.35, radiusMeters: 25, precision: precision,
                          name: "Nom \(id)", initials: "N", presence: nil, deadline: t0.addingTimeInterval(3600),
                          circle: circle, updatedAt: t0, motion: motion, arrival: arrival)
    }

    private func battery(_ level: Int = 34, measuredAt: Date? = nil) -> BatteryReaderState {
        BatteryReaderState(userId: "awa", phase: .low, level: level, charging: false, lowPower: false,
                           measuredAt: measuredAt ?? t0)
    }

    private let music = AvatarListening(glyph: "music.note", text: "Musique", spoken: "écoute de la musique")

    private func card(_ pin: SharedLocationPin, me: UnifiedMapPoint? = UnifiedMapPoint(latitude: 48.85, longitude: 2.35),
                      isOffline: Bool = false, served: UnifiedMapCardServed = UnifiedMapCardServed()) -> UnifiedMapPersonCardModel {
        UnifiedMapPersonCardModel.make(pin: pin, place: "Bastille", me: me, isOffline: isOffline, served: served)
    }

    // MARK: - Ce qui est servi, sous la loi d'accès

    func test_make_closeCircleWithServedBattery_showsBattery() {
        let model = card(pin(circle: .close), served: UnifiedMapCardServed(battery: battery()))

        XCTAssertEqual(model.shownBattery(now: t0)?.level, 34)
    }

    func test_make_closeCircleWithoutReading_showsNoBattery() {
        let model = card(pin(circle: .close))

        XCTAssertNil(model.shownBattery(now: t0), "un cercle qui ouvre la batterie n'en invente pas le relevé")
    }

    func test_make_friendCircleWithCachedSignals_showsNeitherBatteryNorListening() {
        let model = card(pin(circle: .friend), served: UnifiedMapCardServed(battery: battery(), listening: music))

        XCTAssertNil(model.shownBattery(now: t0))
        XCTAssertNil(model.listening, "une écoute restée en cache ne se montre pas sous le cercle qui l'ouvre")
    }

    func test_make_unservedCircleWithCachedSignals_showsNothingOfThem() {
        let model = card(pin(circle: nil), served: UnifiedMapCardServed(battery: battery(), listening: music))

        XCTAssertNil(model.shownBattery(now: t0))
        XCTAssertNil(model.listening)
    }

    func test_make_bloodCircleWithServedListening_showsItAsServed() {
        let model = card(pin(circle: .blood), served: UnifiedMapCardServed(listening: music))

        XCTAssertEqual(model.listening, music)
    }

    func test_shownBattery_expiredReading_isHidden() {
        let old = battery(measuredAt: t0.addingTimeInterval(-BatteryContract.stateTtl - 60))
        let model = card(pin(circle: .blood), served: UnifiedMapCardServed(battery: old))

        XCTAssertNil(model.shownBattery(now: t0))
    }

    // MARK: - La distance

    func test_make_exactShare_distanceIsExact() {
        let model = card(pin(circle: .friend))

        guard case .exact = model.distance else { return XCTFail("attendu exact, obtenu \(model.distance)") }
    }

    func test_make_neighborhoodPrecision_distanceIsApproximate() {
        let model = card(pin(circle: .friend, precision: .neighborhood))

        guard case .approximate = model.distance else { return XCTFail("attendu « à environ », obtenu \(model.distance)") }
    }

    func test_make_noOwnPosition_distanceUnknownAndInvitesMyPosition() {
        let model = card(pin(circle: .friend), me: nil)

        XCTAssertEqual(model.distance, .unknown)
        XCTAssertTrue(model.invitesMyPosition)
    }

    // MARK: - L'épure de la fiche (#24045)

    private let french = Locale(identifier: "fr_FR")

    func test_whereAndWhen_namedPlace_saysThePlaceThenTheAgeAlone() {
        let model = card(pin(circle: .friend))
        let now = t0.addingTimeInterval(11 * 60)

        XCTAssertEqual(UnifiedMapPeopleCopy.whereAndWhen(model, now: now),
                       "Bastille · \(ProfileWhereStamp.minutesAgo(11).text(now: now))")
    }

    func test_whereAndWhen_noNamedPlace_saysTheAgeAlone_neverThePrecisionWord() {
        let model = UnifiedMapPersonCardModel.make(pin: pin(circle: .friend, precision: .neighborhood), place: nil, me: me,
                                                   isOffline: false, served: UnifiedMapCardServed())

        XCTAssertEqual(UnifiedMapPeopleCopy.whereAndWhen(model, now: t0.addingTimeInterval(20)),
                       ProfileWhereStamp.justNow.text(now: t0))
    }

    /// Un Sang garde sa position au serveur : son dernier relevé se date en jour et heure (#25070).
    func test_whereAndWhen_aBloodReadingOlderThanAnHour_saysTheDayAndTime() {
        let model = card(pin(circle: .blood))
        let now = t0.addingTimeInterval(26 * 3_600)

        XCTAssertEqual(UnifiedMapPeopleCopy.whereAndWhen(model, now: now),
                       "Bastille · \(LocationDayTime.text(t0, now: now))")
    }

    func test_whereAndWhen_aBloodReadingOfMinutes_keepsTheRelativeAge() {
        let model = card(pin(circle: .blood))
        let now = t0.addingTimeInterval(11 * 60)

        XCTAssertEqual(UnifiedMapPeopleCopy.whereAndWhen(model, now: now),
                       "Bastille · \(ProfileWhereStamp.minutesAgo(11).text(now: now))")
    }

    func test_whereAndWhen_aFriendsOldReading_neverSaysTheDayAndTime() {
        let model = card(pin(circle: .friend))
        let now = t0.addingTimeInterval(26 * 3_600)

        XCTAssertNotEqual(UnifiedMapPeopleCopy.whereAndWhen(model, now: now),
                          "Bastille · \(LocationDayTime.text(t0, now: now))")
    }

    func test_knownAge_bloodSaysTheDayAndTime_othersTheRelativeAge() {
        let now = t0.addingTimeInterval(26 * 3_600)

        XCTAssertEqual(UnifiedMapKnownCopy.age(at: t0, now: now, isBlood: true), LocationDayTime.text(t0, now: now))
        XCTAssertEqual(UnifiedMapKnownCopy.age(at: t0, now: now, isBlood: false), LocationKnownAge.text(since: t0, now: now))
    }

    func test_whereAndWhen_neverSaysTheLiveSentence() {
        let model = card(pin(circle: .friend))
        let now = t0.addingTimeInterval(12)
        let live = LocationMapCopy.freshness(SharedLocationFreshness(updatedAt: t0, now: now))

        XCTAssertFalse(UnifiedMapPeopleCopy.whereAndWhen(model, now: now)?.contains(live) ?? true)
    }

    func test_distance_isTheBareDistance_forExactAndBlurredShares() throws {
        let exact = card(pin(circle: .friend))
        let blurred = card(pin(circle: .friend, precision: .neighborhood))
        guard case let .exact(meters, _) = exact.distance, case let .approximate(blurredMeters) = blurred.distance else {
            return XCTFail("attendu une distance exacte et une distance floue")
        }

        XCTAssertEqual(UnifiedMapPeopleCopy.distance(exact, locale: french), LocationMapCopy.distance(meters, locale: french))
        XCTAssertEqual(UnifiedMapPeopleCopy.distance(blurred, locale: french),
                       LocationMapCopy.distance(blurredMeters, locale: french))
    }

    func test_distance_withoutMyPosition_saysNothing() {
        XCTAssertNil(UnifiedMapPeopleCopy.distance(card(pin(circle: .friend), me: nil), locale: french))
    }

    func test_directionsLabel_saysTheGestureThenTheDistance() {
        XCTAssertEqual(UnifiedMapPeopleCopy.directionsLabel("2 km"), "\(LocationMapCopy.directions), 2 km")
    }

    func test_spoken_keepsTheCircleThePrecisionAndTheBattery() {
        let model = UnifiedMapPersonCardModel.make(pin: pin(circle: .close, precision: .neighborhood), place: nil, me: me,
                                                   isOffline: false, served: UnifiedMapCardServed(battery: battery()))

        let spoken = UnifiedMapPeopleCopy.spoken(model, now: t0, locale: french)

        XCTAssertTrue(spoken.contains(CircleLevelNames.title(of: .close)), "le cercle quitte l'écran, pas le lecteur d'écran")
        XCTAssertTrue(spoken.contains(LocationMapCopy.precisionWord(.neighborhood)))
        XCTAssertTrue(spoken.contains(BloodLocationCopy.battery(level: 34)))
    }

    func test_make_destination_isTheServedPosition() {
        let model = card(pin(circle: .friend, latitude: 48.87))

        XCTAssertEqual(model.destination, DirectionsDestination(latitude: 48.87, longitude: 2.35, name: "Nom awa"))
    }

    func test_directions_withADistance_liveOnTheDistanceButton_notBehindMore() {
        XCTAssertFalse(card(pin(circle: .friend)).directionsBehindMore)
    }

    /// La flèche d'itinéraire est un bouton du bas, à côté d'Appeler, Écrire, Talkie et Bring (#24114).
    func test_buttons_withADistance_leadWithDirections_thenTheActions() {
        let model = card(pin(circle: .close))

        XCTAssertEqual(model.buttons, [.directions, .action(.call), .action(.write), .action(.talkie), .action(.bring)])
    }

    func test_buttons_withoutMyPosition_inviteToAuthorizeItInTheSamePlace() {
        let model = card(pin(circle: .friend), me: nil)

        XCTAssertFalse(model.buttons.contains(.directions), "sans distance, l'itinéraire reste derrière ⋯")
        XCTAssertEqual(model.buttons.first, .authorizeDistance)
    }

    func test_directions_withoutMyPosition_stayReachableBehindMore() {
        let model = card(pin(circle: .friend), me: nil)

        XCTAssertTrue(model.directionsBehindMore, "sans distance affichée, l'itinéraire garde un chemin")
        XCTAssertTrue(model.hasMore)
    }

    // MARK: - Le déplacement

    func test_shownMotion_freshFix_showsServedMotion() {
        let model = card(pin(circle: .friend, motion: .walking))

        XCTAssertEqual(model.shownMotion(now: t0.addingTimeInterval(60)), .walking)
    }

    func test_shownMotion_fixOlderThanFiveMinutes_hidesMotion() {
        let model = card(pin(circle: .friend, motion: .walking))

        XCTAssertNil(model.shownMotion(now: t0.addingTimeInterval(SharedLocationMotion.freshFor + 1)))
    }

    func test_shownMotion_stationary_isNotDrawn() {
        let model = card(pin(circle: .friend, motion: .stationary))

        XCTAssertNil(model.shownMotion(now: t0))
    }

    // MARK: - L'heure d'arrivée (#24806, iso web #24711)

    private func arrival(inSeconds seconds: TimeInterval, meters: Int = 2400) throws -> SharedLocationArrival {
        try XCTUnwrap(SharedLocationArrival(arrivesAt: t0.addingTimeInterval(seconds), remainingMeters: meters))
    }

    func test_lineSignals_servedArrival_followsTheRemainingTime() throws {
        let model = card(pin(circle: .close, motion: .automotive, arrival: try arrival(inSeconds: 12 * 60)))
        let window = try XCTUnwrap(model.remaining(now: t0))

        XCTAssertEqual(model.lineSignals(now: t0),
                       [.remaining(window), .arrival(SharedLocationShownArrival(minutes: 12, meters: 2400)), .motion(.automotive)])
    }

    func test_shownArrival_fixOlderThanFiveMinutes_saysNothing() throws {
        let model = card(pin(circle: .close, arrival: try arrival(inSeconds: 30 * 60)))

        XCTAssertNil(model.shownArrival(now: t0.addingTimeInterval(SharedLocationArrival.freshFor)),
                     "une position de cinq minutes ne confirme plus l'heure qu'elle porte")
    }

    func test_shownArrival_pastArrival_saysArrivingNeverANegativeTime() throws {
        let model = card(pin(circle: .close, arrival: try arrival(inSeconds: -90, meters: 30)))

        XCTAssertEqual(model.shownArrival(now: t0), SharedLocationShownArrival(minutes: 0, meters: 30))
    }

    func test_spoken_servedArrival_readsTheWholeSentence() throws {
        let french = Locale(identifier: "fr_FR")
        let model = card(pin(circle: .close, arrival: try arrival(inSeconds: 12 * 60)))
        let sentence = LocationMapCopy.arrival(SharedLocationShownArrival(minutes: 12, meters: 2400), locale: french)

        XCTAssertTrue(UnifiedMapPeopleCopy.spoken(model, now: t0, locale: french).contains(sentence))
        XCTAssertTrue(sentence.contains(LocationMapCopy.minutesShort(12)))
    }

    func test_pinLabel_servedArrival_isSpokenOnThePin() throws {
        let french = Locale(identifier: "fr_FR")
        let served = pin(circle: .close, arrival: try arrival(inSeconds: 12 * 60))
        let sentence = LocationMapCopy.arrival(SharedLocationShownArrival(minutes: 12, meters: 2400), locale: french)

        XCTAssertTrue(LocationMapPinsLayer.label(of: served, now: t0, locale: french).hasSuffix(sentence))
        XCTAssertFalse(LocationMapPinsLayer.label(of: pin(circle: .close), now: t0, locale: french).contains(sentence))
    }

    // MARK: - Les actions

    func test_make_friendCircle_offersCallWriteBringWithoutTalkie() {
        let model = card(pin(circle: .friend))

        XCTAssertEqual(model.actions, [.call, .write, .bring])
    }

    func test_make_closeCircle_offersTheFourActions() {
        let model = card(pin(circle: .close))

        XCTAssertEqual(model.actions, [.call, .write, .talkie, .bring])
    }

    func test_make_unservedCircle_offersOnlyCallAndWrite() {
        let model = card(pin(circle: nil))

        XCTAssertEqual(model.actions, [.call, .write])
    }

    func test_make_offline_onlyWriteOffered() {
        let model = card(pin(circle: .blood), isOffline: true)

        XCTAssertEqual(model.actions, [.write])
    }

    func test_make_talkieOffer_matchesThePinLongHoldForEveryCircle() {
        let circles: [RelationLevel?] = [nil] + RelationLevel.allCases.map { Optional($0) }

        circles.forEach { circle in
            XCTAssertEqual(card(pin(circle: circle)).actions.contains(.talkie), TalkieLongHold.offers(circle: circle),
                           "fiche et épingle ouvrent le talkie au même cercle : \(String(describing: circle))")
        }
    }

    func test_split_actionOutsideTheVisibleLaw_goesBehindMore() {
        let split = UnifiedMapPersonCardModel.split([.call, .write, .talkie, .bring], visible: [.write, .talkie])

        XCTAssertEqual(split.visible, [.write, .talkie])
        XCTAssertEqual(split.more, [.call, .bring])
    }

    // MARK: - Derrière ⋯

    func test_make_friendCircle_overflowHoldsShareMineAskWhereAndBothChecks() {
        let model = card(pin(circle: .friend))

        XCTAssertEqual(model.overflow, [.shareMine, .askWhere, .askWellbeing, .askCall])
    }

    func test_make_askExtendOffered_overflowHoldsIt() {
        let model = card(pin(circle: .friend), served: UnifiedMapCardServed(canAskExtend: true))

        XCTAssertEqual(model.overflow, [.shareMine, .askExtend, .askWhere, .askWellbeing, .askCall])
    }

    // MARK: - « Tu vas bien ? » et « Dispo pour un appel ? » (#25269)

    func test_make_checks_offeredFromFriend_neverOfflineNorWithoutCircle() {
        XCTAssertTrue(card(pin(circle: .blood)).overflow.contains(.askWellbeing))
        XCTAssertTrue(card(pin(circle: .blood)).overflow.contains(.askCall))
        XCTAssertFalse(card(pin(circle: nil)).overflow.contains(.askWellbeing), "sans cercle servi, rien")
        XCTAssertFalse(card(pin(circle: nil)).overflow.contains(.askCall), "sans cercle servi, rien")
        let offline = card(pin(circle: .friend), isOffline: true).overflow
        XCTAssertFalse(offline.contains(.askWellbeing), "une demande ne part pas hors ligne")
        XCTAssertFalse(offline.contains(.askCall), "une demande ne part pas hors ligne")
    }

    // MARK: - « Tu es où ? » (#23175)

    func test_make_whereAreYou_offeredFromFriend_neverOffline() {
        XCTAssertTrue(card(pin(circle: .friend)).overflow.contains(.askWhere), "« Tu es où ? » s'offre dès Ami")
        XCTAssertTrue(card(pin(circle: .blood)).overflow.contains(.askWhere))
        XCTAssertFalse(card(pin(circle: nil)).overflow.contains(.askWhere), "sans cercle servi, rien")
        XCTAssertFalse(card(pin(circle: .friend), isOffline: true).overflow.contains(.askWhere),
                       "une demande ne part pas hors ligne")
    }

    func test_make_withdrawMine_onlyWhenMyPositionIsThere() {
        XCTAssertFalse(card(pin(circle: .friend)).overflow.contains(.withdrawMine))
        XCTAssertEqual(card(pin(circle: .friend), served: UnifiedMapCardServed(sentMine: true)).overflow.last, .withdrawMine)
    }

    func test_make_positionSharedByDefault_overflowHasNoShareMine() {
        let model = card(pin(circle: .blood), served: UnifiedMapCardServed(sharesMineByDefault: true))

        XCTAssertFalse(model.overflow.contains(.shareMine))
    }

    func test_make_bloodCircle_overflowHasHistory() {
        XCTAssertTrue(card(pin(circle: .blood)).overflow.contains(.history))
        XCTAssertFalse(card(pin(circle: .close)).overflow.contains(.history))
    }

    func test_make_bloodCircle_overflowOffersBatteryPull() {
        XCTAssertTrue(card(pin(circle: .blood)).overflow.contains(.pullBattery),
                      "la planche range « relever la batterie » derrière ⋯ pour un Sang")
    }

    func test_make_belowBlood_overflowHasNoBatteryPull() {
        let circles: [RelationLevel?] = [nil, .friend, .close]

        circles.forEach { circle in
            XCTAssertFalse(card(pin(circle: circle)).overflow.contains(.pullBattery),
                           "le relevé à la demande n'est ouvert qu'au Sang : \(String(describing: circle))")
        }
    }

    func test_make_bloodCircleOffline_overflowDropsBatteryPull() {
        let model = card(pin(circle: .blood), isOffline: true)

        XCTAssertFalse(model.overflow.contains(.pullBattery), "une demande de relevé ne part pas hors ligne")
        XCTAssertTrue(model.overflow.contains(.history))
    }

    func test_make_offline_overflowDropsAskExtend() {
        let model = card(pin(circle: .friend), isOffline: true, served: UnifiedMapCardServed(canAskExtend: true))

        XCTAssertFalse(model.overflow.contains(.askExtend))
    }

    // MARK: - La rangée

    // MARK: - Bring épuisé est absent de la fiche, sans cadenas (#22640, loi 7)

    private func bring(available: Bool = true, remaining: Int?) -> BringAvailability {
        BringAvailability(userId: "awa", available: available, perDay: 3, remainingToday: remaining)
    }

    func test_bring_availableWithQuota_isShown() {
        XCTAssertTrue(UnifiedMapCardBring.isShown(bring(remaining: 2), isRinging: false))
    }

    func test_bring_exhausted_isAbsent() {
        XCTAssertFalse(UnifiedMapCardBring.isShown(bring(remaining: 0), isRinging: false))
    }

    func test_bring_exhaustedWhileItRings_staysToSayItRings() {
        XCTAssertTrue(UnifiedMapCardBring.isShown(bring(remaining: 0), isRinging: true))
    }

    func test_bring_notOffered_orNotRead_isAbsent() {
        XCTAssertFalse(UnifiedMapCardBring.isShown(bring(available: false, remaining: 2), isRinging: false))
        XCTAssertFalse(UnifiedMapCardBring.isShown(nil, isRinging: false))
    }

    // MARK: - Le temps restant et le trait de moi à la personne (#22643)

    func test_remaining_boundedShare_saysWhatIsLeft() throws {
        let window = try XCTUnwrap(card(pin(circle: .close)).remaining(now: t0.addingTimeInterval(18 * 60)))

        XCTAssertEqual(window.remainingMinutes, 42)
    }

    /// Le temps restant suit la date du relevé, sur la même ligne (#24114) ; le déplacement et l'écoute après lui.
    func test_lineSignals_putTheRemainingTimeFirst_thenMotion_thenListening() throws {
        let model = card(pin(circle: .blood, motion: .walking), served: UnifiedMapCardServed(listening: music))
        let window = try XCTUnwrap(model.remaining(now: t0))

        XCTAssertEqual(model.lineSignals(now: t0), [.remaining(window), .motion(.walking), .listening(music)])
    }

    func test_lineSignals_withNothingServed_isEmpty() {
        let model = card(pin(circle: .friend))

        XCTAssertEqual(model.lineSignals(now: t0.addingTimeInterval(7200)), [])
    }

    func test_remaining_shareUntilStopped_saysNothing() {
        let open = SharedLocationPin(id: "awa", latitude: 48.86, longitude: 2.35, radiusMeters: 25, precision: .exact,
                                     name: "Awa", initials: "A", presence: nil,
                                     deadline: SharedLocationShareTerm.openEndedDeadline, circle: .close, updatedAt: t0)

        XCTAssertNil(card(open).remaining(now: t0))
    }

    func test_remaining_overShare_saysNothing() {
        XCTAssertNil(card(pin(circle: .close)).remaining(now: t0.addingTimeInterval(7200)))
    }

    func test_trace_linksMeToTheChosenPerson_withItsServedDistance() throws {
        let chosen = pin(circle: .close, precision: .neighborhood, latitude: 48.87)

        let trace = try XCTUnwrap(UnifiedMapPersonTrace.make(pin: chosen, me: me))

        XCTAssertEqual(trace.from, me)
        XCTAssertEqual(trace.to, UnifiedMapPoint(latitude: 48.87, longitude: 2.35))
        guard case .approximate = trace.distance else { return XCTFail("un partage flou se dit « environ »") }
    }

    func test_trace_withoutMyPositionOrWithoutChoice_isNotDrawn() {
        XCTAssertNil(UnifiedMapPersonTrace.make(pin: pin(circle: .close), me: nil))
        XCTAssertNil(UnifiedMapPersonTrace.make(pin: nil, me: me))
    }

    func test_row_followsRailOrderAndSkipsPeopleWithoutPin() {
        let pins = [pin("a", circle: .friend), pin("b", circle: .close)]

        let row = UnifiedMapPersonCardModel.row(rail: ["b", "ghost", "a"], pins: pins, place: { _ in nil }, me: me,
                                                isOffline: false, served: { _ in UnifiedMapCardServed() })

        XCTAssertEqual(row.map(\.id), ["b", "a"])
    }

    // MARK: - Les signaux servis, en valeurs

    func test_signals_followedPerson_publishesServedBatteryAndListening() {
        let batteries = CurrentValueSubject<BatteryReaderState?, Never>(battery())
        let bands = CurrentValueSubject<AvatarListening?, Never>(music)
        let sut = UnifiedMapPeopleSignals(battery: { _ in batteries.eraseToAnyPublisher() },
                                          listening: { _ in bands.eraseToAnyPublisher() })

        sut.follow(["awa"])

        XCTAssertEqual(sut.served("awa").battery?.level, 34)
        XCTAssertEqual(sut.served("awa").listening, music)
    }

    func test_signals_personNoLongerFollowed_dropsItsValues() {
        let batteries = CurrentValueSubject<BatteryReaderState?, Never>(battery())
        let sut = UnifiedMapPeopleSignals(battery: { _ in batteries.eraseToAnyPublisher() },
                                          listening: { _ in Just<AvatarListening?>(nil).eraseToAnyPublisher() })
        sut.follow(["awa"])

        sut.follow(["leo"])

        XCTAssertNil(sut.served("awa").battery, "seules les fiches montées gardent leurs valeurs")
    }

    func test_signals_sameSetFollowedTwice_subscribesOnce() {
        var subscriptions = 0
        let sut = UnifiedMapPeopleSignals(
            battery: { _ in
                subscriptions += 1
                return Just<BatteryReaderState?>(nil).eraseToAnyPublisher()
            },
            listening: { _ in Just<AvatarListening?>(nil).eraseToAnyPublisher() })

        sut.follow(["awa"])
        sut.follow(["awa"])

        XCTAssertEqual(subscriptions, 1)
    }

    // MARK: - Les signaux de vie de la plaque (#25267)

    private func unwell(since: Date? = nil, expiresAt: Date? = nil) -> UnwellState {
        UnwellState(userId: "awa", since: since ?? t0.addingTimeInterval(-1_800),
                    expiresAt: expiresAt ?? t0.addingTimeInterval(3_600))
    }

    private func available(until: Date? = nil) -> CallAvailabilityState {
        CallAvailabilityState(userId: "awa", since: t0.addingTimeInterval(-600), until: until ?? t0.addingTimeInterval(3_600))
    }

    private func steps(_ count: Int) -> DailyActivityState {
        DailyActivityState(userId: "awa", day: "2027-01-15", steps: count, distanceMeters: nil, updatedAt: t0,
                           expiresAt: t0.addingTimeInterval(DailyActivityContract.graceAfterMidnight + 3_600))
    }

    func test_vitals_bloodWithEverythingServed_saysUnwellFirstThenCallThenStepsThenLastSeen() {
        let seen = t0.addingTimeInterval(-720)
        let vitals = UnifiedMapCardVitals(unwell: unwell(), callAvailability: available(), activity: steps(6_400),
                                          presence: UserPresence(isOnline: false, lastActiveAt: seen))
        let model = card(pin(circle: .blood), served: UnifiedMapCardServed(vitals: vitals))

        XCTAssertEqual(model.vitalSigns(now: t0), [
            .unwell(since: t0.addingTimeInterval(-1_800)),
            .callAvailable(until: t0.addingTimeInterval(3_600)),
            .steps(6_400),
            .lastSeen(seen)
        ])
    }

    func test_vitals_friendCircle_showsOnlyWhatTheFriendCircleOpens() {
        let vitals = UnifiedMapCardVitals(unwell: unwell(), callAvailability: available(), activity: steps(6_400))
        let model = card(pin(circle: .friend), served: UnifiedMapCardServed(vitals: vitals))

        XCTAssertEqual(model.vitalSigns(now: t0), [.callAvailable(until: t0.addingTimeInterval(3_600))],
                       "le malaise et les pas sont du Sang : un Ami n'en voit rien, même resté en cache")
    }

    func test_vitals_unservedCircle_showsNothing() {
        let vitals = UnifiedMapCardVitals(unwell: unwell(), callAvailability: available(), activity: steps(6_400))
        let model = card(pin(circle: nil), served: UnifiedMapCardServed(vitals: vitals))

        XCTAssertEqual(model.vitalSigns(now: t0), [])
    }

    func test_vitals_expiredStates_disappearOnTheirOwn() {
        let vitals = UnifiedMapCardVitals(unwell: unwell(expiresAt: t0.addingTimeInterval(-1)),
                                          callAvailability: available(until: t0.addingTimeInterval(-1)))
        let model = card(pin(circle: .blood), served: UnifiedMapCardServed(vitals: vitals))

        XCTAssertEqual(model.vitalSigns(now: t0), [])
    }

    func test_vitals_zeroSteps_saysNothing() {
        let model = card(pin(circle: .blood), served: UnifiedMapCardServed(vitals: UnifiedMapCardVitals(activity: steps(0))))

        XCTAssertEqual(model.vitalSigns(now: t0), [])
    }

    func test_vitals_onlinePerson_hasNoLastSeen() {
        let vitals = UnifiedMapCardVitals(presence: UserPresence(isOnline: true, lastActiveAt: t0.addingTimeInterval(-30)))
        let model = card(pin(circle: .close), served: UnifiedMapCardServed(vitals: vitals))

        XCTAssertEqual(model.vitalSigns(now: t0), [], "« vu il y a » ne double pas le point vert")
    }

    func test_vitals_presenceWithoutServedDate_hasNoLastSeen() {
        let vitals = UnifiedMapCardVitals(presence: UserPresence(isOnline: false, lastActiveAt: nil))
        let model = card(pin(circle: .friend), served: UnifiedMapCardServed(vitals: vitals))

        XCTAssertEqual(model.vitalSigns(now: t0), [],
                       "un Ami ne reçoit que « en ligne ou rien » : sans date servie, la plaque ne fabrique rien")
    }

    func test_vitalCopy_shortValuesAndFullSpokenSentences() {
        let fr = Locale(identifier: "fr_FR")
        let since = t0.addingTimeInterval(-1_800)

        XCTAssertFalse(UnifiedMapPeopleCopy.vitalShown(.unwell(since: since), now: t0, locale: fr).isEmpty)
        XCTAssertEqual(UnifiedMapPeopleCopy.vitalSpoken(.unwell(since: since), name: "Awa", now: t0, locale: fr),
                       UnwellWording.headline(unwell(), now: t0, locale: fr))
        XCTAssertTrue(UnifiedMapPeopleCopy.vitalShown(.steps(6_400), now: t0, locale: fr).contains("6"))
        XCTAssertEqual(UnifiedMapPeopleCopy.vitalSpoken(.lastSeen(t0.addingTimeInterval(-720)), name: "Awa", now: t0, locale: fr),
                       FriendRowDetail.lastSeenText(t0.addingTimeInterval(-720)))
    }

    func test_cardSpoken_saysTheVitalsAfterThePosition() {
        let vitals = UnifiedMapCardVitals(unwell: unwell())
        let model = card(pin(circle: .blood), served: UnifiedMapCardServed(vitals: vitals))

        XCTAssertTrue(UnifiedMapPeopleCopy.spoken(model, now: t0, locale: Locale(identifier: "fr_FR"))
            .contains(UnwellWording.headline(unwell(), now: t0, locale: Locale(identifier: "fr_FR"))))
    }

    func test_signals_followedPerson_publishesServedVitals() {
        let vitals = UnifiedMapCardVitals(callAvailability: available())
        let sut = UnifiedMapPeopleSignals(battery: { _ in Just<BatteryReaderState?>(nil).eraseToAnyPublisher() },
                                          listening: { _ in Just<AvatarListening?>(nil).eraseToAnyPublisher() },
                                          vitals: { _ in Just(vitals).eraseToAnyPublisher() })

        sut.follow(["awa"])

        XCTAssertEqual(sut.served("awa").vitals, vitals)
    }

    // MARK: - L'épingle (#25267)

    func test_pinAgeStamp_settledOnline_datesThePosition() {
        let pin = pin(circle: .close)
        let now = t0.addingTimeInterval(420)

        XCTAssertEqual(LocationMapPinsLayer.ageStamp(of: pin, isOffline: false, now: now),
                       ProfileWhereStamp.minutesAgo(7).text(now: now))
    }

    func test_pinAgeStamp_live_saysNothing() {
        XCTAssertNil(LocationMapPinsLayer.ageStamp(of: pin(circle: .close), isOffline: false, now: t0.addingTimeInterval(30)))
    }

    func test_pinSpoken_settled_saysTheAge() {
        XCTAssertEqual(LocationMapPinsLayer.spoken("Alice", freshness: .settled, stamp: "il y a 7 min"), "Alice · il y a 7 min")
    }
}
