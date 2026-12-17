import XCTest

/// #23999 — un sticker animé ne sort jamais de son cadre. Mesuré le 2026-12-15 (`tools/stickers-generateurs/cadre/`) :
/// 52 films de Mee, Meo et Mee & Meo et 183 du catalogue dessinent hors de leur toile (un train qui traverse, une
/// pluie qui tombe d'en haut, un bras levé). lottie-android coupe à la toile (`clipToCompositionBounds`), le web
/// aussi (le SVG de lottie-web) ; `LottieView` ne coupe pas, et le dépassement se dessinait par-dessus la bulle.
/// Le lecteur de film de sticker coupe donc à son cadre : c'est lui que montent la bulle, le panneau et la scène.
final class StickerFilmFrameTests: XCTestCase {

    private func sdkSource(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Lottie/
            .deletingLastPathComponent()   // MeeshyUITests/
            .deletingLastPathComponent()   // Tests/
            .deletingLastPathComponent()   // MeeshySDK/
            .appendingPathComponent(relativePath)
        return try String(contentsOf: url, encoding: .utf8)
    }

    func test_stickerFilmPlayer_clipsTheFilmToItsFrame() throws {
        let source = try sdkSource("Sources/MeeshyUI/Lottie/StickerFilmPlayer.swift")
        let body = try XCTUnwrap(source.components(separatedBy: "public var body: some View {").last)
        XCTAssertTrue(body.contains(".clipped()"), "StickerFilmPlayer doit couper son film à son cadre : un sticker animé ne sort jamais de sa toile.")
    }
}
