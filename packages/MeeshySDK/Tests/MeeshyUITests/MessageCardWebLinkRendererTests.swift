import Testing
import Foundation
import UIKit
import MeeshySDK
@testable import MeeshyUI

/// Le lien peint à part (#25966) : l'image fixe, la vignette, l'image d'une
/// carte animée et la carte qui défile le montrent toutes au même endroit.
struct MessageCardWebLinkRendererTests {

    private static func input(_ form: ImagerLinkForm, reply: String = "À lire") throws -> MessageCardInput {
        let link = try #require(ImagerLink(in: "https://lemonde.fr/idees"))
        var input = MessageCardInput(
            quoted: nil, reply: MessageCardPart(author: "Jacques", text: reply),
            template: MessageCardTemplates.defaultID, handle: "jacques"
        )
        input.webLink = MessageCardWebLink(link, preview: ImagerLinkPreview(title: "Le titre", description: nil), form: form, place: .below,
                                           image: MessageCardMedia(id: MessageCardWebLink.mediaID, kind: .image, aspect: 1))
        return input
    }

    private static func pictures() throws -> MessageCardPictures {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let red = UIGraphicsImageRenderer(size: CGSize(width: 40, height: 40), format: format).image { context in
            UIColor.red.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 40, height: 40))
        }.cgImage
        return MessageCardPictures([MessageCardWebLink.mediaID: try #require(red)])
    }

    private static func isRed(_ image: CGImage, x: Double, y: Double) -> Bool {
        var pixel = [UInt8](repeating: 0, count: 4)
        pixel.withUnsafeMutableBytes { buffer in
            guard let context = CGContext(data: buffer.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return }
            context.draw(image, in: CGRect(x: -x, y: y - Double(image.height) + 1, width: Double(image.width), height: Double(image.height)))
        }
        return pixel[0] > 200 && pixel[1] < 60 && pixel[2] < 60
    }

    @Test(arguments: [ImagerLinkForm.card, .banner])
    func limageFixeLaVignetteEtLaCarteAnimeePeignentLApercuAuMemeEndroit(form: ImagerLinkForm) throws {
        let input = try Self.input(form)
        let pictures = try Self.pictures()
        let card = try #require(MessageCardRenderer.render(input, pictures: pictures))
        let zone = try #require(card.regions.first { $0.part == .webLink })
        let spot = (x: zone.x + 90, y: zone.y + 60)

        let still = try #require(UIImage(data: card.png)?.cgImage)
        #expect(Self.isRed(still, x: spot.x, y: spot.y))

        let thumbnail = try #require(MessageCardRenderer.thumbnail(input, width: 270, displayScale: 1, pictures: pictures)?.cgImage)
        #expect(Self.isRed(thumbnail, x: spot.x / 4, y: spot.y / 4))

        let frame = try #require(MessageCardRenderer.frame(input, pictures: pictures, pixelWidth: 540, pixelHeight: card.height / 2))
        #expect(Self.isRed(frame, x: spot.x / 2, y: spot.y / 2))
    }

    @Test func laCarteQuiDefilePeintLeLienAuBoutDuTexte() throws {
        let input = try Self.input(.card, reply: String(repeating: "Une ligne assez longue pour défiler longtemps. ", count: 200))
        let layout = MessageCardRenderer.scrollLayout(input)
        let zone = try #require(layout.regions.first { $0.part == .webLink })
        let viewport = layout.viewportHeight ?? layout.height
        let offset = zone.y - viewport / 2
        let frame = try #require(MessageCardRenderer.scrollFrame(layout, input: input, pictures: try Self.pictures(), offset: offset,
                                                                 pixelWidth: Int(layout.width), pixelHeight: Int(viewport)))
        #expect(Self.isRed(frame, x: zone.x + 90, y: viewport / 2 + 60))
    }

    @Test func seulsLesCoinsDemandesSArrondissent() {
        let path = MessageCardRenderer.outline(CGRect(x: 0, y: 0, width: 100, height: 100), radius: 30, corners: .left)
        #expect(!path.contains(CGPoint(x: 2, y: 2)))
        #expect(!path.contains(CGPoint(x: 2, y: 98)))
        #expect(path.contains(CGPoint(x: 98, y: 2)))
        #expect(path.contains(CGPoint(x: 98, y: 98)))
    }

    @Test func laPastillePeintSaChaine() throws {
        let input = try Self.input(.chip)
        let card = try #require(MessageCardRenderer.render(input))
        #expect(card.regions.contains { $0.part == .webLink })
    }
}
