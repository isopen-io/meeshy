import XCTest
import AVFoundation
import CoreVideo
@testable import Meeshy

/// **La photo garde tout le capteur, la vidéo son 16:9** (OPUS-1, OPUS-12) : en
/// photo, l'objectif prend un format 4:3 aux trames de la taille de l'aperçu 1080p,
/// dont la photo native est la plus grande sous le plafond de 12 Mpx.
final class CameraCaptureFormatTests: XCTestCase {

    private static let plein = kCVPixelFormatType_420YpCbCr8BiPlanarFullRange
    private static let video = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
    private static let dixBits = kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange

    private func dims(_ width: Int32, _ height: Int32) -> CameraPhotoDimensions {
        CameraPhotoDimensions(width: width, height: height)
    }

    private func format(_ width: Int32, _ height: Int32, fps: Double = 30, photos: [CameraPhotoDimensions],
                        pixels: FourCharCode = CameraCaptureFormatTests.plein) -> CameraFormatCandidate {
        CameraFormatCandidate(dimensions: dims(width, height), maxFrameRate: fps, photoDimensions: photos, pixelFormat: pixels)
    }

    /// Une liste à la manière d'un iPhone récent : le 16:9 du préréglage, les 4:3 de l'aperçu et le 48 Mpx.
    private var objectif: [CameraFormatCandidate] {
        [format(1920, 1080, fps: 60, photos: [dims(1920, 1080), dims(4032, 2268)]),
         format(1440, 1080, photos: [dims(1440, 1080), dims(4032, 3024)], pixels: Self.video),
         format(1920, 1440, photos: [dims(1920, 1440), dims(4032, 3024)], pixels: Self.video),
         format(1920, 1440, photos: [dims(1920, 1440), dims(4032, 3024), dims(8064, 6048)]),
         format(4032, 3024, photos: [dims(4032, 3024), dims(8064, 6048)])]
    }

    func test_photoFormat_isFourByThree_fullRange_atThePreviewSize() {
        XCTAssertEqual(CameraCaptureFormatRule.photoFormat(among: objectif), 3,
                       "4:3, trames 1920×1440, pleine dynamique, photo native 4032×3024")
    }

    func test_photoFormat_neverTakesASixteenByNineFormat() {
        let seulement = [format(1920, 1080, fps: 60, photos: [dims(1920, 1080), dims(4032, 2268)])]
        XCTAssertNil(CameraCaptureFormatRule.photoFormat(among: seulement), "sans 4:3, le préréglage reste")
    }

    func test_photoFormat_neverPaintsFramesHeavierThanThePreview() {
        let lourd = [format(4032, 3024, photos: [dims(4032, 3024)])]
        XCTAssertNil(CameraCaptureFormatRule.photoFormat(among: lourd), "des trames de 12 Mpx chaufferaient le viseur")
    }

    func test_photoFormat_neverTakesFramesSofterThanThePreview() {
        XCTAssertNil(CameraCaptureFormatRule.photoFormat(among: [format(640, 480, photos: [dims(4032, 3024)])]))
    }

    func test_photoFormat_refusesTenBitsAndSlowFormats() {
        XCTAssertNil(CameraCaptureFormatRule.photoFormat(among: [format(1920, 1440, photos: [dims(4032, 3024)], pixels: Self.dixBits)]),
                     "un format 10 bits changerait l'espace des looks")
        XCTAssertNil(CameraCaptureFormatRule.photoFormat(among: [format(1920, 1440, fps: 24, photos: [dims(4032, 3024)])]))
    }

    func test_photoFormat_prefersTheLargerNativePhoto_overTheSharperFrames() {
        let formats = [format(1920, 1440, photos: [dims(1920, 1440), dims(3264, 2448)]),
                       format(1440, 1080, photos: [dims(1440, 1080), dims(4032, 3024)])]
        XCTAssertEqual(CameraCaptureFormatRule.photoFormat(among: formats), 1)
    }

    func test_nativePhoto_staysUnderTheCeiling_andAtTheFormatsProportions() {
        let objectif = format(1920, 1440, photos: [dims(1920, 1440), dims(4032, 2268), dims(4032, 3024), dims(8064, 6048)])
        XCTAssertEqual(CameraCaptureFormatRule.nativePhoto(of: objectif), dims(4032, 3024))
    }

    func test_nativePhoto_withOnlyTheLargeSensor_isNone() {
        XCTAssertNil(CameraCaptureFormatRule.nativePhoto(of: format(1920, 1440, photos: [dims(8064, 6048)])))
    }

    // MARK: - Le vœu

    func test_wish_startsOnPhoto_andKeepsTheLastKind() {
        let voeu = CameraCaptureFormatWish()
        XCTAssertEqual(voeu.kind, .photo, "la plupart des viseurs s'ouvrent pour une photo")
        voeu.want(.video)
        XCTAssertEqual(voeu.kind, .video)
    }

    func test_want_withoutAnInput_changesNothing_butRemembersTheKind() {
        let session = AVCaptureSession()
        let voeu = CameraCaptureFormatWish()
        XCTAssertFalse(CameraCaptureFormatInstaller.want(.video, wish: voeu, session: session, photoOutput: AVCapturePhotoOutput()))
        XCTAssertEqual(voeu.kind, .video, "la bascule suivante reposera la vidéo")
    }

    // MARK: - Le câblage

    private static let racine = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent()

    private func source(_ chemin: String) throws -> String {
        AppSourceGuard.stripComments(try String(contentsOf: Self.racine.appendingPathComponent(chemin), encoding: .utf8))
    }

    func test_arming_posesTheFormatOfTheMode_beforeTheSessionRuns() throws {
        let code = try source("Meeshy/Features/Main/Components/CameraModel.swift")
        let debut = try XCTUnwrap(code.range(of: "private func setupSession("))
        let fin = try XCTUnwrap(code.range(of: "private func prepareSession(", range: debut.upperBound..<code.endIndex))
        let armement = code[debut.upperBound..<fin.lowerBound]
        let format = try XCTUnwrap(armement.range(of: "wantCaptureFormat(filming ? .video : .photo)"))
        let lancement = try XCTUnwrap(armement.range(of: "setRunning(true"))
        XCTAssertLessThan(format.lowerBound, lancement.lowerBound, "le premier cadre est déjà au format de la prise")
    }

    func test_aSwitchedLens_takesTheWantedFormat() throws {
        let code = try source("Meeshy/Features/Main/Components/CameraModel.swift")
        let debut = try XCTUnwrap(code.range(of: "private func swapLens("))
        XCTAssertTrue(code[debut.upperBound...].prefix(900).contains("CameraCaptureFormatInstaller.reapply(captureFormat"))
    }

    func test_aVideo_returnsToSixteenByNine_beforeItsFirstSegment() throws {
        let code = try source("Meeshy/Features/Main/Components/CameraModel+Video.swift")
        let debut = try XCTUnwrap(code.range(of: "func startRecording(whileWanted"))
        let format = try XCTUnwrap(code.range(of: "await settleCaptureFormat(.video)", range: debut.upperBound..<code.endIndex))
        let ouverture = try XCTUnwrap(code.range(of: "openRecording()", range: debut.upperBound..<code.endIndex))
        XCTAssertLessThan(format.lowerBound, ouverture.lowerBound)
    }

    func test_photosReceivesTheNativeBytes_neverTheBoundedCopy() throws {
        let code = try source("Meeshy/Features/Main/Components/CameraModel+PhotoCapture.swift")
        XCTAssertTrue(code.contains("PhotoLibraryManager.shared.saveImageFile(original, fileName: nom)"),
                      "l'original dans Photos est la prise native, pas la copie de 2560 px débruitée (OPUS-12)")
        XCTAssertTrue(code.contains("self.capturedPhotoData = data"), "la retouche et l'envoi gardent la copie bornée")
    }
}
