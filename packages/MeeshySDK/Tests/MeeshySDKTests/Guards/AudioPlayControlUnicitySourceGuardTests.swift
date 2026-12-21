import Foundation
import XCTest

/// **Une seule façon de jouer un audio sur Meeshy** (directive porteur du 2026-12-05, #21831) : tout point de
/// lecture d'un audio monte l'atome du kit, `AudioPlayerPlayControl` (bouton lecture / pause, anneau K09,
/// pourcentage). Aucun bouton de lecture audio ne se redessine localement.
///
/// La garde lit l'app et MeeshyUI : tout fichier qui écrit un glyphe `play.fill` / `pause.fill` doit figurer
/// au registre ci-dessous avec sa raison — vidéo, compteur, atome du kit, arrêt de scène, composer — ou y être
/// inscrit comme dette à converger. Le registre ne fait que DÉCROÎTRE : une entrée dont le fichier n'écrit plus
/// le glyphe est morte et rougit, pour que le site converti ne puisse pas revenir en silence.
final class AudioPlayControlUnicitySourceGuardTests: XCTestCase {

    private static let converge = "audio : à converger vers AudioPlayerPlayControl (#21831)"

    private static let registry: [String: String] = [
        // L'atome et les recettes du kit.
        "packages/MeeshySDK/Sources/MeeshyUI/Media/AudioPlayerPlayControl.swift": "l'atome du kit lui-même",
        "packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyWavePlayerRecipe.swift": "K35, lecteur de voix du profil (planche du profil)",
        "packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyWaveTransportRecipe.swift": "transport de K35 (planche du profil)",
        "packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyMediaTransferRecipe.swift": "visage du contrôle de transfert du kit : télécharger, progression, lecture, réessayer (#25407)",
        // La vidéo : son propre lot.
        "packages/MeeshySDK/Sources/MeeshyUI/Media/MeeshyVideoPlayer+Controls.swift": "vidéo",
        "packages/MeeshySDK/Sources/MeeshyUI/Media/MeeshyVideoPlayer+InlineRenderer.swift": "vidéo",
        "packages/MeeshySDK/Sources/MeeshyUI/Media/VideoTransportControls.swift": "vidéo",
        "packages/MeeshySDK/Sources/MeeshyUI/Media/MeeshyVideoThumbnail.swift": "vignette vidéo",
        "packages/MeeshySDK/Sources/MeeshyUI/Media/VideoEmbedThumbnail.swift": "vignette vidéo",
        "packages/MeeshySDK/Sources/MeeshyUI/Media/MeeshyPlayBadge.swift": "pastille de lecture d'une vignette vidéo (carrousel et détail d'une publication)",
        "apps/ios/Meeshy/Features/Main/Views/Bubble/ConversationVideoPoster.swift": "affiche vidéo",
        "apps/ios/Meeshy/Features/Main/Views/ConversationMediaGalleryView+PagesVideo.swift": "vidéo de la galerie",
        "apps/ios/Meeshy/Features/Main/Views/ConversationMediaGalleryView+Presentation.swift": "vidéo de la galerie",
        "apps/ios/Meeshy/Features/Main/Views/ConversationMediaGalleryView+ScenePage.swift": "scène de la galerie",
        "apps/ios/Meeshy/Features/Main/Views/ConversationMediaFilmstrip.swift": "vignette vidéo du ruban",
        "apps/ios/Meeshy/Features/Main/Components/MediaHub/ConversationMediaHubCells.swift": "vignette vidéo de la médiathèque",
        "apps/ios/Meeshy/Features/Main/Components/RecentMediaInlinePlayer.swift": "vidéo de la pellicule",
        "apps/ios/Meeshy/Features/Main/Components/ContentCard/ContentLinkCardMedia.swift": "vignette vidéo d'une carte",
        "apps/ios/Meeshy/Features/Main/Views/PostSceneMosaic.swift": "vignette vidéo de la mosaïque",
        "apps/ios/Meeshy/Features/Export/MessageCardBackdropPicker.swift": "fond vidéo d'une carte exportée",
        "apps/ios/Meeshy/Features/Export/MessageCardExportSheet+Stage.swift": "aperçu vidéo de l'export",
        "apps/ios/Meeshy/Features/Export/MessageCardExportTray+Imagine.swift": "aperçu vidéo de l'export",
        "apps/ios/Meeshy/Features/Kernel/SourcesScenes.swift": "vignette vidéo d'une source",
        // Des badges et des compteurs : rien ne se joue.
        "apps/ios/Meeshy/Features/Profile/Faces/ProfilePublicationsGrid.swift": "MeeshyMediaTileBadge (durée)",
        "apps/ios/Meeshy/Features/Profile/Faces/ProfilePublicationTiles.swift": "MeeshyMediaTileBadge (durée)",
        "packages/MeeshySDK/Sources/MeeshyUI/Profile/ProfileInCommonMedia.swift": "MeeshyMediaTileBadge (durée)",
        "apps/ios/Meeshy/Features/Kernel/KernelBrowseViews.swift": "compteur de durée",
        "packages/MeeshySDK/Sources/MeeshyUI/Story/Controls/SoundDetailView.swift": "compteurs de lectures",
        // Ce qui n'est pas une lecture d'audio.
        "apps/ios/Meeshy/Features/Main/Views/PostSceneSoundHeader.swift": "arrêt de la SCÈNE (image et son), pas une lecture audio",
        "apps/ios/Meeshy/Features/Composer/ComposerSceneFrise.swift": "lecture de la scène du composer (planche du composer)",
        "apps/ios/Meeshy/Features/Composer/ComposerSoundTrack.swift": "piste son du composer (planche du composer)",
        "packages/MeeshySDK/Sources/MeeshyUI/Media/MediaTrimStrip.swift": "rognage audio et vidéo du composer : décision porteur (#21831)",
        // La dette du lot, qui ne fait que décroître.
        "apps/ios/Meeshy/Features/Main/Views/Bubble/QuotedAudioPreview.swift": converge,
        "apps/ios/Meeshy/Features/Main/Views/ConversationView+ComposerBanners.swift": converge,
        "apps/ios/Meeshy/Features/Main/Views/ReelRepostEmbedCell.swift": converge,
        "apps/ios/Meeshy/Features/Main/Components/StatusBubbleOverlay.swift": converge,
        "apps/ios/Meeshy/Features/Together/TogetherPlayerCard.swift": converge,
        "packages/MeeshySDK/Sources/MeeshyUI/Story/Controls/SoundLibraryPicker.swift": converge,
    ]

    /// Les sites déjà convertis : ils montent l'atome, jamais un glyphe de lecture redessiné.
    private static let converted = [
        "apps/ios/Meeshy/Features/Main/Views/AudioFullscreenPage.swift",
        "apps/ios/Meeshy/Features/Main/Components/MiniAudioPlayerBar.swift",
        "apps/ios/Meeshy/Features/Main/Views/ConversationPendingAttachmentTile.swift",
        "packages/MeeshySDK/Sources/MeeshyUI/Media/MeeshyAudioEditorView.swift",
    ]

    func test_everyPlayGlyph_isRegisteredWithItsReason() throws {
        let offenders = try Self.filesWritingAPlayGlyph().filter { Self.registry[$0] == nil }
        XCTAssertEqual(offenders, [], "Un bouton de lecture audio se monte par AudioPlayerPlayControl ; sinon, dire pourquoi au registre.")
    }

    func test_registry_hasNoDeadEntry() throws {
        let writers = Set(try Self.filesWritingAPlayGlyph())
        let dead = Self.registry.keys.filter { !writers.contains($0) }.sorted()
        XCTAssertEqual(dead, [], "Ces fichiers n'écrivent plus de glyphe de lecture : retirer leur entrée du registre.")
    }

    func test_convertedSites_mountTheKitControl() throws {
        for path in Self.converted {
            let code = try Self.read(path)
            XCTAssertTrue(code.contains("AudioPlayerPlayControl("), "\(path) monte l'atome du kit")
            XCTAssertFalse(Self.writesAPlayGlyph(code), "\(path) ne redessine plus de glyphe de lecture")
        }
    }

    // MARK: - Lecture des sources

    private static let roots = ["apps/ios/Meeshy", "packages/MeeshySDK/Sources/MeeshyUI"]

    private static var repoRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Guards
            .deletingLastPathComponent()   // MeeshySDKTests
            .deletingLastPathComponent()   // Tests
            .deletingLastPathComponent()   // MeeshySDK
            .deletingLastPathComponent()   // packages
            .deletingLastPathComponent()   // racine du dépôt
    }

    private static func read(_ relative: String) throws -> String {
        let raw = try String(contentsOf: repoRoot.appendingPathComponent(relative), encoding: .utf8)
        return stripComments(raw)
    }

    private static func stripComments(_ source: String) -> String {
        source.components(separatedBy: "\n").map { line in
            guard let range = line.range(of: "//") else { return line }
            return String(line[line.startIndex..<range.lowerBound])
        }.joined(separator: "\n")
    }

    private static func writesAPlayGlyph(_ code: String) -> Bool {
        code.contains("\"play.fill\"") || code.contains("\"pause.fill\"")
    }

    private static func filesWritingAPlayGlyph() throws -> [String] {
        let rootPath = repoRoot.standardizedFileURL.path
        return try roots.flatMap { root -> [String] in
            let url = repoRoot.appendingPathComponent(root)
            guard let enumerator = FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil) else {
                return []
            }
            return try enumerator.compactMap { $0 as? URL }
                .filter { $0.pathExtension == "swift" }
                .compactMap { file -> String? in
                    let code = stripComments(try String(contentsOf: file, encoding: .utf8))
                    guard writesAPlayGlyph(code) else { return nil }
                    return String(file.standardizedFileURL.path.dropFirst(rootPath.count + 1))
                }
        }.sorted()
    }
}
