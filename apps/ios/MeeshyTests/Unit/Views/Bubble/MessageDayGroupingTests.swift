import XCTest
@testable import Meeshy

/// Tests de la logique pure qui transforme une liste plate de messages en
/// liste de groupes consécutifs partageant la même date locale. Cette
/// structure alimente la datasource diffable du collectionView de messages :
/// on insère un séparateur de jour entre chaque groupe.
///
/// Elle porte aussi la loi de regroupement des rangées (`isGroupHead` /
/// `isGroupTail`), dont les cas communs aux trois plateformes sont rejoués par
/// `MessageGroupingVectorTests` : ici, les témoins propres à iOS — la borne des
/// 3 minutes encadrée des deux côtés, l'écart mesuré de voisin à voisin, et la
/// comparaison en millisecondes ENTIÈRES (#25144).
@MainActor
final class MessageDayGroupingTests: XCTestCase {

    private func makeCalendar() -> Calendar {
        var cal = Calendar(identifier: .gregorian)
        cal.locale = Locale(identifier: "fr_FR")
        cal.timeZone = TimeZone(identifier: "Europe/Paris")!
        return cal
    }

    private func date(_ y: Int, _ m: Int, _ d: Int, _ h: Int = 12, _ min: Int = 0) -> Date {
        let cal = makeCalendar()
        return cal.date(from: DateComponents(year: y, month: m, day: d, hour: h, minute: min))!
    }

    // MARK: - Cas dégénérés

    func test_groupByDay_emptyInput_returnsEmpty() {
        XCTAssertTrue(MessageDayGrouping.groupByDay(dates: [], calendar: makeCalendar()).isEmpty)
    }

    func test_groupByDay_singleDate_returnsOneGroup() {
        let d = date(2026, 5, 20, 10, 0)
        let groups = MessageDayGrouping.groupByDay(dates: [d], calendar: makeCalendar())
        XCTAssertEqual(groups.count, 1)
        XCTAssertEqual(groups[0].dayStart, makeCalendar().startOfDay(for: d))
        XCTAssertEqual(groups[0].indices, [0])
    }

    // MARK: - Regroupement

    func test_groupByDay_sameDayTwoDates_returnsOneGroupTwoIndices() {
        let d1 = date(2026, 5, 20, 9, 0)
        let d2 = date(2026, 5, 20, 14, 30)
        let groups = MessageDayGrouping.groupByDay(dates: [d1, d2], calendar: makeCalendar())
        XCTAssertEqual(groups.count, 1)
        XCTAssertEqual(groups[0].indices, [0, 1])
    }

    func test_groupByDay_threeDifferentDays_returnsThreeGroups() {
        let d0 = date(2026, 5, 18, 9, 0)
        let d1 = date(2026, 5, 19, 10, 0)
        let d2 = date(2026, 5, 20, 11, 0)
        let groups = MessageDayGrouping.groupByDay(dates: [d0, d1, d2], calendar: makeCalendar())
        XCTAssertEqual(groups.count, 3)
        XCTAssertEqual(groups[0].indices, [0])
        XCTAssertEqual(groups[1].indices, [1])
        XCTAssertEqual(groups[2].indices, [2])
        XCTAssertEqual(groups[0].dayStart, makeCalendar().startOfDay(for: d0))
        XCTAssertEqual(groups[1].dayStart, makeCalendar().startOfDay(for: d1))
        XCTAssertEqual(groups[2].dayStart, makeCalendar().startOfDay(for: d2))
    }

    func test_groupByDay_mixedDays_preservesOrder() {
        // 4 messages aujourd'hui, 1 hier, 2 avant-hier — entrée chronologique.
        let dates: [Date] = [
            date(2026, 5, 18, 8, 14),   // avant-hier
            date(2026, 5, 18, 14, 22),  // avant-hier
            date(2026, 5, 19, 9, 0),    // hier
            date(2026, 5, 20, 10, 0),   // today
            date(2026, 5, 20, 10, 30),  // today
            date(2026, 5, 20, 11, 0),   // today
            date(2026, 5, 20, 11, 30),  // today
        ]
        let groups = MessageDayGrouping.groupByDay(dates: dates, calendar: makeCalendar())
        XCTAssertEqual(groups.count, 3)
        XCTAssertEqual(groups[0].indices, [0, 1])
        XCTAssertEqual(groups[1].indices, [2])
        XCTAssertEqual(groups[2].indices, [3, 4, 5, 6])
    }

    // MARK: - Frontière minuit

    func test_groupByDay_acrossMidnightBoundary_splitsGroup() {
        // 23:59 et 00:01 dans Europe/Paris sont sur deux jours calendaires
        // distincts, même si l'écart est de 2 minutes.
        let beforeMidnight = date(2026, 5, 19, 23, 59)
        let afterMidnight = date(2026, 5, 20, 0, 1)
        let groups = MessageDayGrouping.groupByDay(dates: [beforeMidnight, afterMidnight], calendar: makeCalendar())
        XCTAssertEqual(groups.count, 2)
        XCTAssertEqual(groups[0].indices, [0])
        XCTAssertEqual(groups[1].indices, [1])
    }

    // MARK: - Tête de groupe : un message système n'est pas une prise de parole

    /// L'avis d'arrivée est écrit AVEC L'ARRIVANT POUR AUTEUR
    /// (`packages/shared/utils/join-notice.ts` : « l'arrivant est l'auteur de
    /// son propre avis »). Une tête de groupe décidée sur le seul `senderId`
    /// faisait donc suivre la première vraie bulle du nouveau venu dans le
    /// groupe de sa propre annonce — et la rangée perdait ensemble son nom,
    /// son avatar et son heure.

    func test_isGroupHead_noPrevious_opensGroup() {
        XCTAssertTrue(MessageDayGrouping.isGroupHead(
            previous: nil,
            current: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19))
        ))
    }

    func test_isGroupHead_sameSenderSameDayWithinTheSilenceWindow_continuesGroup() {
        XCTAssertFalse(MessageDayGrouping.isGroupHead(
            previous: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 10)),
            current: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 10, 1)),
            calendar: makeCalendar()
        ))
    }

    func test_isGroupHead_differentSenderWithinTheSilenceWindow_opensGroup() {
        XCTAssertTrue(MessageDayGrouping.isGroupHead(
            previous: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 10)),
            current: .init(senderId: "b", isSystem: false, createdAt: date(2026, 5, 19, 10, 1)),
            calendar: makeCalendar()
        ))
    }

    func test_isGroupHead_sameSenderNextDay_opensGroup() {
        XCTAssertTrue(MessageDayGrouping.isGroupHead(
            previous: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 23, 59)),
            current: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 20, 0, 1)),
            calendar: makeCalendar()
        ))
    }

    /// Le défaut signalé : l'avis d'arrivée précède la première parole de la
    /// personne, même auteur, même jour.
    func test_isGroupHead_afterSystemNoticeFromSameAuthor_opensGroup() {
        XCTAssertTrue(MessageDayGrouping.isGroupHead(
            previous: .init(senderId: "a", isSystem: true, createdAt: date(2026, 5, 19, 10)),
            current: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 10, 1)),
            calendar: makeCalendar()
        ))
    }

    /// Réciproque : un message système ne continue jamais le groupe d'autrui.
    func test_isGroupHead_systemNoticeItself_opensGroup() {
        XCTAssertTrue(MessageDayGrouping.isGroupHead(
            previous: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 10)),
            current: .init(senderId: "a", isSystem: true, createdAt: date(2026, 5, 19, 10, 1)),
            calendar: makeCalendar()
        ))
    }

    /// Deux auteurs inconnus ne sont pas la même personne.
    func test_isGroupHead_bothSendersBlankWithinTheSilenceWindow_opensGroup() {
        XCTAssertTrue(MessageDayGrouping.isGroupHead(
            previous: .init(senderId: "", isSystem: false, createdAt: date(2026, 5, 19, 10)),
            current: .init(senderId: "", isSystem: false, createdAt: date(2026, 5, 19, 10, 1)),
            calendar: makeCalendar()
        ))
    }

    // MARK: - Queue de groupe : c'est le DERNIER message qui porte l'identité

    /// En mode Bulles, `showIdentityBar` s'accroche à `isLastInGroup` : dans
    /// une suite du même auteur, seule la dernière bulle montre avatar et nom.
    /// La règle de continuité est la MÊME que pour la tête — les deux ne
    /// peuvent pas diverger.

    func test_isGroupTail_noNext_closesGroup() {
        XCTAssertTrue(MessageDayGrouping.isGroupTail(
            current: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19)),
            next: nil
        ))
    }

    func test_isGroupTail_sameSenderSameDayWithinTheSilenceWindow_doesNotClose() {
        XCTAssertFalse(MessageDayGrouping.isGroupTail(
            current: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 10)),
            next: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 10, 1)),
            calendar: makeCalendar()
        ))
    }

    func test_isGroupTail_differentNextSenderWithinTheSilenceWindow_closesGroup() {
        XCTAssertTrue(MessageDayGrouping.isGroupTail(
            current: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 10)),
            next: .init(senderId: "b", isSystem: false, createdAt: date(2026, 5, 19, 10, 1)),
            calendar: makeCalendar()
        ))
    }

    func test_isGroupTail_nextDay_closesGroup() {
        XCTAssertTrue(MessageDayGrouping.isGroupTail(
            current: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 23, 59)),
            next: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 20, 0, 1)),
            calendar: makeCalendar()
        ))
    }

    /// Un avis d'arrivée qui SUIT ferme le groupe : la dernière vraie bulle
    /// garde son identité au lieu de la céder au message système.
    func test_isGroupTail_nextIsSystem_closesGroup() {
        XCTAssertTrue(MessageDayGrouping.isGroupTail(
            current: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 10)),
            next: .init(senderId: "a", isSystem: true, createdAt: date(2026, 5, 19, 10, 1)),
            calendar: makeCalendar()
        ))
    }

    func test_isGroupTail_systemNoticeItself_closesGroup() {
        XCTAssertTrue(MessageDayGrouping.isGroupTail(
            current: .init(senderId: "a", isSystem: true, createdAt: date(2026, 5, 19, 10)),
            next: .init(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 10, 1)),
            calendar: makeCalendar()
        ))
    }

    func test_isGroupTail_bothSendersBlankWithinTheSilenceWindow_closesGroup() {
        XCTAssertTrue(MessageDayGrouping.isGroupTail(
            current: .init(senderId: "", isSystem: false, createdAt: date(2026, 5, 19, 10)),
            next: .init(senderId: "", isSystem: false, createdAt: date(2026, 5, 19, 10, 1)),
            calendar: makeCalendar()
        ))
    }

    /// Tête et queue partagent la même continuité : dans une suite de trois du
    /// même auteur, une minute d'écart de l'un à l'autre, seul le premier est
    /// tête et seul le dernier est queue.
    func test_headAndTail_agreeOnAThreeMessageRun() {
        let a = MessageDayGrouping.GroupCandidate(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 10))
        let b = MessageDayGrouping.GroupCandidate(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 10, 1))
        let c = MessageDayGrouping.GroupCandidate(senderId: "a", isSystem: false, createdAt: date(2026, 5, 19, 10, 2))
        let cal = makeCalendar()

        XCTAssertTrue(MessageDayGrouping.isGroupHead(previous: nil, current: a, calendar: cal))
        XCTAssertFalse(MessageDayGrouping.isGroupTail(current: a, next: b, calendar: cal))

        XCTAssertFalse(MessageDayGrouping.isGroupHead(previous: a, current: b, calendar: cal))
        XCTAssertFalse(MessageDayGrouping.isGroupTail(current: b, next: c, calendar: cal))

        XCTAssertFalse(MessageDayGrouping.isGroupHead(previous: b, current: c, calendar: cal))
        XCTAssertTrue(MessageDayGrouping.isGroupTail(current: c, next: nil, calendar: cal))
    }

    // MARK: - Un silence de 3 minutes rompt la suite (#25144, porteur 2026-12-20)

    /// Deux messages du MÊME auteur, le MÊME jour, écartés de `gap` secondes :
    /// la seule variable est l'écart, donc seule la fenêtre peut rompre.
    private func pair(
        gap: TimeInterval
    ) -> (earlier: MessageDayGrouping.GroupCandidate, later: MessageDayGrouping.GroupCandidate) {
        let start = date(2026, 5, 19, 10)
        return (
            .init(senderId: "a", isSystem: false, createdAt: start),
            .init(senderId: "a", isSystem: false, createdAt: start.addingTimeInterval(gap))
        )
    }

    private func opensARun(afterGap gap: TimeInterval) -> Bool {
        let (earlier, later) = pair(gap: gap)
        return MessageDayGrouping.isGroupHead(previous: earlier, current: later, calendar: makeCalendar())
    }

    private func closesARun(beforeGap gap: TimeInterval) -> Bool {
        let (earlier, later) = pair(gap: gap)
        return MessageDayGrouping.isGroupTail(current: earlier, next: later, calendar: makeCalendar())
    }

    /// Les têtes et les queues d'une suite de messages du même auteur, posés
    /// `offsets` secondes après 10 h.
    private func headsAndTails(ofRunAt offsets: [TimeInterval]) -> (heads: [Bool], tails: [Bool]) {
        let start = date(2026, 5, 19, 10)
        let run = offsets.map {
            MessageDayGrouping.GroupCandidate(senderId: "a", isSystem: false, createdAt: start.addingTimeInterval($0))
        }
        let calendar = makeCalendar()
        let heads = run.indices.map {
            MessageDayGrouping.isGroupHead(previous: $0 > 0 ? run[$0 - 1] : nil, current: run[$0], calendar: calendar)
        }
        let tails = run.indices.map {
            MessageDayGrouping.isGroupTail(current: run[$0], next: $0 + 1 < run.count ? run[$0 + 1] : nil, calendar: calendar)
        }
        return (heads, tails)
    }

    func test_silenceWindow_isThreeMinutes() {
        XCTAssertEqual(MessageDayGrouping.silenceWindow, 3 * 60)
    }

    func test_isGroupHead_justUnderTheSilenceWindow_continuesGroup() {
        XCTAssertFalse(opensARun(afterGap: 179.999))
    }

    /// La borne est EXCLUE : à 180 000 ms pile, la suite se rompt.
    func test_isGroupHead_exactlyTheSilenceWindow_opensGroup() {
        XCTAssertTrue(opensARun(afterGap: 180))
    }

    func test_isGroupHead_justOverTheSilenceWindow_opensGroup() {
        XCTAssertTrue(opensARun(afterGap: 180.001))
    }

    func test_isGroupHead_sameSenderSameDaySixHoursApart_opensGroup() {
        XCTAssertTrue(opensARun(afterGap: 6 * 3600))
    }

    /// Une horloge d'appareil en avance range le message suivant AVANT le
    /// précédent : l'écart est négatif, et un écart négatif ne rompt pas.
    func test_isGroupHead_clockAheadOfThePreviousMessage_continuesGroup() {
        XCTAssertFalse(opensARun(afterGap: -5))
    }

    /// `Date` porte des fractions de seconde. Un écart de 179,9999999 s est
    /// 180 000 ms une fois arrondi à la milliseconde : il rompt. Comparé en
    /// secondes flottantes, il aurait tenu la suite que la loi rompt.
    func test_isGroupHead_gapOfAFloatingPointHairBelowTheBound_opensGroup() {
        XCTAssertTrue(opensARun(afterGap: 180 - 1e-7))
    }

    func test_isGroupHead_gapOfAFloatingPointHairAboveTheBound_opensGroup() {
        XCTAssertTrue(opensARun(afterGap: 180 + 1e-7))
    }

    /// Tête et queue lisent la MÊME continuité : à chaque écart, le message
    /// qui ouvre une suite est celui que la précédente ferme.
    func test_isGroupTail_followsTheSameBoundAsTheHead() {
        let gaps: [TimeInterval] = [-5, 0, 30, 179.999, 180, 180.001, 6 * 3600]

        for gap in gaps {
            XCTAssertEqual(
                closesARun(beforeGap: gap), opensARun(afterGap: gap),
                "écart de \(gap) s : la tête et la queue ne lisent plus la même borne"
            )
        }
    }

    /// La fenêtre se mesure du message PRÉCÉDENT au suivant, jamais depuis la
    /// tête : cinq messages à 150 s les uns des autres couvrent dix minutes et
    /// restent UNE suite.
    func test_run_windowIsMeasuredFromTheNeighbour_notFromTheHead() {
        let run = headsAndTails(ofRunAt: [0, 150, 300, 450, 600])

        XCTAssertEqual(run.heads, [true, false, false, false, false])
        XCTAssertEqual(run.tails, [false, false, false, false, true])
    }

    /// Un silence au milieu d'une rafale ouvre une seconde suite, et ferme la
    /// première.
    func test_run_aSilenceInTheMiddleOpensASecondRun() {
        let run = headsAndTails(ofRunAt: [0, 60, 120, 300, 360])

        XCTAssertEqual(run.heads, [true, false, false, true, false])
        XCTAssertEqual(run.tails, [false, false, true, false, true])
    }

    /// Le prédicat que la Rivière partage : la fenêtre en millisecondes
    /// entières, borne exclue, écart négatif toléré.
    func test_isWithinSilenceWindow_comparesWholeMilliseconds() {
        XCTAssertTrue(MessageDayGrouping.isWithinSilenceWindow(gapMilliseconds: 0))
        XCTAssertTrue(MessageDayGrouping.isWithinSilenceWindow(gapMilliseconds: 179_999))
        XCTAssertFalse(MessageDayGrouping.isWithinSilenceWindow(gapMilliseconds: 180_000))
        XCTAssertFalse(MessageDayGrouping.isWithinSilenceWindow(gapMilliseconds: 180_001))
        XCTAssertTrue(MessageDayGrouping.isWithinSilenceWindow(gapMilliseconds: -5_000))
        XCTAssertTrue(MessageDayGrouping.isWithinSilenceWindow(gapMilliseconds: 179_999.4))
        XCTAssertFalse(MessageDayGrouping.isWithinSilenceWindow(gapMilliseconds: 179_999.6))
    }
}
