import XCTest
import SwiftUI
@testable import Meeshy

/// #22106 — la feuille des rapports de crash gelait l'app : `Text(details)`
/// mettait en page le JSON MetricKit entier (jusqu'à 10 Mo) et le partage
/// reformatait tous les rapports à chaque rendu.
@MainActor
final class CrashReportSheetBoundedTextTests: XCTestCase {

    private var window: UIWindow?

    override func tearDown() async throws {
        window?.rootViewController = nil
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    // MARK: - Extrait borné

    func test_make_tenMegabyteReport_returnsAtMostLimitCharactersEndingWithMark() {
        let details = String(repeating: "x", count: 10_000_000)

        let excerpt = CrashReportExcerpt.make(details: details, limit: 4_096)

        XCTAssertLessThanOrEqual(excerpt.count, 4_096)
        XCTAssertTrue(excerpt.hasSuffix(CrashReportExcerpt.truncationMark))
        XCTAssertTrue(excerpt.hasPrefix("xxxx"))
    }

    func test_make_shortReport_returnsDetailsUntouched() {
        let details = "{\"callStackTree\":{}}"

        XCTAssertEqual(CrashReportExcerpt.make(details: details, limit: 4_096), details)
    }

    func test_make_reportExactlyAtLimit_isNotMarked() {
        let details = String(repeating: "y", count: 4_096)

        XCTAssertEqual(CrashReportExcerpt.make(details: details, limit: 4_096), details)
    }

    // MARK: - Partage paresseux

    func test_sheet_threeRenders_neverFormatsTheShare() {
        let counter = FormatCounter()
        let reports = [makeReport(detailsSize: 200_000)]

        for _ in 0..<3 {
            render(CrashReportSheet(
                reports: reports,
                initiallyExpanded: reports[0].id,
                format: { counter.formatted($0) }
            ))
        }

        XCTAssertEqual(counter.count, 0)
    }

    func test_fullText_carriesEveryReportInFull() {
        let first = makeReport(detailsSize: 5_000_000)
        let second = makeReport(detailsSize: 10)

        let text = CrashReportsExport.fullText(of: [first, second])

        XCTAssertTrue(text.contains(first.details))
        XCTAssertTrue(text.contains(second.details))
        XCTAssertTrue(text.contains(first.summary))
    }

    // MARK: - Mesure

    /// Le seuil porte sur ce que la TAILLE du rapport ajoute au rendu de la
    /// feuille : monter un `NavigationStack` neuf coûte à lui seul ~30 ms sur
    /// simulateur, et ce coût-là ne dépend pas de la taille du rapport. Sans
    /// borne, le rapport de 1 Mo ajoutait ~110 ms (mesuré le 2026-12-06).
    ///
    /// La référence est un rapport qui REMPLIT l'extrait, pas un rapport de
    /// 1 Ko : contre 1 Ko, la différence mesurait surtout la mise en page des
    /// 3 Ko d'extrait de plus — 25 à 31 ms sur un runner chargé, au ras du
    /// plafond (30,93 ms, run 50091823309 du 2026-12-17). Contre un extrait
    /// plein, elle ne mesure plus que ce que la borne doit annuler, et un
    /// rendu sans borne la dépasse toujours de loin.
    func test_expandedSheet_oneMegabyteReport_addsUnder30ms() {
        let heavy = makeReport(detailsSize: 1_000_000)
        let light = makeReport(detailsSize: CrashReportExcerpt.defaultLimit)
        render(CrashReportSheet(reports: [heavy], initiallyExpanded: heavy.id))

        let extra = extraRenderTime(of: heavy, over: light)

        XCTAssertLessThan(extra, .milliseconds(30))
        measure {
            render(CrashReportSheet(reports: [heavy], initiallyExpanded: heavy.id))
        }
    }

    /// La recette du 2026-12-06 demandait un faux rapport de 5 Mo : c'est la
    /// taille d'un `callStackTree` de hang réel. Ouvert dans la feuille, il
    /// coûte ce que coûte un rapport qui remplit tout juste l'extrait, à la
    /// marge près.
    func test_expandedSheet_fiveMegabyteReport_addsUnder30ms() {
        let heavy = makeReport(detailsSize: 5_000_000)
        let light = makeReport(detailsSize: CrashReportExcerpt.defaultLimit)
        render(CrashReportSheet(reports: [heavy], initiallyExpanded: heavy.id))

        let extra = extraRenderTime(of: heavy, over: light)

        XCTAssertLessThan(extra, .milliseconds(30))
    }

    // MARK: - Harnais

    private func makeReport(detailsSize: Int) -> CrashDiagnostic {
        CrashDiagnostic(
            id: UUID(),
            timestamp: Date(timeIntervalSince1970: 1_800_000_000),
            kind: .hang,
            summary: "Hang 0.5s",
            details: String(repeating: "{\"frame\":1} ", count: max(1, detailsSize / 12))
        )
    }

    /// Ce que `heavy` coûte de plus que `light` au rendu de la feuille.
    ///
    /// Les rendus des deux rapports sont ENTRELACÉS, dans un ordre qui alterne
    /// à chaque tour : une charge du runner qui monte en cours de mesure pèse
    /// sur les deux séries à la fois au lieu d'entrer tout entière dans la
    /// différence (#23923 — deux séries mesurées l'une après l'autre ont rendu
    /// 33 et 41 ms sur un code inchangé). Le MINIMUM de chaque série est retenu :
    /// le bruit d'un runner partagé ne fait qu'ajouter du temps, donc le plus
    /// court des rendus est celui qui en porte le moins.
    private func extraRenderTime(of heavy: CrashDiagnostic, over light: CrashDiagnostic) -> Duration {
        let clock = ContinuousClock()
        let measureOnce = { (report: CrashDiagnostic) in
            clock.measure {
                self.render(CrashReportSheet(reports: [report], initiallyExpanded: report.id))
            }
        }
        var heavySamples: [Duration] = []
        var lightSamples: [Duration] = []
        for round in 0..<9 {
            if round.isMultiple(of: 2) {
                heavySamples.append(measureOnce(heavy))
                lightSamples.append(measureOnce(light))
            } else {
                lightSamples.append(measureOnce(light))
                heavySamples.append(measureOnce(heavy))
            }
        }
        return (heavySamples.min() ?? .zero) - (lightSamples.min() ?? .zero)
    }

    private func render(_ sheet: CrashReportSheet) {
        let frame = CGRect(x: 0, y: 0, width: 393, height: 852)
        let host = UIHostingController(rootView: sheet)
        let window = self.window ?? UIWindow(frame: frame)
        window.rootViewController = host
        window.isHidden = false
        self.window = window
        host.view.frame = frame
        window.layoutIfNeeded()
        host.view.layoutIfNeeded()
    }
}

private final class FormatCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0

    var count: Int { lock.withLock { value } }

    func formatted(_ reports: [CrashDiagnostic]) -> String {
        lock.withLock { value += 1 }
        return CrashReportsExport.fullText(of: reports)
    }
}
