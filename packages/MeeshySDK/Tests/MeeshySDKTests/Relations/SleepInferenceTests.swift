import Foundation
import Testing
@testable import MeeshySDK

/// La déduction du sommeil (#18740) — une fonction PURE : des faits horodatés entrent, des passages sortent. L'heure et
/// le fuseau sont des paramètres ; ici, Paris, la nuit du 19 au 20 novembre 2026.
struct SleepInferenceTests {

    private let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/Paris")!
        return calendar
    }()

    /// `day` 19 = le soir, 20 = le matin.
    private func at(_ day: Int, _ hour: Int, _ minute: Int = 0) -> Date {
        calendar.date(from: DateComponents(year: 2026, month: 11, day: day, hour: hour, minute: minute))!
    }

    private func signal(_ kind: SleepSignalKind, _ day: Int, _ hour: Int, _ minute: Int = 0) -> SleepSignal {
        SleepSignal(kind, at: at(day, hour, minute))
    }

    private func transitions(_ signals: [SleepSignal], now: Date) -> [SleepTransition] {
        SleepInference.transitions(signals, now: now, calendar: calendar)
    }

    // MARK: - L'endormissement

    @Test func asleep_chargingAndInactiveAtNight_forHalfAnHour_startsAtTheLaterOfTheTwo() {
        let facts = [signal(.inactive, 19, 23, 0), signal(.charging, 19, 23, 10)]
        #expect(transitions(facts, now: at(19, 23, 39)).isEmpty)
        #expect(transitions(facts, now: at(19, 23, 40)) == [SleepTransition(state: .asleep, since: at(19, 23, 10))])
    }

    @Test func asleep_isNotConcluded_withoutCharge() {
        let facts = [signal(.inactive, 19, 23), signal(.unplugged, 19, 23)]
        #expect(transitions(facts, now: at(20, 6)).isEmpty)
    }

    @Test func asleep_isNotConcluded_whenTheCalmStartsDuringTheDay() {
        let facts = [signal(.charging, 19, 14), signal(.inactive, 19, 14)]
        #expect(transitions(facts, now: at(19, 20, 30)).isEmpty)
    }

    @Test func asleep_isNotConcluded_whileThePhoneIsInUse() {
        let facts = [signal(.charging, 19, 23), signal(.active, 19, 23)]
        #expect(transitions(facts, now: at(20, 2)).isEmpty)
    }

    @Test func isNight_spansNinePmToFourAm_inTheLocalTimeZone() {
        #expect(SleepInference.isNight(at(19, 21), calendar: calendar))
        #expect(SleepInference.isNight(at(20, 3, 59), calendar: calendar))
        #expect(!SleepInference.isNight(at(20, 4), calendar: calendar))
        #expect(!SleepInference.isNight(at(19, 20, 59), calendar: calendar))
    }

    @Test func isNight_followsTheCalendar_notTheMachine() {
        var tokyo = Calendar(identifier: .gregorian)
        tokyo.timeZone = TimeZone(identifier: "Asia/Tokyo")!
        let parisEleven = at(19, 23)
        #expect(SleepInference.isNight(parisEleven, calendar: calendar))
        #expect(!SleepInference.isNight(parisEleven, calendar: tokyo))
    }

    // MARK: - Le réveil

    @Test func awake_theFirstActivityOutsideTheNight_afterFallingAsleep() {
        let facts = [signal(.inactive, 19, 23), signal(.charging, 19, 23, 10), signal(.active, 20, 7, 5)]
        #expect(transitions(facts, now: at(20, 7, 6)) == [
            SleepTransition(state: .asleep, since: at(19, 23, 10)),
            SleepTransition(state: .awake, since: at(20, 7, 5)),
        ])
    }

    @Test func awake_aNightGlanceWhilePlugged_doesNotWake() {
        let facts = [signal(.inactive, 19, 23), signal(.charging, 19, 23),
                     signal(.active, 20, 2), signal(.inactive, 20, 2, 1)]
        #expect(transitions(facts, now: at(20, 3)) == [SleepTransition(state: .asleep, since: at(19, 23))])
    }

    @Test func awake_anUnplugFollowedByUse_wakesFromTheUnplug_evenAtNight() {
        let facts = [signal(.inactive, 19, 23), signal(.charging, 19, 23),
                     signal(.unplugged, 20, 3, 30), signal(.active, 20, 3, 35)]
        #expect(transitions(facts, now: at(20, 4)).last == SleepTransition(state: .awake, since: at(20, 3, 30)))
    }

    @Test func awake_neverWithoutAPriorSleep() {
        let facts = [signal(.inactive, 20, 6), signal(.active, 20, 7)]
        #expect(transitions(facts, now: at(20, 8)).isEmpty)
    }

    @Test func transitions_ignoreWhatComesAfterNow_andSortTheFacts() {
        let facts = [signal(.active, 20, 7, 5), signal(.charging, 19, 23, 10), signal(.inactive, 19, 23)]
        #expect(transitions(facts, now: at(20, 1)) == [SleepTransition(state: .asleep, since: at(19, 23, 10))])
        #expect(SleepInference.current(facts, now: at(20, 8), calendar: calendar)?.state == .awake)
    }

    // MARK: - Le journal de l'appareil

    @Test func journal_aChargeDiscoveredOnReturn_isDatedFromTheStartOfTheInactivity() {
        let night = SleepSignalJournal.empty
            .observingBattery(isCharging: false, at: at(19, 23))
            .recording(.inactive, at: at(19, 23))
            .observingBattery(isCharging: true, at: at(20, 7, 5))
            .recording(.active, at: at(20, 7, 5))
        #expect(night.signals.contains(SleepSignal(.charging, at: at(19, 23))))
        #expect(night.pending(now: at(20, 7, 5), calendar: calendar) == [
            SleepTransition(state: .asleep, since: at(19, 23)),
            SleepTransition(state: .awake, since: at(20, 7, 5)),
        ])
    }

    @Test func journal_anUnchangedCharge_learnsNothing_andAnUnplugIsDatedWhenSeen() {
        let charging = SleepSignalJournal.empty.observingBattery(isCharging: true, at: at(19, 23))
        #expect(charging.observingBattery(isCharging: true, at: at(19, 23, 30)) == charging)
        let unplugged = charging.recording(.inactive, at: at(19, 23, 5)).observingBattery(isCharging: false, at: at(20, 6))
        #expect(unplugged.signals.last == SleepSignal(.unplugged, at: at(20, 6)))
    }

    @Test func journal_whatWasReported_neverLeavesAgain() {
        let journal = SleepSignalJournal(signals: [signal(.inactive, 19, 23), signal(.charging, 19, 23), signal(.active, 20, 7)])
        let reported = journal.reported(SleepTransition(state: .asleep, since: at(19, 23)))
        #expect(reported.pending(now: at(20, 7), calendar: calendar) == [SleepTransition(state: .awake, since: at(20, 7))])
    }

    @Test func journal_theReportedMarkOnlyMovesForward() {
        let later = SleepSignalJournal.empty.reported(SleepTransition(state: .awake, since: at(20, 7)))
        #expect(later.reported(SleepTransition(state: .asleep, since: at(19, 23))) == later)
    }

    @Test func journal_aManualCorrection_holdsBackTheOlderInferences() {
        let journal = SleepSignalJournal(signals: [signal(.inactive, 19, 23), signal(.charging, 19, 23), signal(.active, 20, 7)])
            .reported(SleepTransition(state: .awake, since: at(20, 7, 30)))
        #expect(journal.pending(now: at(20, 8), calendar: calendar).isEmpty)
    }

    @Test func journal_theSameStateTwice_leavesOnce() {
        let journal = SleepSignalJournal.empty.reported(SleepTransition(state: .asleep, since: at(19, 22)))
            .recording(.inactive, at: at(19, 23)).recording(.charging, at: at(19, 23))
        #expect(journal.pending(now: at(20, 2), calendar: calendar).isEmpty)
    }

    @Test func journal_aPassageOlderThanTheGatewayAccepts_isNotSent() {
        let journal = SleepSignalJournal(signals: [signal(.inactive, 19, 23), signal(.charging, 19, 23)])
        #expect(journal.pending(now: at(20, 23, 30), calendar: calendar).isEmpty)
    }

    @Test func journal_keepsOnlyTheLastDay_andAtMostItsCapacity() {
        let old = SleepSignalJournal.empty.recording(.inactive, at: at(19, 1))
        let next = old.recording(.active, at: at(20, 2))
        #expect(next.signals == [SleepSignal(.active, at: at(20, 2))])

        let many = (0..<(SleepSignalJournal.capacity + 10)).reduce(SleepSignalJournal.empty) { journal, index in
            journal.recording(index.isMultiple(of: 2) ? .active : .inactive, at: at(20, 2).addingTimeInterval(Double(index)))
        }
        #expect(many.signals.count == SleepSignalJournal.capacity)
    }

    @Test func journal_survivesTheDevice_asJson() throws {
        let journal = SleepSignalJournal(signals: [signal(.inactive, 19, 23)],
                                         lastReported: SleepTransition(state: .asleep, since: at(19, 22)))
        let back = try JSONDecoder().decode(SleepSignalJournal.self, from: try JSONEncoder().encode(journal))
        #expect(back == journal)
    }
}
