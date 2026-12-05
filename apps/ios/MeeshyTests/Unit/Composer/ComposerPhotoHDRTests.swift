import XCTest
import CoreImage
import ImageIO
import UniformTypeIdentifiers
import MeeshyUI
@testable import Meeshy

/// **OPUS-17 — le HDR de la photo survit au filtre, au cadre et au texte** (audit 09 § F2).
///
/// La règle du gain (miroir du noyau), le noyau lui-même, le peintre (la photo éclairée, le
/// cadre au blanc de référence) et la chaîne complète (une prise HDR peinte repart avec sa
/// carte de gain et son EXIF ; une prise SDR reste SDR).
@MainActor
final class ComposerPhotoHDRTests: XCTestCase {

    private let auteur = CallFramePerson(id: "moi", name: "Ada", handle: "ada", isSelf: true)
    private let date = Date(timeIntervalSince1970: 1_790_000_000)

    // MARK: - La règle

    func test_gain_isTheLuminanceRatio_neverBelowOne_bounded() {
        XCTAssertEqual(ComposerPhotoHDRRule.gain(sdrLuminance: 0.5, hdrLuminance: 1.5), 3, accuracy: 0.0001)
        XCTAssertEqual(ComposerPhotoHDRRule.gain(sdrLuminance: 0.5, hdrLuminance: 0.4), 1,
                       "le look ne s'assombrit jamais sous la base SDR")
        XCTAssertEqual(ComposerPhotoHDRRule.gain(sdrLuminance: 0, hdrLuminance: 2), 1, "une base noire ne gagne rien")
        XCTAssertEqual(ComposerPhotoHDRRule.gain(sdrLuminance: 0.01, hdrLuminance: 10), ComposerPhotoHDRRule.maxGain)
    }

    func test_carriesGainMap_sdrTake_isFalse() throws {
        let prise = try XCTUnwrap(ComposerPhotoEncodingTests.takeWithExif())
        XCTAssertFalse(ComposerPhotoHDRRule.carriesGainMap(prise))
    }

    func test_headroom_sdrTake_isNil_thePaintStaysAsBefore() throws {
        let prise = try XCTUnwrap(ComposerPhotoEncodingTests.takeWithExif())
        XCTAssertNil(ComposerPhotoHeadroom.read(prise, size: CGSize(width: 30, height: 40)))
    }

    // MARK: - Le noyau et le peintre

    func test_kernel_loadsFromTheAppLibrary() {
        XCTAssertNotNil(ComposerPhotoHeadroomKernel.shared, "noyau absent : MTL_COMPILER_FLAGS / MTLLINKER_FLAGS -fcikernel ?")
    }

    func test_lifted_multipliesThePaintedPhotoByItsGain() throws {
        let lumiere = try Self.headroom(gain: 4, size: CGSize(width: 32, height: 32))
        let peinte = CIImage(color: try Self.linearColor(0.25, 0.2, 0.1)).cropped(to: CGRect(x: 0, y: 0, width: 32, height: 32))
        let pixels = Self.linear(lumiere.lifted(peinte), size: CGSize(width: 32, height: 32))
        let p = Self.pixel(pixels, x: 16, y: 16, width: 32)
        XCTAssertEqual(p.red, 1.0, accuracy: 0.02, "0,25 × 4 : la photo passe le blanc de référence")
        XCTAssertEqual(p.green, 0.8, accuracy: 0.02)
        XCTAssertEqual(p.alpha, 1, accuracy: 0.001)
    }

    func test_paint_withHeadroom_liftsThePhoto_andKeepsTheFrameAtReferenceWhite() throws {
        let cadre = try XCTUnwrap(ComposerLookPainterTests.premierCadreDuCatalogue())
        let look = ComposerPhotoLook(filter: .warm, frame: cadre)
        let toile = CGSize(width: 108, height: 192)
        let scene = try XCTUnwrap(ComposerLookPainter.scene(for: look, canvas: toile, date: date, person: auteur))
        let slot = try XCTUnwrap(scene.slots.first)
        let dehors = try XCTUnwrap(ComposerLookPainterTests.pointHorsDeLaCase(scene))
        let lumiere = try Self.headroom(gain: 4, size: CGSize(width: 300, height: 400))
        let image = ComposerLookPainterTests.cgSource()
        let eclairee = Self.linear(ComposerLookPainter.photoGraph(image, look: look, framing: .identity, scene: scene,
                                                                  canvas: toile, overlay: nil, headroom: lumiere), size: toile)
        let sdr = Self.linear(ComposerLookPainter.photoGraph(image, look: look, framing: .identity, scene: scene,
                                                             canvas: toile, overlay: nil), size: toile)
        let centre = (x: Int(slot.photo.midX), y: Int(slot.photo.midY))
        let haute = Self.pixel(eclairee, x: centre.x, y: centre.y, width: 108)
        let base = Self.pixel(sdr, x: centre.x, y: centre.y, width: 108)
        XCTAssertGreaterThan(haute.peak, 1.5, "la photo dans la case regagne la lumière de la prise")
        XCTAssertEqual(haute.peak, base.peak * 4, accuracy: 0.1, "le look peint garde sa teinte, éclairé du gain")
        let bord = Self.pixel(eclairee, x: dehors.x, y: dehors.y, width: 108)
        let bordSDR = Self.pixel(sdr, x: dehors.x, y: dehors.y, width: 108)
        XCTAssertLessThanOrEqual(bord.peak, 1.01, "le cadre reste au blanc de référence")
        XCTAssertEqual(bord.peak, bordSDR.peak, accuracy: 0.001, "le cadre est le même qu'en SDR")
    }

    func test_paint_withoutHeadroom_isTheSDRGraph() throws {
        let look = ComposerPhotoLook(filter: .warm)
        let toile = CGSize(width: 108, height: 192)
        let image = ComposerLookPainterTests.cgSource()
        let graphe = Self.linear(ComposerLookPainter.photoGraph(image, look: look, framing: .identity, scene: nil,
                                                                canvas: toile, overlay: nil), size: toile)
        let peinte = try XCTUnwrap(ComposerLookPainter.photo(image, look: look, framing: .identity, scene: nil, canvas: toile))
        let rendue = Self.linear(CIImage(cgImage: peinte), size: toile)
        XCTAssertEqual(Self.pixel(graphe, x: 54, y: 96, width: 108).peak, Self.pixel(rendue, x: 54, y: 96, width: 108).peak,
                       accuracy: 0.02)
    }

    // MARK: - La chaîne complète

    /// L'encodeur seul : une base SDR et un graphe au-delà du blanc de référence donnent une carte
    /// de gain, et le lieu de la prise suit.
    func test_hdrEncoding_writesAGainMap_andCarriesTheTakeGPS() throws {
        guard #available(iOS 18.0, *) else { throw XCTSkip("La carte de gain s'écrit depuis iOS 18.") }
        let prise = try Self.hdrTake(width: 300, height: 400)
        let base = ComposerLookPainterTests.uniforme(width: 300, height: 400)
        let haute = CIImage(color: try Self.linearColor(2.4, 1.4, 0.5)).cropped(to: CGRect(x: 0, y: 0, width: 300, height: 400))
        let octets = try XCTUnwrap(ComposerHDRPhotoEncoding.encoded(base, hdr: haute, like: prise),
                                   "aucune carte de gain écrite depuis un graphe HDR (\(Self.system))")
        let source = try XCTUnwrap(CGImageSourceCreateWithData(octets as CFData, nil))
        let proprietes = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        XCTAssertNotNil(proprietes[kCGImagePropertyGPSDictionary], "le lieu de la prise suit la photo peinte")
    }

    /// La lecture : une prise HDR lue avec `expandToHDR` passe sa base là où elle est claire.
    /// Mesuré sur le runtime qui juge ; la chaîne complète en dépend.
    func test_headroom_ofAnHDRTake_isBrighterThanItsBase() throws {
        guard #available(iOS 18.0, *) else { throw XCTSkip("La carte de gain se lit depuis iOS 18.") }
        let prise = try Self.hdrTake(width: 300, height: 400)
        let lumiere = try XCTUnwrap(ComposerPhotoHeadroom.read(prise, size: CGSize(width: 300, height: 400)))
        let (haute, base) = Self.brightCorner(lumiere)
        // #22074 — expandToHDR relit la prise à un contentHeadroom de 1.0 sous iOS 26 (simulateur) : attente STRICTE,
        // elle rougit le jour où la lecture rend sa lumière, et se retire alors.
        XCTExpectFailure("#22074 : expandToHDR ne rend aucune lumière sous iOS 26", options: Self.underIOS26)
        XCTAssertGreaterThan(haute, base * 1.5, "expandToHDR : \(haute) contre \(base) (\(Self.system))")
    }

    func test_painted_hdrTake_withFilterAndFrame_keepsAGainMapAndItsExif() async throws {
        guard #available(iOS 18.0, *) else { throw XCTSkip("La carte de gain se lit et s'écrit depuis iOS 18.") }
        let prise = try Self.hdrTake(width: 300, height: 400)
        let debout = try XCTUnwrap(ComposerCaptureSession.uprightImage(prise))
        let lumiere = try XCTUnwrap(ComposerPhotoHeadroom.read(prise, size: CGSize(width: debout.width, height: debout.height)),
                                    "la prise HDR se lit avec sa lumière")
        let (haute, base) = Self.brightCorner(lumiere)
        guard haute > base * 1.5 else {
            throw XCTSkip("expandToHDR de ce runtime ne rend aucune lumière au-delà de la base (\(haute) contre \(base), "
                + "\(Self.system)) — capacité absente, mesurée ; voir test_headroom_ofAnHDRTake_isBrighterThanItsBase.")
        }
        let cadre = try XCTUnwrap(ComposerLookPainterTests.premierCadreDuCatalogue())
        let rendu = await ComposerPhotoRender.painted(debout, take: prise, look: ComposerPhotoLook(filter: .warm, frame: cadre),
                                                      framing: .identity, aspect: 300.0 / 400.0, person: auteur, date: date,
                                                      scenes: MockComposerLookSceneProvider())
        let octets = try XCTUnwrap(rendu?.data)
        XCTAssertTrue(ComposerPhotoHDRRule.carriesGainMap(octets), "une photo peinte d'une prise HDR reste HDR")
        let source = try XCTUnwrap(CGImageSourceCreateWithData(octets as CFData, nil))
        let proprietes = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        XCTAssertNotNil(proprietes[kCGImagePropertyGPSDictionary], "le lieu de la prise suit la photo peinte")
        XCTAssertEqual(proprietes[kCGImagePropertyPixelWidth] as? Int, rendu?.image.width)
    }

    func test_painted_sdrTake_staysSDR() async throws {
        let prise = try XCTUnwrap(ComposerPhotoEncodingTests.takeWithExif())
        let debout = try XCTUnwrap(ComposerCaptureSession.uprightImage(prise))
        let rendu = await ComposerPhotoRender.painted(debout, take: prise, look: ComposerPhotoLook(filter: .warm),
                                                      framing: .identity, aspect: 30.0 / 40.0, person: auteur, date: date,
                                                      scenes: MockComposerLookSceneProvider())
        let octets = try XCTUnwrap(rendu?.data)
        XCTAssertFalse(ComposerPhotoHDRRule.carriesGainMap(octets))
    }

    func test_session_paintsPhotosThroughTheHDRRender() throws {
        let prises = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureSession+Takes.swift")
        let edition = try ComposerCaptureTakesTests.code("Meeshy/Features/Composer/ComposerCaptureSession+Edit.swift")
        XCTAssertTrue(prises.contains("ComposerPhotoRender.painted(debout, take: data"), "la galerie du viseur")
        XCTAssertTrue(edition.contains("ComposerPhotoRender.painted(photo, take: prise"), "« Terminé » et ⬇︎")
        for code in [prises, edition] {
            XCTAssertFalse(code.contains("ComposerLookPainter.renderPhoto("), "aucune photo peinte hors de la voie HDR")
        }
    }

    // MARK: - Fabriques

    private static var underIOS26: XCTExpectedFailure.Options {
        let options = XCTExpectedFailure.Options()
        options.isEnabled = ProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 26
        return options
    }

    private static var system: String {
        let version = ProcessInfo.processInfo.operatingSystemVersion
        return "iOS\(version.majorVersion).\(version.minorVersion)"
    }

    /// Le pic de luminance du coin clair (haut droit en repère écran) : lu en HDR, puis sur la base.
    private static func brightCorner(_ lumiere: ComposerPhotoHeadroom) -> (hdr: Float, sdr: Float) {
        let taille = lumiere.hdr.extent.size
        let x = Int(taille.width) - 4
        let haute = pixel(linear(lumiere.hdr, size: taille), x: x, y: 3, width: Int(taille.width)).peak
        let base = pixel(linear(lumiere.sdr, size: taille), x: x, y: 3, width: Int(taille.width)).peak
        return (haute, base)
    }

    private static func headroom(gain: CGFloat, size: CGSize) throws -> ComposerPhotoHeadroom {
        let kernel = try XCTUnwrap(ComposerPhotoHeadroomKernel.shared)
        let cadre = CGRect(origin: .zero, size: size)
        let base = CIImage(color: try linearColor(0.5, 0.5, 0.5)).cropped(to: cadre)
        let haute = CIImage(color: try linearColor(0.5 * gain, 0.5 * gain, 0.5 * gain)).cropped(to: cadre)
        return ComposerPhotoHeadroom(hdr: haute, sdr: base, kernel: kernel)
    }

    /// Une couleur en valeurs LINÉAIRES : le gain se calcule dans l'espace de travail linéaire.
    private static func linearColor(_ red: CGFloat, _ green: CGFloat, _ blue: CGFloat) throws -> CIColor {
        let espace = try XCTUnwrap(CGColorSpace(name: CGColorSpace.extendedLinearSRGB))
        return try XCTUnwrap(CIColor(red: red, green: green, blue: blue, alpha: 1, colorSpace: espace))
    }

    /// Une prise HDR géolocalisée, écrite par Core Image (`.hdrImage`) : la voie qui pose une
    /// carte de gain sur le simulateur de la CI (#12498).
    @available(iOS 18.0, *)
    private static func hdrTake(width: Int, height: Int) throws -> Data {
        let lineaire = try XCTUnwrap(CGColorSpace(name: CGColorSpace.extendedLinearDisplayP3))
        let p3 = try XCTUnwrap(CGColorSpace(name: CGColorSpace.displayP3))
        let cadre = CGRect(x: 0, y: 0, width: width, height: height)
        let sombre = try XCTUnwrap(CIColor(red: 0.05, green: 0.1, blue: 0.2, alpha: 1, colorSpace: lineaire))
        let haute = try gradient(cadre, from: sombre, to: XCTUnwrap(CIColor(red: 4, green: 3, blue: 2, alpha: 1, colorSpace: lineaire)))
        let base = try gradient(cadre, from: sombre, to: XCTUnwrap(CIColor(red: 1, green: 0.8, blue: 0.5, alpha: 1, colorSpace: lineaire)))
            .settingProperties([kCGImagePropertyGPSDictionary: [
                kCGImagePropertyGPSLatitude: 48.8566, kCGImagePropertyGPSLatitudeRef: "N",
            ] as [CFString: Any]])
        let octets = try XCTUnwrap(CIContext().jpegRepresentation(of: base, colorSpace: p3, options: [
            .hdrImage: haute,
            CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String): 0.95,
        ]))
        XCTAssertTrue(ComposerPhotoHDRRule.carriesGainMap(octets), "fixture sans carte de gain")
        return octets
    }

    private static func gradient(_ cadre: CGRect, from sombre: CIColor, to clair: CIColor) throws -> CIImage {
        try XCTUnwrap(CIFilter(name: "CILinearGradient", parameters: [
            "inputPoint0": CIVector(x: 0, y: 0),
            "inputPoint1": CIVector(x: cadre.width, y: cadre.height),
            "inputColor0": sombre,
            "inputColor1": clair,
        ])?.outputImage?.cropped(to: cadre))
    }

    struct LinearPixel {
        let red: Float, green: Float, blue: Float, alpha: Float
        var peak: Float { max(red, green, blue) }
    }

    /// Les pixels en flottants linéaires étendus : au-delà de 1, la lumière HDR.
    private static func linear(_ image: CIImage, size: CGSize) -> [Float] {
        let largeur = Int(size.width), hauteur = Int(size.height)
        var pixels = [Float](repeating: 0, count: largeur * hauteur * 4)
        let espace = CGColorSpace(name: CGColorSpace.extendedLinearSRGB)!
        CIContext(options: [.workingFormat: CIFormat.RGBAh]).render(
            image, toBitmap: &pixels, rowBytes: largeur * 16, bounds: CGRect(origin: .zero, size: size),
            format: .RGBAf, colorSpace: espace)
        return pixels
    }

    /// `y` en repère ÉCRAN (0 en haut), comme `ComposerLookPainterTests.pixel`.
    private static func pixel(_ pixels: [Float], x: Int, y: Int, width: Int) -> LinearPixel {
        let i = (y * width + x) * 4
        return LinearPixel(red: pixels[i], green: pixels[i + 1], blue: pixels[i + 2], alpha: pixels[i + 3])
    }
}
