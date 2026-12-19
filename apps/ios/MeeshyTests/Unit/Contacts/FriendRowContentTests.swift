import XCTest
import Combine
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// La ligne d'un ami, en valeurs (vue Amis v2, #22468) : la flamme d'amitié, la ligne de détail, ce que VoiceOver en
/// dit, la place de l'orbite d'écoute ; la flamme à tenir du bouton Amis ; « Demander un relevé » ne s'écrit plus.
/// Chaque règle se vérifie sans vue : un élément ne paraît que si sa donnée est servie.
@MainActor
final class FriendRowContentTests: XCTestCase {

    // MARK: - Fabriques

    private static let today = "2026-10-02"

    private var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }

    private func noon(_ day: Int) -> Date {
        utc.date(from: DateComponents(year: 2026, month: 10, day: day, hour: 12))!
    }

    private func engagement(_ conversationId: String = "c1", streak: Int, day: String?, total: Int = 40) -> ConversationEngagementSnapshot {
        ConversationEngagementSnapshot(conversationId: conversationId, totalPoints: total, todayPoints: 3,
                                       streakDays: streak, day: day)
    }

    private func distance(expiresIn seconds: TimeInterval, at now: Date) -> BloodDistanceState {
        BloodDistanceState(userId: "ami", distance: BloodDistanceValue(meters: 3_200, bucket: .km),
                           measuredAt: now.addingTimeInterval(-60), expiresAt: now.addingTimeInterval(seconds))
    }

    private let listening = AvatarListening(glyph: "music.note", text: "Nina Simone", spoken: "En ce moment : Nina Simone")

    private func battery(at now: Date) -> BatteryReaderState {
        BatteryReaderState(userId: "ami", phase: .low, level: 12, charging: false, lowPower: false, measuredAt: now)
    }

    private func engagementStore() -> ConversationEngagementStore {
        ConversationEngagementStore(
            updates: PassthroughSubject<ConversationEngagementSnapshot, Never>().eraseToAnyPublisher(),
            authentication: CurrentValueSubject<Bool, Never>(true).eraseToAnyPublisher(),
            calendar: utc,
            fetch: { _ in throw URLError(.notConnectedToInternet) }
        )
    }

    // MARK: - A4 · La flamme d'amitié

    func test_flame_showsOnlyARunningStreak() {
        XCTAssertNil(FriendRowFlame.days(nil), "sans conversation directe connue, aucune flamme")
        XCTAssertNil(FriendRowFlame.days(engagement(streak: 0, day: Self.today)), "série éteinte : aucune flamme")
        XCTAssertEqual(FriendRowFlame.days(engagement(streak: 12, day: Self.today)), 12)
    }

    func test_flame_isSpokenWithItsDays() {
        let spoken = FriendRowFlame.spoken(days: 12)
        XCTAssertTrue(spoken.contains(ConversationEngagementPill.streakDaysText(12)), spoken)
    }

    /// La flamme se lit dans la conversation DIRECTE, relue au jour du lecteur : hier, elle tient encore ; avant-hier,
    /// elle s'est éteinte.
    func test_flameDirectory_readsTheDirectConversationStreak_projectedOnTheReadersDay() {
        let directory = FriendFlameDirectory(entries: [
            "ami": FriendFlameDirectory.Entry(conversationId: "c1", seed: engagement(streak: 4, day: "2026-10-01")),
        ], store: engagementStore())
        XCTAssertEqual(FriendRowFlame.days(directory.snapshot(for: "ami", at: noon(2))), 4)
        XCTAssertNil(FriendRowFlame.days(directory.snapshot(for: "ami", at: noon(3))))
        XCTAssertNil(directory.snapshot(for: "inconnu", at: noon(2)), "aucune conversation : aucune flamme")
    }

    /// Une requête par ligne ? Non : une lecture du cache de la liste, la conversation directe la plus récente de
    /// chaque personne ; un groupe ne porte pas la flamme d'un ami.
    func test_flameDirectory_keepsTheMostRecentDirectConversationOfEachPerson() {
        var recent = MeeshyConversation(id: "c1", identifier: "c1", type: .direct, participantUserId: "ami")
        recent.viewerEngagement = engagement("c1", streak: 5, day: Self.today)
        let older = MeeshyConversation(id: "c0", identifier: "c0", type: .direct, participantUserId: "ami")
        let group = MeeshyConversation(id: "g1", identifier: "g1", type: .group, participantUserId: "bob")
        let anonymous = MeeshyConversation(id: "c9", identifier: "c9", type: .direct, participantUserId: "")

        let entries = FriendFlameDirectory.entries(from: [recent, older, group, anonymous])

        XCTAssertEqual(entries, ["ami": FriendFlameDirectory.Entry(conversationId: "c1", seed: recent.viewerEngagement)])
    }

    // MARK: - A6 · La ligne de détail

    func test_detail_saysTheCircleThenTheLastSeen_onlyWhenNotOnline() {
        let now = noon(2)
        let seen = now.addingTimeInterval(-720)
        XCTAssertEqual(FriendRowDetail.parts(circle: .close, distance: nil, presence: .online, lastActiveAt: seen, at: now),
                       [.circle(.close)], "en ligne : le point vert le dit, pas de « Vu il y a »")
        XCTAssertEqual(FriendRowDetail.parts(circle: .close, distance: nil, presence: .away, lastActiveAt: seen, at: now),
                       [.circle(.close), .lastSeen(seen)])
        XCTAssertEqual(FriendRowDetail.parts(circle: nil, distance: nil, presence: .offline, lastActiveAt: seen, at: now),
                       [.lastSeen(seen)])
        XCTAssertEqual(FriendRowDetail.parts(circle: nil, distance: nil, presence: .offline, lastActiveAt: nil, at: now), [],
                       "rien de servi : pas de ligne de détail")
    }

    func test_detail_hidesThePublicLevel() {
        XCTAssertEqual(FriendRowDetail.parts(circle: .public, distance: nil, presence: .online, lastActiveAt: nil, at: noon(2)), [])
    }

    func test_detail_saysTheDistance_onlyForABloodWhoSharesIt_untilItExpires() {
        let now = noon(2)
        let shared = distance(expiresIn: 600, at: now)
        XCTAssertEqual(FriendRowDetail.parts(circle: .blood, distance: shared, presence: .online, lastActiveAt: nil, at: now),
                       [.circle(.blood), .distance(shared.distance)])
        XCTAssertEqual(FriendRowDetail.parts(circle: .close, distance: shared, presence: .online, lastActiveAt: nil, at: now),
                       [.circle(.close)], "un Proche ne montre aucune distance")
        XCTAssertEqual(FriendRowDetail.parts(circle: .blood, distance: distance(expiresIn: -1, at: now), presence: .online,
                                             lastActiveAt: nil, at: now),
                       [.circle(.blood)], "passé `expiresAt`, la distance s'efface")
    }

    func test_detail_ordersCircleThenDistanceThenLastSeen() {
        let now = noon(2)
        let seen = now.addingTimeInterval(-3_600)
        let shared = distance(expiresIn: 600, at: now)
        XCTAssertEqual(FriendRowDetail.parts(circle: .blood, distance: shared, presence: .offline, lastActiveAt: seen, at: now),
                       [.circle(.blood), .distance(shared.distance), .lastSeen(seen)])
    }

    // MARK: - #24049 · Ce que la ligne de détail ÉCRIT

    /// Le cercle ne s'écrit pas à côté de l'avatar qui le porte : il reste dans ce que VoiceOver dit.
    func test_shown_dropsTheCircle_keepsDistanceThenLastSeen() {
        let now = noon(2)
        let seen = now.addingTimeInterval(-3_600)
        let shared = distance(expiresIn: 600, at: now)
        let parts = FriendRowDetail.parts(circle: .blood, distance: shared, presence: .offline, lastActiveAt: seen, at: now)

        XCTAssertEqual(FriendRowDetail.shown(parts), [.distance(shared.distance), .lastSeen(seen)])
        XCTAssertEqual(FriendRowDetail.shown([.circle(.close)]), [], "un cercle seul : aucune ligne de détail")
    }

    func test_shown_theCircleStaysSpoken() {
        let parts = FriendRowDetail.parts(circle: .close, distance: nil, presence: .online, lastActiveAt: nil, at: noon(2))
        let label = FriendRowSpeech.label(name: "Awa", username: "awa", presence: .online, detail: parts, flameDays: nil,
                                          battery: nil, listening: nil)

        XCTAssertTrue(FriendRowDetail.shown(parts).isEmpty)
        XCTAssertTrue(label.contains(AvatarCircleBadge.spoken(.close)), label)
    }

    /// « (horloge) il y a 2 h » : l'horloge remplace « Vu », que VoiceOver dit toujours.
    func test_lastSeen_isWrittenWithoutItsVerb_andSpokenWithIt() {
        let seen = Date().addingTimeInterval(-2 * 3_600)
        let shown = FriendRowDetail.lastSeenShown(seen)
        let spoken = FriendRowDetail.lastSeenText(seen)

        XCTAssertEqual(shown, seen.relativeTimeString.lowercased())
        XCTAssertTrue(spoken.contains(shown), spoken)
        XCTAssertGreaterThan(spoken.count, shown.count, "la phrase dite porte le verbe")
        XCTAssertEqual(FriendRowDetailLine.lastSeenSymbol, "clock")
    }

    /// « (flèche) 3,2 km » : le glyphe dit « à », la phrase reste à VoiceOver.
    func test_distance_isWrittenBare_andSpokenAsASentence() throws {
        let fr = Locale(identifier: "fr_FR")
        let value = BloodDistanceValue(meters: 3_200, bucket: .km)

        XCTAssertEqual(BloodDistanceWording.figure(value, locale: fr),
                       BloodDistanceDisplay.figure(of: value, spelledOut: false, locale: fr))
        XCTAssertEqual(BloodDistanceWording.figure(BloodDistanceValue(meters: 0, bucket: .near), locale: fr),
                       String(localized: "bloodDistance.near", defaultValue: "tout près", bundle: .main))
        XCTAssertNotEqual(BloodDistanceWording.figure(value, locale: fr), BloodDistanceWording.line(value, locale: fr))
        let row = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Contacts/FriendRowLive.swift"))
        XCTAssertTrue(row.contains("Text(BloodDistanceWording.figure(value))"))
    }

    // MARK: - A9 · Ce que VoiceOver dit de la ligne

    func test_speech_saysOnlyWhatTheRowShows() {
        let now = noon(2)
        let bare = FriendRowSpeech.label(name: "Awa", username: "awa", presence: .online, detail: [], flameDays: nil,
                                         battery: nil, listening: nil)
        XCTAssertEqual(bare, ["Awa", "@awa", String(localized: "contacts.list.online.lower", defaultValue: "en ligne", bundle: .main)]
            .joined(separator: ", "))
        XCTAssertFalse(bare.contains(listening.spoken))
        XCTAssertFalse(bare.contains(FriendRowFlame.spoken(days: 12)))
        XCTAssertFalse(bare.contains(BatteryAnnouncementWording.spoken(battery(at: now))))
    }

    func test_speech_saysNameCirclePresenceFlameDistanceBatteryListening_inThatOrder() {
        let now = noon(2)
        let shared = distance(expiresIn: 600, at: now)
        let detail = FriendRowDetail.parts(circle: .blood, distance: shared, presence: .online, lastActiveAt: nil, at: now)
        let state = battery(at: now)
        let label = FriendRowSpeech.label(name: "Awa", username: "awa", presence: .online, detail: detail, flameDays: 12,
                                          battery: state, listening: listening)
        let expected = [
            "Awa",
            "@awa",
            AvatarCircleBadge.spoken(.blood),
            String(localized: "contacts.list.online.lower", defaultValue: "en ligne", bundle: .main),
            FriendRowFlame.spoken(days: 12),
            BloodDistanceWording.line(shared.distance),
            BatteryAnnouncementWording.spoken(state),
            listening.spoken,
        ]
        XCTAssertEqual(label, expected.joined(separator: ", "))
    }

    func test_speech_saysAwayThenLastSeen() {
        let seen = noon(2).addingTimeInterval(-600)
        let detail = FriendRowDetail.parts(circle: nil, distance: nil, presence: .away, lastActiveAt: seen, at: noon(2))
        let label = FriendRowSpeech.label(name: "Awa", username: "awa", presence: .away, detail: detail, flameDays: nil,
                                          battery: nil, listening: nil)
        XCTAssertEqual(label, ["Awa", "@awa", PresenceState.away.localizedLabel, FriendRowDetail.lastSeenText(seen)]
            .joined(separator: ", "))
    }

    // MARK: - A3 · La place de l'orbite

    /// L'orbite déborde de l'avatar jusqu'au haut de ses lettres : ni le nom, ni le bord, ni la ligne voisine ne la
    /// coupent ; le nom ne bouge pas quand elle paraît.
    func test_layout_leavesRoomForTheListeningOrbit() {
        let size = FriendRowLayout.avatarSize
        XCTAssertEqual(size, 44)
        let reach = FriendRowLayout.orbitReach(avatarSize: size)
        let orbit = AvatarBadgeLayout(footprint: size)
        XCTAssertEqual(reach, orbit.orbitReach)
        XCTAssertEqual(reach, orbit.orbitRadius + orbit.orbitFontSize / 2 - size / 2, accuracy: 0.001)
        XCTAssertGreaterThan(reach, 0)
        XCTAssertGreaterThanOrEqual(FriendRowLayout.identityGap(avatarSize: size), reach + MeeshySpacing.xs)
        XCTAssertGreaterThanOrEqual(FriendRowLayout.identityGap(avatarSize: size), MeeshySpacing.mdPlus)
        XCTAssertGreaterThanOrEqual(FriendRowLayout.leadingInset, reach)
        XCTAssertGreaterThanOrEqual(FriendRowLayout.verticalPadding(isListening: true, avatarSize: size), reach)
        XCTAssertEqual(FriendRowLayout.verticalPadding(isListening: false, avatarSize: size), MeeshySpacing.md,
                       "sans écoute, la ligne garde sa hauteur")
    }

    // MARK: - A7 · « En ligne » ne s'écrit plus

    func test_friendRow_noLongerWritesOnline() throws {
        let tab = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Contacts/ContactsListTab.swift"))
        XCTAssertFalse(tab.contains("\"contacts.list.online\""), "le point vert dit « en ligne », VoiceOver le lit")
        XCTAssertNil(try catalogEntry("contacts.list.online"), "la clé morte quitte le catalogue")
    }

    // MARK: - Catalogue

    /// B3 : « Demander un relevé » ne s'écrit plus nulle part. `dev` a remplacé l'action par « Tu as la charge ? »
    /// (la demande visible, mon niveau joint) : la clé du relevé quitte le catalogue, et l'action qui la remplace est
    /// traduite dans toutes les langues.
    func test_batteryAction_noLongerSaysRequestAReading_inAnyLanguage() throws {
        XCTAssertNil(try catalogEntry("battery.pull.action"), "le relevé retiré quitte le catalogue")
        XCTAssertEqual(try catalogValue("battery.ask.action", "fr"), "Tu as la charge ?")
        let old = ["ar": "طلب قراءة", "de": "Messung anfordern", "en": "Request a reading", "es": "Pedir una lectura",
                   "fr": "Demander un relevé", "it": "Chiedi una lettura", "pt-BR": "Pedir uma leitura"]
        for (language, before) in old {
            let value = try catalogValue("battery.ask.action", language)
            XCTAssertFalse(value.isEmpty, language)
            XCTAssertNotEqual(value, before, language)
        }
        let row = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Battery/ProfileBatteryRow.swift"))
        XCTAssertFalse(row.contains("Demander un relevé"))
    }

    func test_newKeys_areTranslatedInEveryLanguage_withTheirPlaceholder() throws {
        XCTAssertEqual(try catalogValue("friends.row.flame.a11y", "fr"), "Flamme de %@")
        XCTAssertNil(try catalogEntry("friends.header.flame.a11y"), "la flamme à tenir a quitté le bouton Amis (#22736)")
        for language in Self.languages {
            XCTAssertTrue(try catalogValue("friends.row.flame.a11y", language).contains("%@"), language)
        }
    }

    private static let languages = ["ar", "de", "en", "es", "fr", "it", "pt-BR"]

    private func catalog() throws -> [String: Any] {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Localizable.xcstrings")
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        return try XCTUnwrap(json["strings"] as? [String: Any])
    }

    private func catalogEntry(_ key: String) throws -> [String: Any]? {
        try catalog()[key] as? [String: Any]
    }

    private func catalogValue(_ key: String, _ locale: String) throws -> String {
        let entry = try XCTUnwrap(try catalogEntry(key), key)
        let unit = try XCTUnwrap(((entry["localizations"] as? [String: Any])?[locale] as? [String: Any])?["stringUnit"] as? [String: Any])
        return try XCTUnwrap(unit["value"] as? String)
    }
}
