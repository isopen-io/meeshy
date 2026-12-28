import SwiftUI
import Testing
import UIKit
@testable import MeeshyUI

/// #26542 — un toast qui porte un geste se lit en entier, du texte courant au plus grand.
@MainActor
@Suite("FeedbackToastWholeText")
struct FeedbackToastWholeTextTests {
    private static let width: CGFloat = 370

    private func height(_ message: String, action: String?, at type: DynamicTypeSize) -> CGFloat {
        let toast = FeedbackToast(message: message, type: .success, actionLabel: action)
        return UIHostingController(rootView: FeedbackToastView(toast: toast).dynamicTypeSize(type))
            .sizeThatFits(in: CGSize(width: Self.width, height: 3_000)).height
    }

    private static let message = "3 Medien im Kernel aufbewahrt, aus der Fotogalerie"
    private static let action = "3 Originale aus Fotos löschen"

    @Test("a longer message or a longer verb always takes more room, so neither is cut",
          arguments: [DynamicTypeSize.large, .xxxLarge, .accessibility5])
    func actionToast_isNeverCut(_ type: DynamicTypeSize) {
        let base = height(Self.message, action: Self.action, at: type)
        #expect(height("\(Self.message) \(Self.message) \(Self.message)", action: Self.action, at: type) > base)
        #expect(height(Self.message, action: "\(Self.action) \(Self.action) \(Self.action)", at: type) > base)
    }

    @Test("a plain message keeps its two lines, except at accessibility sizes")
    func plainToast_isBounded_exceptAtAccessibilitySizes() {
        let long = String(repeating: "\(Self.message) ", count: 3), longer = String(repeating: "\(Self.message) ", count: 6)
        #expect(height(long, action: nil, at: .large) == height(longer, action: nil, at: .large))
        #expect(height(long, action: nil, at: .accessibility5) < height(longer, action: nil, at: .accessibility5))
    }

    @Test("at the largest text the verb sits under the message, on its own line")
    func largestText_stacksTheVerb() {
        let alone = height("Gardé", action: nil, at: .accessibility5)
        #expect(height("Gardé", action: "Ouvrir", at: .accessibility5) > alone)
        #expect(height("Gardé", action: "Ouvrir", at: .large) == height("Gardé", action: nil, at: .large))
    }
}
