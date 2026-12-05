import AVFoundation
import CoreMedia
import CoreVideo
import os
import MeeshySDK

/// Ce que la prise attend de l'objectif (OPUS-1, OPUS-12) : une photo garde tout
/// le capteur 4:3, une vidéo le 16:9 du préréglage `.high`.
nonisolated enum CameraCaptureFormatKind: Equatable, Sendable {
    case photo
    case video
}

/// Un format de l'objectif, réduit à ce que la règle lit.
nonisolated struct CameraFormatCandidate: Equatable, Sendable {
    /// Les dimensions des trames du format (aperçu, effets, vidéo).
    let dimensions: CameraPhotoDimensions
    let maxFrameRate: Double
    let photoDimensions: [CameraPhotoDimensions]
    /// Le sous-type des pixels (`420f`, `420v`, `x420`…).
    let pixelFormat: FourCharCode
}

/// **La photo garde tout le capteur** (décision de Jacques sur OPUS-12) : le
/// préréglage `.high` sert un format 16:9 qui ampute le capteur 4:3 d'un quart de
/// son champ. En photo, l'objectif prend un format 4:3 dont les trames restent de
/// la taille de l'aperçu 1080p (la chauffe du viseur ne change pas) et dont la
/// photo native est la plus grande sous `CameraPhotoTuning.nativeCeiling`.
nonisolated enum CameraCaptureFormatRule {

    static let minimumFrameRate: Double = 30
    /// Le petit côté d'une trame : jamais moins net que l'aperçu 1080p.
    static let minimumShortSide: Int32 = 1080
    /// Le grand côté d'une trame : jamais plus lourd à peindre que l'aperçu 1080p.
    static let maximumLongSide: Int32 = 1920
    /// 8 bits seulement : un format 10 bits (HDR) changerait l'espace des looks.
    static let eightBitFormats: [FourCharCode] = [kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
                                                  kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange]

    /// L'indice du format photo parmi `formats` ; `nil` ⇒ aucun ne convient, le
    /// préréglage `.high` reste (la photo est alors 16:9, comme avant).
    static func photoFormat(among formats: [CameraFormatCandidate]) -> Int? {
        let eligibles = formats.indices.filter { serves(formats[$0]) }
        return eligibles.max { rank(formats[$0]) < rank(formats[$1]) }
    }

    /// La photo native qu'un format sert à ses proportions, sous le plafond.
    static func nativePhoto(of format: CameraFormatCandidate) -> CameraPhotoDimensions? {
        format.photoDimensions
            .filter { CameraPhotoTuning.sameAspect($0, format.dimensions) && $0.area <= CameraPhotoTuning.nativeCeiling.area }
            .max { $0.area < $1.area }
    }

    private static func serves(_ format: CameraFormatCandidate) -> Bool {
        let (petit, grand) = (min(format.dimensions.width, format.dimensions.height),
                              max(format.dimensions.width, format.dimensions.height))
        return CameraPhotoTuning.sameAspect(format.dimensions, CameraPhotoDimensions(width: 4, height: 3))
            && format.maxFrameRate >= minimumFrameRate
            && petit >= minimumShortSide && grand <= maximumLongSide
            && eightBitFormats.contains(format.pixelFormat)
            && nativePhoto(of: format) != nil
    }

    /// La plus grande photo native d'abord, puis la pleine dynamique (`420f`, celle
    /// du préréglage), puis la trame la plus nette.
    private static func rank(_ format: CameraFormatCandidate) -> (Int64, Int, Int64) {
        (nativePhoto(of: format)?.area ?? 0,
         format.pixelFormat == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange ? 1 : 0,
         format.dimensions.area)
    }
}

/// Le format voulu, lu et écrit sur la file de la session ; la photo par défaut :
/// la plupart des viseurs s'ouvrent pour une photo.
nonisolated final class CameraCaptureFormatWish: Sendable {
    private let state = OSAllocatedUnfairLock(initialState: CameraCaptureFormatKind.photo)

    var kind: CameraCaptureFormatKind { state.withLock { $0 } }

    func want(_ kind: CameraCaptureFormatKind) {
        state.withLock { $0 = kind }
    }
}

/// **Le format de la prise posé sur l'objectif en place** — sur la file de la session.
nonisolated enum CameraCaptureFormatInstaller {

    /// Retient `kind` puis le pose : la photo prend le format 4:3 de la règle, la
    /// vidéo revient au préréglage `.high`. Le zoom affiché ne bouge pas, et le plan
    /// photo suit le nouveau format. `true` ⇒ le format a changé.
    @discardableResult
    static func want(_ kind: CameraCaptureFormatKind, wish: CameraCaptureFormatWish,
                     session: AVCaptureSession, photoOutput: AVCapturePhotoOutput) -> Bool {
        wish.want(kind)
        return apply(kind, session: session, photoOutput: photoOutput)
    }

    /// Repose le format voulu sur un objectif qui vient d'entrer (bascule avant/arrière).
    @discardableResult
    static func reapply(_ wish: CameraCaptureFormatWish, session: AVCaptureSession,
                        photoOutput: AVCapturePhotoOutput) -> Bool {
        apply(wish.kind, session: session, photoOutput: photoOutput)
    }

    private static func apply(_ kind: CameraCaptureFormatKind, session: AVCaptureSession,
                              photoOutput: AVCapturePhotoOutput) -> Bool {
        let entree = session.inputs.compactMap { $0 as? AVCaptureDeviceInput }.first { $0.device.hasMediaType(.video) }
        guard let device = entree?.device else { return false }
        let zoom = device.videoZoomFactor
        let change: Bool
        switch kind {
        case .video:
            change = session.sessionPreset != .high && session.canSetSessionPreset(.high)
            if change {
                session.beginConfiguration()
                session.sessionPreset = .high
                session.commitConfiguration()
            }
        case .photo:
            let formats = device.formats
            let choisi = CameraCaptureFormatRule.photoFormat(among: formats.map(candidate)).map { formats[$0] }
            change = choisi.map { $0 != device.activeFormat } ?? false
            if change, let choisi { activate(choisi, on: device) }
        }
        guard change else { return false }
        keepZoom(zoom, on: device)
        CameraPhotoTuning.confirm(photoOutput, in: session, for: device)
        return true
    }

    private static func candidate(_ format: AVCaptureDevice.Format) -> CameraFormatCandidate {
        CameraFormatCandidate(
            dimensions: CameraPhotoDimensions(CMVideoFormatDescriptionGetDimensions(format.formatDescription)),
            maxFrameRate: format.videoSupportedFrameRateRanges.map(\.maxFrameRate).max() ?? 0,
            photoDimensions: format.supportedMaxPhotoDimensions.map(CameraPhotoDimensions.init),
            pixelFormat: CMFormatDescriptionGetMediaSubType(format.formatDescription))
    }

    /// Poser `activeFormat` fait passer la session en `.inputPriority` : elle le garde.
    private static func activate(_ format: AVCaptureDevice.Format, on device: AVCaptureDevice) {
        do {
            try device.lockForConfiguration()
            device.activeFormat = format
            device.unlockForConfiguration()
        } catch {
            Logger.media.error("Photo format refused: \(error.localizedDescription, privacy: .public)")
        }
    }

    /// Un format neuf remet le zoom à son défaut : celui qu'on regardait revient.
    private static func keepZoom(_ factor: CGFloat, on device: AVCaptureDevice) {
        let borne = min(device.maxAvailableVideoZoomFactor, max(device.minAvailableVideoZoomFactor, factor))
        guard device.videoZoomFactor != borne else { return }
        do {
            try device.lockForConfiguration()
            device.videoZoomFactor = borne
            device.unlockForConfiguration()
        } catch {
            Logger.media.error("Zoom kept after format change failed: \(error.localizedDescription, privacy: .public)")
        }
    }
}
