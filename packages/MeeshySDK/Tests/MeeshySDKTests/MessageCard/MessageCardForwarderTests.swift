import Foundation
import Testing
@testable import MeeshySDK

/// « Transféré par @pseudo · date » (#26305) : facultative, éteinte par défaut,
/// posée dans la marge basse sans toucher au reste de la carte.
struct MessageCardForwarderTests {

    private static let line = "Transféré par @awa · 24 décembre 2026"

    private static func measure(_ text: String, _ font: MessageCardFont) -> Double { Double(text.count) * font.size * 0.5 }

    private static func input(line: String? = line, media: [MessageCardMedia] = [], disposition: MessageCardDisposition = .standard) -> MessageCardInput {
        var input = MessageCardInput(quoted: nil, reply: MessageCardPart(author: "Jacques", text: "Chez Lina !"),
                                     template: MessageCardTemplates.defaultID, handle: "awa", media: media, disposition: disposition)
        input.forwardedBy = line
        return input
    }

    private static func layout(_ input: MessageCardInput) -> MessageCardLayout { MessageCardLayout.make(input, measure: measure) }

    private static func signature(_ layout: MessageCardLayout) -> MessageCardTextOp? {
        guard case let .text(text)? = layout.ops.last else { return nil }
        return text
    }

    @Test func format_theLineIsOffByDefault_andSurvivesStorage() {
        #expect(!MessageCardFormat.initial.showForwarder)
        #expect(!MessageCardFormat.initial.serialized.contains("showForwarder"))
        var format = MessageCardFormat.initial
        format[.showForwarder] = true
        #expect(MessageCardFormat.parse(format.serialized) == format)
    }

    @Test func aModel_keepsTheChoice() {
        var format = MessageCardFormat.initial
        format.showForwarder = true
        #expect(MessageCardModels.builtIn.allSatisfy { $0.applied(to: format).showForwarder })
    }

    @Test func mention_neverDoublesTheAt_andNeedsAHandle() {
        #expect(MessageCardForwarder.mention("awa") == "\u{2068}@awa\u{2069}")
        #expect(MessageCardForwarder.mention("@awa") == "\u{2068}@awa\u{2069}")
        #expect(MessageCardForwarder.mention(" ") == nil)
        #expect(MessageCardForwarder.mention(nil) == nil)
    }

    @Test func withoutTheLine_theCardIsUntouched() {
        #expect(Self.layout(Self.input(line: nil)) == Self.layout(Self.input(line: "  ")))
    }

    @Test func theLine_sitsInTheBottomMargin_ofEveryFormat_andMovesNothing() {
        for aspect in MessageCardAspect.allCases {
            let disposition = MessageCardDisposition(aspect: aspect)
            let plain = Self.layout(Self.input(line: nil, disposition: disposition))
            let signed = Self.layout(Self.input(disposition: disposition))
            #expect(Array(signed.ops.dropLast()) == plain.ops)
            #expect(signed.height == plain.height)
            #expect(signed.watermark == plain.watermark)
            let text = Self.signature(signed)
            #expect(text?.text == Self.line)
            #expect(text?.align == .center)
            let margin = MessageCardCanvas.of(aspect, verticalHeader: false).padY
            #expect((text?.y ?? 0) - 26 > signed.height - margin)
            #expect((text?.y ?? .infinity) < signed.height - MessageCardDecorator.borderInset)
        }
    }

    @Test func aLongHandle_isCutToTheCard() {
        let text = Self.signature(Self.layout(Self.input(line: "Transféré par @" + String(repeating: "a", count: 200))))
        #expect(text?.text.hasSuffix("…") == true)
        #expect(Self.measure(text?.text ?? "", MessageCardForwarder.font) <= MessageCardLayout.cardWidth)
    }

    @Test func aSoundInTheBackdrop_keepsItsClockReadable() {
        let voice = MessageCardMedia(id: "a1", kind: .audio, duration: 90, name: "Mémo")
        let text = Self.signature(Self.layout(Self.input(media: [voice], disposition: MessageCardDisposition(mediaLayout: .backdrop))))
        #expect(text?.align == .left)
    }

    @Test func input_carriesTheLine_onlyWhenTheFormatAsksForIt_andAtEveryInstant() {
        let subject = MessageCardSubject(quoted: nil, reply: MessageCardPart(author: "Jacques", text: "Chez Lina !"),
                                         sentAt: Date(timeIntervalSince1970: 1_789_999_000))
        func input(_ format: MessageCardFormat) -> MessageCardInput {
            MessageCardInput.of(subject: subject, format: format, handle: "awa", conversationTitle: nil, anonymousLabel: "Anonyme",
                                formatDate: { _ in "" }, forwardedBy: Self.line)
        }
        var asked = MessageCardFormat.initial
        asked.showForwarder = true
        #expect(input(.initial).forwardedBy == nil)
        #expect(input(asked).forwardedBy == Self.line)
        #expect(input(asked).at(time: 2).clipped(to: nil).forwardedBy == Self.line)
    }
}
