import Testing
import UIKit
@testable import MeeshyUI

/// **Le survol au pointeur ne se construit que là où un pointeur survole** (#24180).
///
/// Mesuré sur iPhone 18 Pro Max, build Release, à l'instrument SwiftUI : 2 581 primitives de survol
/// (`CustomHoverEffectPrimitiveViewModifier`) mises à jour dans les trois premières secondes, 38 ms,
/// pour un effet que l'iPhone n'affiche jamais. iPad, Mac et Vision gardent l'aimantation et le
/// soulèvement à l'identique.
@Suite("MeeshyPointerCapability")
struct MeeshyPointerCapabilityTests {

    @Test("seuls l'iPad, le Mac et Vision survolent")
    func only_pointer_platforms_hover() {
        #expect(MeeshyPointerCapability.hovers(idiom: .pad))
        #expect(MeeshyPointerCapability.hovers(idiom: .mac))
        if #available(iOS 17.0, *) { #expect(MeeshyPointerCapability.hovers(idiom: .vision)) }
        #expect(!MeeshyPointerCapability.hovers(idiom: .phone))
        #expect(!MeeshyPointerCapability.hovers(idiom: .tv))
        #expect(!MeeshyPointerCapability.hovers(idiom: .carPlay))
    }

    @Test("chaque entrée du survol consulte la capacité avant de poser une primitive")
    func every_hover_entry_consults_the_capability() throws {
        let sources = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI")
        let pointer = try String(contentsOf: sources.appendingPathComponent("Primitives/PointerInteractive.swift"), encoding: .utf8)
        let hover = try String(contentsOf: sources.appendingPathComponent("Kit/MeeshySelectionFeedbackHover.swift"), encoding: .utf8)

        #expect(pointer.components(separatedBy: "MeeshyPointerCapability.current").count - 1 >= 2,
                "le surlignage et le pointeur de redimensionnement")
        #expect(hover.components(separatedBy: "MeeshyPointerCapability.current").count - 1 >= 2,
                "l'aimantation et le suivi du survol")
    }
}
