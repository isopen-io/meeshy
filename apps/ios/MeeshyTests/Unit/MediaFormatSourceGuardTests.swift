import XCTest
@testable import Meeshy

/// FILE SIZES AND DURATIONS HAVE ONE SOURCE (#13131) — `MediaFormat` in the SDK.
///
/// Before it, a binary `"870KB"`, a binary `"850.0 KB"`, a decimal `"870 KB"`
/// and three delegating wrappers rendered the same byte count side by side, and
/// some thirteen duration formatters spelled the same clock their own way.
final class MediaFormatSourceGuardTests: XCTestCase {

    private static let forbiddenForms = [
        "ByteCountFormatter",
        "(.byteCount(",
        ": .byteCount(",
        "func formatFileSize(",
        "func formatBytes(",
        "func formatSize(",
        "func formatCacheSize(",
        "func formatMediaFileSize(",
    ]

    private static let forbiddenDurationForms = [
        "\"%d:%02d",
        "\"%02d:%02d",
        " / 60):",
        "DateComponentsFormatter",
        ".time(pattern:",
        ".units(allowed:",
        "DurationFormat.",
        "formatMediaDuration(",
        "LocalizedNumber.duration(",
        "LocalizedNumber.spokenDuration(",
    ]

    /// A number glued to a byte unit inside a string literal — the shape every
    /// local size formatter takes (`"%.1f KB"`, `"\(kb) Mo"`, `"0 KB"`). The
    /// attachment's own `"%.1f KB"` survived the first sweep because it matched
    /// none of the forms above, and rendered « 4.8 MB » beside « 5,1 Mo » (#25186).
    private static let localByteUnit = try! NSRegularExpression(
        pattern: #"(%[0-9.]*[a-z]|\\\([^"]*\)|[0-9]) ?(KB|kB|MB|GB|Ko|ko|Mo|Go)""#
    )

    /// Files allowed to spell a byte unit, each with the reason it is not a
    /// second attachment-size formatter. An entry that no longer matches fails.
    private static let byteUnitExemptions: [String: String] = [
        "CallSummaryMetadata.swift":
            "data spent by a call, mirror of the gateway formatCallDataSize (#25255)",
        "MeeshyError.swift": "an upload limit in whole megabytes, not a file weight (#25255)",
        "StoryNavigationTrace.swift": "memory footprint written to the log, never shown",
        "RootSharedLayers.swift": "a gateway-composed banner text in a debug launch fixture",
    ]

    /// A time of day, not a duration.
    private static let timeOfDayFiles: Set<String> = ["NotificationSettingsView.swift"]

    /// Files allowed to spell a clock that nobody reads, each with the reason it
    /// is not a second duration formatter. An entry that no longer matches fails.
    private static let durationExemptions: [String: String] = [
        "SuggestedReplyContextLaw.swift":
            "the local model's context, never shown: it writes byte for byte what the TypeScript law writes, in no locale (#22901)",
    ]

    private static let sourceFolders = [
        "apps/ios/Meeshy",
        "apps/ios/MeeshyNotificationExtension",
        "apps/ios/MeeshyNotificationContentExtension",
        "apps/ios/MeeshyShareExtension",
        "apps/ios/MeeshyWidgets",
        "packages/MeeshySDK/Sources",
    ]

    private static let source = "MediaFormat.swift"
    private static let durationSource = "MediaFormat+Duration.swift"

    private static var repoRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
    }

    private static func sourceFiles() -> [URL] {
        sourceFolders.flatMap { folder -> [URL] in
            let url = repoRoot.appendingPathComponent(folder)
            let walker = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil)
            return (walker?.compactMap { $0 as? URL } ?? []).filter { $0.pathExtension == "swift" }
        }
    }

    private static func offenders(of forms: [String], skipping skipped: Set<String>) throws -> [String] {
        let files = sourceFiles()
        XCTAssertGreaterThan(files.count, 1_000, "the guard must sweep the real app and SDK sources")
        var found: [String] = []
        for file in files where !skipped.contains(file.lastPathComponent) {
            let lines: [String] = AppSourceGuard.strippedLines(try AppSourceGuard.text(at: file))
            let hits = lines.filter { line in forms.contains { line.contains($0) } }
            found += hits.map { "\(file.lastPathComponent): \($0.trimmingCharacters(in: .whitespaces))" }
        }
        return found
    }

    func test_sources_formatFileSizesOnlyThroughMediaFormat() throws {
        let found = try Self.offenders(of: Self.forbiddenForms, skipping: [Self.source])
        XCTAssertEqual(found, [], "a file size goes through MediaFormat.bytes, never a local formatter")
    }

    private static func byteUnitHits() throws -> [String: [String]] {
        var hits: [String: [String]] = [:]
        for file in sourceFiles() where file.lastPathComponent != source {
            for line in AppSourceGuard.strippedLines(try AppSourceGuard.text(at: file)) {
                let range = NSRange(line.startIndex..., in: line)
                guard localByteUnit.firstMatch(in: line, range: range) != nil else { continue }
                hits[file.lastPathComponent, default: []].append(line.trimmingCharacters(in: .whitespaces))
            }
        }
        return hits
    }

    func test_sources_spellNoByteUnitOutsideMediaFormat() throws {
        let hits = try Self.byteUnitHits()
        let found = hits.filter { Self.byteUnitExemptions[$0.key] == nil }
            .flatMap { file, lines in lines.map { "\(file): \($0)" } }
        XCTAssertEqual(found.sorted(), [], "a file size goes through MediaFormat.bytes, never a local unit")
    }

    func test_byteUnitExemptions_eachStillNeedsItsExemption() throws {
        let hits = try Self.byteUnitHits()
        let dead = Self.byteUnitExemptions.keys.filter { hits[$0] == nil }
        XCTAssertEqual(dead.sorted(), [], "an exemption that no longer matches is removed, not kept")
    }

    func test_localByteUnit_catchesTheAttachmentFormatterThatEscapedTheFirstSweep() {
        let lines = [#"return String(format: "%.1f KB", kb)"#, #""\(Int(kb)) Mo""#, #"guard bytes > 0 else { return "0 KB" }"#]
        for line in lines {
            XCTAssertNotNil(Self.localByteUnit.firstMatch(in: line, range: NSRange(line.startIndex..., in: line)), line)
        }
        let innocent = #"case "Ko", "KB": return .kilobytes"#
        XCTAssertNil(Self.localByteUnit.firstMatch(in: innocent, range: NSRange(innocent.startIndex..., in: innocent)))
    }

    func test_sources_formatDurationsOnlyThroughMediaFormat() throws {
        let found = try Self.offenders(
            of: Self.forbiddenDurationForms,
            skipping: Self.timeOfDayFiles.union([Self.durationSource]).union(Self.durationExemptions.keys)
        )
        XCTAssertEqual(found, [], "a duration goes through MediaFormat.duration, never a local formatter")
    }

    func test_durationExemptions_eachStillNeedsItsExemption() throws {
        let found = try Self.offenders(
            of: Self.forbiddenDurationForms,
            skipping: Self.timeOfDayFiles.union([Self.durationSource])
        )
        let dead = Self.durationExemptions.keys.filter { file in
            !found.contains { $0.hasPrefix("\(file): ") }
        }
        XCTAssertEqual(dead.sorted(), [], "an exemption that no longer matches is removed, not kept")
    }
}
