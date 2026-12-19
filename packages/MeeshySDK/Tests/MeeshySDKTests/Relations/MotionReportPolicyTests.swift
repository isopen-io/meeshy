import Foundation
import Testing
@testable import MeeshySDK

/// QUAND le téléphone rapporte son mode (#18742) — une règle pure, sans horloge ni capteur : rien sur une confiance
/// basse, un rapport au changement confirmé, puis un rappel du même mode avant son expiration, jamais plus souvent.
struct MotionReportPolicyTests {

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    private func at(_ minutes: Double) -> Date { t0.addingTimeInterval(minutes * 60) }

    private func reading(_ flags: Set<String>, _ confidence: MotionReading.Confidence = .high, start: Date? = nil) -> MotionReading {
        MotionReading(stationary: flags.contains("stationary"), walking: flags.contains("walking"),
                      running: flags.contains("running"), cycling: flags.contains("cycling"),
                      automotive: flags.contains("automotive"), confidence: confidence, startDate: start ?? t0)
    }

    // MARK: - La lecture de l'appareil

    @Test func reading_lowConfidence_saysNothing() {
        #expect(reading(["walking"], .low).observation == nil)
        #expect(reading(["walking"], .medium).observation?.mode == .walking)
    }

    @Test func reading_mapsTheDeviceActivities_toTheWireModes() {
        #expect(reading(["walking"]).observation?.mode == .walking)
        #expect(reading(["running"]).observation?.mode == .walking)
        #expect(reading(["cycling"]).observation?.mode == .cycling)
        #expect(reading(["automotive"]).observation?.mode == .automotive)
        #expect(reading(["stationary"]).observation?.mode == .stationary)
        #expect(reading([]).observation == nil)
    }

    @Test func reading_aCarStoppedAtALight_staysInTheCar() {
        #expect(reading(["stationary", "automotive"]).observation?.mode == .automotive)
    }

    @Test func reading_carriesTheActivityStart() {
        #expect(reading(["cycling"], start: at(-7)).observation == MotionObservation(mode: .cycling, since: at(-7)))
    }

    // MARK: - Faut-il envoyer ?

    @Test func next_nothingObserved_sendsNothing() {
        #expect(MotionReportPolicy.next(observed: nil, lastSent: nil, now: t0) == nil)
    }

    @Test func next_aFirstConfirmedMode_isSentWithItsStart() {
        let report = MotionReportPolicy.next(observed: MotionObservation(mode: .walking, since: at(-3)), lastSent: nil, now: t0)
        #expect(report == MotionReport(mode: .walking, since: at(-3)))
    }

    @Test func next_aChangedMode_isSentAtOnce() {
        let sent = MotionReportPolicy.sent(MotionReport(mode: .walking, since: at(-10)), at: at(-1))
        let report = MotionReportPolicy.next(observed: MotionObservation(mode: .automotive, since: at(-1)), lastSent: sent, now: t0)
        #expect(report == MotionReport(mode: .automotive, since: at(-1)))
    }

    @Test func next_theSameModeMoving_isNotResentBeforeTwentyMinutes_thenIsReminded() {
        let sent = MotionReportPolicy.sent(MotionReport(mode: .cycling, since: at(0)), at: at(0))
        let observed = MotionObservation(mode: .cycling, since: at(0))
        #expect(MotionReportPolicy.next(observed: observed, lastSent: sent, now: at(19)) == nil)
        #expect(MotionReportPolicy.next(observed: observed, lastSent: sent, now: at(20)) == MotionReport(mode: .cycling, since: at(0)))
        #expect(MotionReportPolicy.reminderInterval(for: .cycling) < MotionContract.ttl(of: .cycling))
    }

    @Test func next_theSameModeStill_isRemindedEveryFourHours_beforeItsSixHourExpiry() {
        let sent = MotionReportPolicy.sent(MotionReport(mode: .stationary, since: at(0)), at: at(0))
        let observed = MotionObservation(mode: .stationary, since: at(0))
        #expect(MotionReportPolicy.next(observed: observed, lastSent: sent, now: at(239)) == nil)
        #expect(MotionReportPolicy.next(observed: observed, lastSent: sent, now: at(240)) != nil)
        #expect(MotionReportPolicy.reminderInterval(for: .stationary) < MotionContract.ttl(of: .stationary))
    }

    @Test func next_aReminderKeepsTheEarliestStart() {
        let sent = MotionReportPolicy.sent(MotionReport(mode: .walking, since: at(0)), at: at(0))
        let report = MotionReportPolicy.next(observed: MotionObservation(mode: .walking, since: at(15)), lastSent: sent, now: at(25))
        #expect(report?.since == at(0))
    }

    @Test func next_aStartTooOld_isBroughtBackInsideTheAcceptedWindow() throws {
        let report = try #require(MotionReportPolicy.next(observed: MotionObservation(mode: .stationary, since: at(-2 * 1_440)),
                                                          lastSent: nil, now: t0))
        #expect(t0.timeIntervalSince(report.since) < MotionContract.maxReportAge)
    }

    @Test func next_aStartInTheFuture_isBroughtBackToNow() {
        let report = MotionReportPolicy.next(observed: MotionObservation(mode: .walking, since: at(30)), lastSent: nil, now: t0)
        #expect(report?.since == t0)
    }

    @Test func next_aClockThatWentBack_remindsRatherThanStaysSilent() {
        let sent = MotionReportPolicy.sent(MotionReport(mode: .walking, since: at(0)), at: at(60))
        #expect(MotionReportPolicy.next(observed: MotionObservation(mode: .walking, since: at(0)), lastSent: sent, now: at(10)) != nil)
    }
}
