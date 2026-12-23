import Foundation
import AVFoundation
import UIKit
import ImageIO
import UniformTypeIdentifiers
import MeeshySDK
import MeeshyUI

/// Une vidéo qui s'anime SOUS la carte qui défile : celle du message, ou le
/// fond choisi — elle boucle tant que le texte passe.
nonisolated struct MessageCardScrollVideo: Sendable {
    let id: String
    let file: URL
}

/// **UN MESSAGE LONG QUI DÉFILE EN VIDÉO** (#18671) — la carte est mise en
/// page UNE fois sans plafond, le texte à sa taille naturelle, puis chaque
/// image la décale sous la fenêtre du format, à la vitesse choisie. Le fond,
/// son voile et le filigrane « Meeshy @pseudo » restent fixes.
///
/// En vidéo : H.264, 30 images par seconde. En GIF (#18806) : ImageIO, au grain
/// du plan (10 images par seconde, demi-résolution, 30 s au plus). Toujours hors
/// du MainActor ; l'annulation de la tâche arrête l'encodage à l'image suivante.
nonisolated enum MessageCardScrollExporter {

    enum Failure: Error {
        case nothingToScroll
        case frame
        case writer(Error?)
    }

    @concurrent
    static func export(
        input: MessageCardInput,
        pictures: MessageCardPictures,
        speed: MessageCardScrollSpeed,
        output: MessageCardOutput = .video,
        videos: [MessageCardScrollVideo],
        progress: @escaping @Sendable (Double) -> Void
    ) async throws -> URL {
        let layout = MessageCardRenderer.scrollLayout(input)
        let viewport = layout.viewportHeight ?? layout.height
        guard let plan = MessageCardScrollPlan.of(contentHeight: layout.height, viewportHeight: viewport, speed: speed, output: output) else {
            throw Failure.nothingToScroll
        }
        let pixels = (width: even(layout.width * plan.pixelScale), height: even(viewport * plan.pixelScale))
        let clips = await MessageCardMotionTrack.opened(
            MessageCardMotionSource(videos: videos.map { .init(id: $0.id, file: $0.file, leads: false) }, sound: nil),
            start: 0, framesPerSecond: plan.framesPerSecond, maxSize: CGSize(width: 1080, height: 1920)
        )
        if plan.output == .gif {
            return try await writeGIF(layout: layout, input: input, pictures: pictures, plan: plan, pixels: pixels, clips: clips, progress: progress)
        }
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("meeshy-scroll-\(UUID().uuidString)")
            .appendingPathExtension(MessageCardOutput.video.fileExtension)
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true
        let writerInput = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: pixels.width,
            AVVideoHeightKey: pixels.height,
        ])
        writerInput.expectsMediaDataInRealTime = false
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: writerInput, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32ARGB),
            kCVPixelBufferWidthKey as String: pixels.width,
            kCVPixelBufferHeightKey as String: pixels.height,
        ])
        guard writer.canAdd(writerInput) else { throw Failure.writer(nil) }
        writer.add(writerInput)
        guard writer.startWriting() else { throw Failure.writer(writer.error) }
        writer.startSession(atSourceTime: .zero)
        do {
            for index in 0..<plan.frameCount {
                try Task.checkCancellation()
                let time = plan.time(ofFrame: index)
                let painted = await MessageCardMotionTrack.pictures(of: clips, at: time, over: pictures)
                let image = autoreleasepool {
                    MessageCardRenderer.scrollFrame(layout, input: input, pictures: painted, offset: plan.offset(at: time),
                                                    pixelWidth: pixels.width, pixelHeight: pixels.height)
                }
                guard let image, let buffer = MessageCardMotionExporter.pixelBuffer(from: image, width: pixels.width, height: pixels.height) else {
                    throw Failure.frame
                }
                while !writerInput.isReadyForMoreMediaData {
                    try await Task.sleep(for: .milliseconds(4))
                }
                adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(index), timescale: CMTimeScale(plan.framesPerSecond)))
                progress(Double(index + 1) / Double(plan.frameCount))
            }
        } catch {
            writer.cancelWriting()
            try? FileManager.default.removeItem(at: url)
            throw error
        }
        writerInput.markAsFinished()
        writer.endSession(atSourceTime: CMTime(seconds: plan.duration, preferredTimescale: 600))
        await writer.finishWriting()
        guard writer.status == .completed else { throw Failure.writer(writer.error) }
        return url
    }

    /// Le GIF qui défile : les mêmes images que la vidéo, au grain du plan, en boucle infinie.
    private static func writeGIF(
        layout: MessageCardLayout,
        input: MessageCardInput,
        pictures: MessageCardPictures,
        plan: MessageCardScrollPlan,
        pixels: (width: Int, height: Int),
        clips: [MessageCardMotionTrack],
        progress: @escaping @Sendable (Double) -> Void
    ) async throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent("meeshy-scroll-\(UUID().uuidString)")
            .appendingPathExtension(MessageCardOutput.gif.fileExtension)
        guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.gif.identifier as CFString, plan.frameCount, nil) else {
            throw Failure.writer(nil)
        }
        let loop = [kCGImagePropertyGIFDictionary as String: [kCGImagePropertyGIFLoopCount as String: 0]]
        CGImageDestinationSetProperties(destination, loop as CFDictionary)
        let delay = [kCGImagePropertyGIFDictionary as String: [kCGImagePropertyGIFDelayTime as String: 1 / plan.framesPerSecond]]
        do {
            for index in 0..<plan.frameCount {
                try Task.checkCancellation()
                let time = plan.time(ofFrame: index)
                let painted = await MessageCardMotionTrack.pictures(of: clips, at: time, over: pictures)
                let image = autoreleasepool {
                    MessageCardRenderer.scrollFrame(layout, input: input, pictures: painted, offset: plan.offset(at: time),
                                                    pixelWidth: pixels.width, pixelHeight: pixels.height)
                }
                guard let image else { throw Failure.frame }
                CGImageDestinationAddImage(destination, image, delay as CFDictionary)
                progress(Double(index + 1) / Double(plan.frameCount))
            }
        } catch {
            try? FileManager.default.removeItem(at: url)
            throw error
        }
        guard CGImageDestinationFinalize(destination) else {
            try? FileManager.default.removeItem(at: url)
            throw Failure.writer(nil)
        }
        return url
    }

    private static func even(_ value: Double) -> Int {
        let rounded = Int(value.rounded())
        return rounded - rounded % 2
    }
}
