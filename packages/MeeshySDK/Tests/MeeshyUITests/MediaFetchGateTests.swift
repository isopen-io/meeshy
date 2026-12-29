import XCTest
@testable import MeeshyUI

/// B8 item 1+2 (ios-full-remediation) — `MediaFetchGate.shouldSkipNetworkFetch`
/// is the single pure decision extracted from the 3× copy-pasted cascade
/// previously inlined in `CachedAsyncImage.loadImage` and
/// `ProgressiveCachedImage.loadThumbnail`/`.loadFullImage`. Every signal is a
/// plain parameter (SDK-purity: no singleton reads inside the gate itself),
/// which is exactly what makes it unit-testable without MainActor/SwiftUI
/// hosting.
final class MediaFetchGateTests: XCTestCase {

    func test_shouldSkipNetworkFetch_autoLoadTrue_neverSkips() {
        XCTAssertFalse(MediaFetchGate.shouldSkipNetworkFetch(
            autoLoad: true, isLocalFileURL: false, hasLocalCacheHit: false, policyAllowsAutoLoad: false
        ))
    }

    func test_shouldSkipNetworkFetch_localFileURL_neverSkips() {
        XCTAssertFalse(MediaFetchGate.shouldSkipNetworkFetch(
            autoLoad: false, isLocalFileURL: true, hasLocalCacheHit: false, policyAllowsAutoLoad: false
        ))
    }

    func test_shouldSkipNetworkFetch_hasLocalCacheHit_neverSkips() {
        XCTAssertFalse(MediaFetchGate.shouldSkipNetworkFetch(
            autoLoad: false, isLocalFileURL: false, hasLocalCacheHit: true, policyAllowsAutoLoad: false
        ))
    }

    func test_shouldSkipNetworkFetch_policyAllows_neverSkips() {
        XCTAssertFalse(MediaFetchGate.shouldSkipNetworkFetch(
            autoLoad: false, isLocalFileURL: false, hasLocalCacheHit: false, policyAllowsAutoLoad: true
        ))
    }

    func test_shouldSkipNetworkFetch_noBypassSignal_skips() {
        XCTAssertTrue(MediaFetchGate.shouldSkipNetworkFetch(
            autoLoad: false, isLocalFileURL: false, hasLocalCacheHit: false, policyAllowsAutoLoad: false
        ))
    }

    func test_shouldSkipNetworkFetch_allSignalsTrue_neverSkips() {
        XCTAssertFalse(MediaFetchGate.shouldSkipNetworkFetch(
            autoLoad: true, isLocalFileURL: true, hasLocalCacheHit: true, policyAllowsAutoLoad: true
        ))
    }

    // MARK: - Relance après un report de politique

    /// Une case retenue par la politique ne relançait jamais son chargement
    /// quand son URL restait la même : le média téléchargé par un autre chemin
    /// (bouton de la bulle) restait flou. Le jeton de l'hôte entre dans
    /// l'identité du chargement, qui repart dès qu'il change.
    func test_progressiveLoadID_changedReloadToken_restartsTheLoad() {
        let before = ProgressiveImageLoadID(url: "https://x/p.jpg", reloadToken: AnyHashable(false))
        let after = ProgressiveImageLoadID(url: "https://x/p.jpg", reloadToken: AnyHashable(true))

        XCTAssertNotEqual(before, after)
    }

    func test_progressiveLoadID_sameURLAndToken_doesNotRestart() {
        XCTAssertEqual(
            ProgressiveImageLoadID(url: "https://x/p.jpg", reloadToken: AnyHashable(true)),
            ProgressiveImageLoadID(url: "https://x/p.jpg", reloadToken: AnyHashable(true))
        )
        XCTAssertEqual(
            ProgressiveImageLoadID(url: "https://x/p.jpg", reloadToken: nil),
            ProgressiveImageLoadID(url: "https://x/p.jpg", reloadToken: nil)
        )
    }

    func test_progressiveLoadID_changedURL_restartsTheLoad() {
        XCTAssertNotEqual(
            ProgressiveImageLoadID(url: "https://x/p_960.webp", reloadToken: nil),
            ProgressiveImageLoadID(url: "https://x/p.jpg", reloadToken: nil)
        )
    }

    func test_localImagePresence_unknownURL_isNotOnDevice() {
        XCTAssertFalse(LocalImagePresence.isOnDevice(resolvedURL: "https://never.example/\(UUID().uuidString).jpg"))
    }

    /// #25254 — un chargement forcé ne pose PAS la question du disque : elle coûte un ou deux `stat` sur le fil
    /// principal, à chaque apparition de tuile, pour une réponse qui ne change rien.
    func test_shouldSkip_forcedLoad_neverAsksTheDiskNorThePolicy() {
        var asked = 0
        let skip = MediaFetchGate.shouldSkipNetworkFetch(
            autoLoad: true, isLocalFileURL: false,
            hasLocalCacheHit: { asked += 1; return false }(),
            policyAllowsAutoLoad: { asked += 1; return false }()
        )

        XCTAssertFalse(skip)
        XCTAssertEqual(asked, 0)
    }

    // MARK: - La vignette ne double pas un fond déjà là (#26656)

    private func asksForThumbnail(backdrop: Bool, fullImageIsComing: Bool = true,
                                  stage: ThumbnailStage = .whenUncovered, onDevice: Bool = false) -> Bool {
        MediaFetchGate.asksForThumbnail(
            hasBackdrop: backdrop, fullImageIsComing: fullImageIsComing, stage: stage, isOnDevice: onDevice
        )
    }

    func test_asksForThumbnail_aThumbHashCoversTheWait_neverAsks() {
        XCTAssertFalse(asksForThumbnail(backdrop: true))
    }

    func test_asksForThumbnail_nothingCoversTheWait_asks() {
        XCTAssertTrue(asksForThumbnail(backdrop: false))
    }

    /// Sans plein format, ou quand il n'est pas arrivé, la vignette EST l'image : un flou n'en tient pas lieu.
    func test_asksForThumbnail_noFullImageIsComing_asks() {
        XCTAssertTrue(asksForThumbnail(backdrop: true, fullImageIsComing: false))
    }

    /// Déjà sur l'appareil, elle s'affiche tout de suite et ne coûte aucune requête.
    func test_asksForThumbnail_alreadyOnDevice_asks() {
        XCTAssertTrue(asksForThumbnail(backdrop: true, onDevice: true))
    }

    /// L'hôte qui sait son plein format lourd garde l'étage qu'il a élu.
    func test_asksForThumbnail_electedByTheHost_asks() {
        XCTAssertTrue(asksForThumbnail(backdrop: true, stage: .elected))
    }

    /// Le disque ne se consulte que s'il peut changer la réponse (#25254).
    func test_asksForThumbnail_asksTheDiskOnlyWhenItCanChangeTheAnswer() {
        var asked = 0
        let disk: () -> Bool = { asked += 1; return false }

        _ = MediaFetchGate.asksForThumbnail(hasBackdrop: false, fullImageIsComing: true, stage: .whenUncovered, isOnDevice: disk())
        _ = MediaFetchGate.asksForThumbnail(hasBackdrop: true, fullImageIsComing: false, stage: .whenUncovered, isOnDevice: disk())
        _ = MediaFetchGate.asksForThumbnail(hasBackdrop: true, fullImageIsComing: true, stage: .elected, isOnDevice: disk())
        XCTAssertEqual(asked, 0)

        _ = MediaFetchGate.asksForThumbnail(hasBackdrop: true, fullImageIsComing: true, stage: .whenUncovered, isOnDevice: disk())
        XCTAssertEqual(asked, 1)
    }
}
