import Testing
import Foundation
@testable import MeeshySDK

@Suite("RelativeTime")
struct RelativeTimeTests {

    private let reference = Date(timeIntervalSince1970: 1_000_000)

    private func ago(_ seconds: TimeInterval) -> Date {
        reference.addingTimeInterval(-seconds)
    }

    @Test("seconds run from one to fifty-nine, never zero")
    func seconds() {
        #expect(RelativeTime.classify(ago(0), reference: reference) == .seconds(1))
        #expect(RelativeTime.classify(ago(25), reference: reference) == .seconds(25))
        #expect(RelativeTime.classify(ago(59), reference: reference) == .seconds(59))
    }

    @Test("future / clock-skewed timestamps read one second")
    func future() {
        #expect(RelativeTime.classify(reference.addingTimeInterval(120), reference: reference) == .seconds(1))
    }

    @Test("minutes between one minute and one hour")
    func minutes() {
        #expect(RelativeTime.classify(ago(60), reference: reference) == .minutes(1))
        #expect(RelativeTime.classify(ago(150), reference: reference) == .minutes(2))
        #expect(RelativeTime.classify(ago(3_599), reference: reference) == .minutes(59))
    }

    @Test("hours between one hour and one day")
    func hours() {
        #expect(RelativeTime.classify(ago(3_600), reference: reference) == .hours(1))
        #expect(RelativeTime.classify(ago(86_399), reference: reference) == .hours(23))
    }

    @Test("days between one day and one week")
    func days() {
        #expect(RelativeTime.classify(ago(86_400), reference: reference) == .days(1))
        #expect(RelativeTime.classify(ago(6 * 86_400), reference: reference) == .days(6))
    }

    @Test("weeks run from one week until three months")
    func weeks() {
        #expect(RelativeTime.classify(ago(7 * 86_400), reference: reference) == .weeks(1))
        #expect(RelativeTime.classify(ago(30 * 86_400), reference: reference) == .weeks(4))
        #expect(RelativeTime.classify(ago(89 * 86_400), reference: reference) == .weeks(12))
    }

    @Test("months run from three months until a year, capped at eleven")
    func months() {
        #expect(RelativeTime.classify(ago(90 * 86_400), reference: reference) == .months(3))
        #expect(RelativeTime.classify(ago(364 * 86_400), reference: reference) == .months(11))
    }

    @Test("a year or older counts whole years")
    func years() {
        #expect(RelativeTime.classify(ago(365 * 86_400), reference: reference) == .years(1))
        #expect(RelativeTime.classify(ago(800 * 86_400), reference: reference) == .years(2))
    }
}
