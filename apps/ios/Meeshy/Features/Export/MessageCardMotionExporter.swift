import Foundation
import AVFoundation
import ImageIO
import UniformTypeIdentifiers
import UIKit
import MeeshySDK
import MeeshyUI

/// Où une carte animée trouve ce qui bouge : ses vidéos, dont chaque image
/// remplace le poster, et la piste posée sous la carte.
nonisolated struct MessageCardMotionSource: Sendable {
    nonisolated struct Video: Sendable {
        let id: String
        let file: URL
        /// Elle suit l'extrait ; les autres bouclent sous lui, muettes.
        let leads: Bool
    }

    let videos: [Video]
    /// Ce qu'on entend — `nil` : la carte est muette.
    let sound: URL?
}

/// Une vidéo de la carte, lue image par image. Le générateur n'est lu que par
/// une tâche, une image après l'autre : jamais deux appels à la fois.
nonisolated struct MessageCardMotionTrack {
    let id: String
    let generator: AVAssetImageGenerator
    /// Où elle commence, en secondes.
    let start: Double
    /// La durée sur laquelle elle boucle — `nil` : elle suit l'extrait.
    let loop: Double?

    func moment(at time: Double) -> CMTime {
        let seconds = start + time
        return CMTime(seconds: loop.map { seconds.truncatingRemainder(dividingBy: $0) } ?? seconds, preferredTimescale: 600)
    }

    static func opened(_ source: MessageCardMotionSource, start: Double, framesPerSecond: Double, maxSize: CGSize) async -> [MessageCardMotionTrack] {
        var tracks: [MessageCardMotionTrack] = []
        for video in source.videos {
            let asset = AVURLAsset(url: video.file)
            var loop: Double?
            if !video.leads {
                guard let length = try? await asset.load(.duration), length.seconds.isFinite, length.seconds > 0 else { continue }
                loop = length.seconds
            }
            let generator = AVAssetImageGenerator(asset: asset)
            generator.appliesPreferredTrackTransform = true
            generator.maximumSize = maxSize
            let tolerance = CMTime(seconds: 0.5 / framesPerSecond, preferredTimescale: 600)
            generator.requestedTimeToleranceBefore = tolerance
            generator.requestedTimeToleranceAfter = tolerance
            tracks.append(MessageCardMotionTrack(id: video.id, generator: generator, start: video.leads ? start : 0, loop: loop))
        }
        return tracks
    }

    static func pictures(of tracks: [MessageCardMotionTrack], at time: Double, over pictures: MessageCardPictures) async -> MessageCardPictures {
        var painted = pictures
        for track in tracks {
            if let still = await MessageCardMotionExporter.still(from: track.generator, at: track.moment(at: time)) {
                painted = painted.replacing(track.id, with: still)
            }
        }
        return painted
    }
}

/// **UNE CARTE « IMAGINE » QUI BOUGE** (#8692, premier jet) — la même carte,
/// peinte image par image par le MÊME moteur (`MessageCardRenderer.frame`) :
///
/// - une VIDÉO jointe se joue dans son cadre — chaque image de la carte reçoit
///   l'image de la vidéo au même instant de l'EXTRAIT choisi ;
/// - un SON fait avancer sa représentation au VRAI temps écoulé (les barres
///   jouées s'allument, le minuteur compte, le spectre danse, la phrase dite
///   se surligne), et sa piste — coupée à l'extrait — est posée sous la vidéo (#8979) ;
/// - une vidéo choisie en FOND joue sous le voile, cadrée ; quand un autre média
///   mène l'extrait, elle boucle, muette (#26087).
///
/// Un GIF est écrit par ImageIO, une vidéo par `AVAssetWriter` (H.264), puis
/// assemblée avec sa piste par `AVAssetExportSession`. Chaque image est écrite
/// puis oubliée. Hors du MainActor ; l'annulation de la tâche arrête l'encodage
/// à l'image suivante et efface le fichier commencé.
nonisolated enum MessageCardMotionExporter {

    enum Failure: Error {
        case unsupported
        case frame
        case writer(Error?)
        case mux(Error?)
    }

    private nonisolated struct Film {
        let input: MessageCardInput
        let pictures: MessageCardPictures
        let plan: MessageCardMotionPlan
        let pixels: (width: Int, height: Int)
        let tracks: [MessageCardMotionTrack]
        let progress: @Sendable (Double) -> Void
    }

    /// - Parameter progress: appelé à chaque image, de 0 à 1 — jamais sur le MainActor.
    @concurrent
    static func export(
        input: MessageCardInput,
        pictures: MessageCardPictures,
        plan: MessageCardMotionPlan,
        source: MessageCardMotionSource,
        progress: @escaping @Sendable (Double) -> Void
    ) async throws -> URL {
        let size = MessageCardRenderer.size(of: input)
        let film = Film(
            input: input, pictures: pictures, plan: plan,
            pixels: plan.pixelSize(width: Double(size.width), height: Double(size.height)),
            tracks: await MessageCardMotionTrack.opened(source, start: plan.start, framesPerSecond: plan.fps, maxSize: CGSize(width: 1080, height: 1920)),
            progress: progress
        )
        let url = temporaryURL(plan.output)
        do {
            switch plan.output {
            case .image: throw Failure.unsupported
            case .gif: try await writeGIF(film, to: url)
            case .video: try await writeVideo(film, to: url)
            }
            guard plan.output == .video, let sound = source.sound else { return url }
            let heard = try await mux(video: url, soundFrom: sound, startingAt: plan.start)
            if heard != url { try? FileManager.default.removeItem(at: url) }
            return heard
        } catch {
            try? FileManager.default.removeItem(at: url)
            throw error
        }
    }

    // MARK: - Images

    /// Une image de la vidéo à `time`. Le générateur n'est lu que par la tâche
    /// d'encodage, une image après l'autre : jamais deux appels à la fois.
    static func still(from generator: AVAssetImageGenerator, at time: CMTime) async -> CGImage? {
        nonisolated(unsafe) let sequentialGenerator = generator
        return try? await sequentialGenerator.image(at: time).image
    }

    /// L'image `index` de la carte, à l'instant où elle s'affiche : chaque vidéo donne son image du même instant.
    private static func frame(_ index: Int, of film: Film) async throws -> CGImage {
        try Task.checkCancellation()
        let time = film.plan.time(ofFrame: index)
        let painted = await MessageCardMotionTrack.pictures(of: film.tracks, at: time, over: film.pictures)
        let rendered = autoreleasepool {
            MessageCardRenderer.frame(film.input.at(time: time), pictures: painted, pixelWidth: film.pixels.width, pixelHeight: film.pixels.height)
        }
        guard let rendered else { throw Failure.frame }
        return rendered
    }

    private static func temporaryURL(_ output: MessageCardOutput) -> URL {
        FileManager.default.temporaryDirectory
            .appendingPathComponent("meeshy-imagine-\(UUID().uuidString)")
            .appendingPathExtension(output.fileExtension)
    }

    // MARK: - GIF

    private static func writeGIF(_ film: Film, to url: URL) async throws {
        let plan = film.plan
        guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.gif.identifier as CFString, plan.frameCount, nil) else {
            throw Failure.writer(nil)
        }
        let loop = [kCGImagePropertyGIFDictionary as String: [kCGImagePropertyGIFLoopCount as String: 0]]
        CGImageDestinationSetProperties(destination, loop as CFDictionary)
        let delay = [kCGImagePropertyGIFDictionary as String: [kCGImagePropertyGIFDelayTime as String: 1 / plan.fps]]
        for index in 0..<plan.frameCount {
            let image = try await frame(index, of: film)
            CGImageDestinationAddImage(destination, image, delay as CFDictionary)
            film.progress(Double(index + 1) / Double(plan.frameCount))
        }
        guard CGImageDestinationFinalize(destination) else { throw Failure.writer(nil) }
    }

    // MARK: - Vidéo

    private static func writeVideo(_ film: Film, to url: URL) async throws {
        let pixels = film.pixels
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true
        let writerInput = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: pixels.width,
            AVVideoHeightKey: pixels.height,
        ])
        writerInput.expectsMediaDataInRealTime = false
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(
            assetWriterInput: writerInput,
            sourcePixelBufferAttributes: [
                kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32ARGB),
                kCVPixelBufferWidthKey as String: pixels.width,
                kCVPixelBufferHeightKey as String: pixels.height,
            ]
        )
        guard writer.canAdd(writerInput) else { throw Failure.writer(nil) }
        writer.add(writerInput)
        // `startSession` après un `startWriting` refusé lève une exception
        // Objective-C qu'aucun `catch` Swift ne rattrape (#7004).
        guard writer.startWriting() else { throw Failure.writer(writer.error) }
        writer.startSession(atSourceTime: .zero)
        do {
            for index in 0..<film.plan.frameCount {
                let image = try await frame(index, of: film)
                while !writerInput.isReadyForMoreMediaData {
                    guard writer.status == .writing else { throw Failure.writer(writer.error) }
                    try await Task.sleep(for: .milliseconds(4))
                }
                guard let buffer = pixelBuffer(from: image, width: pixels.width, height: pixels.height) else { throw Failure.frame }
                let time = CMTime(value: CMTimeValue(index), timescale: CMTimeScale(film.plan.fps.rounded()))
                guard adaptor.append(buffer, withPresentationTime: time) else { throw Failure.writer(writer.error) }
                film.progress(Double(index + 1) / Double(film.plan.frameCount))
            }
        } catch {
            writer.cancelWriting()
            throw error
        }
        writerInput.markAsFinished()
        writer.endSession(atSourceTime: CMTime(seconds: film.plan.duration, preferredTimescale: 600))
        await writer.finishWriting()
        guard writer.status == .completed else { throw Failure.writer(writer.error) }
    }

    static func pixelBuffer(from image: CGImage, width: Int, height: Int) -> CVPixelBuffer? {
        var buffer: CVPixelBuffer?
        let attributes: [String: Any] = [
            kCVPixelBufferCGImageCompatibilityKey as String: true,
            kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
        ]
        guard CVPixelBufferCreate(kCFAllocatorDefault, width, height, kCVPixelFormatType_32ARGB, attributes as CFDictionary, &buffer) == kCVReturnSuccess,
              let pixelBuffer = buffer else { return nil }
        CVPixelBufferLockBaseAddress(pixelBuffer, [])
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, []) }
        guard let context = CGContext(
            data: CVPixelBufferGetBaseAddress(pixelBuffer),
            width: width, height: height,
            bitsPerComponent: 8,
            bytesPerRow: CVPixelBufferGetBytesPerRow(pixelBuffer),
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue
        ) else { return nil }
        context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
        return pixelBuffer
    }

    // MARK: - Piste son

    /// Pose la piste son de `soundFrom` sous la vidéo muette — à partir de `start`,
    /// sur la durée de la vidéo. Sans piste son (une vidéo muette), la vidéo
    /// muette est la réponse juste.
    private static func mux(video: URL, soundFrom source: URL, startingAt start: Double) async throws -> URL {
        let composition = AVMutableComposition()
        let videoAsset = AVURLAsset(url: video)
        let soundAsset = AVURLAsset(url: source)
        guard let picture = try await videoAsset.loadTracks(withMediaType: .video).first,
              let pictureTrack = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            throw Failure.mux(nil)
        }
        let length = try await videoAsset.load(.duration)
        try pictureTrack.insertTimeRange(CMTimeRange(start: .zero, duration: length), of: picture, at: .zero)
        guard let sound = try await soundAsset.loadTracks(withMediaType: .audio).first,
              let soundTrack = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            return video
        }
        let soundLength = try await soundAsset.load(.duration)
        let from = CMTimeMinimum(CMTime(seconds: max(0, start), preferredTimescale: 600), soundLength)
        let heard = CMTimeMinimum(length, CMTimeSubtract(soundLength, from))
        guard heard > .zero else { return video }
        try soundTrack.insertTimeRange(CMTimeRange(start: from, duration: heard), of: sound, at: .zero)
        guard let session = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality) else {
            throw Failure.mux(nil)
        }
        let url = temporaryURL(.video)
        session.outputURL = url
        session.outputFileType = .mp4
        session.shouldOptimizeForNetworkUse = true
        await session.export()
        guard session.status == .completed, !Task.isCancelled else {
            try? FileManager.default.removeItem(at: url)
            try Task.checkCancellation()
            throw Failure.mux(session.error)
        }
        return url
    }
}
