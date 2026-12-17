import SwiftUI
import UIKit

nonisolated public enum MeeshyPointerShape: Shape, Equatable, Sendable {
    case roundedRect(cornerRadius: CGFloat)
    case capsule
    case circle

    /// La zone de survol épouse la rangée elle-même, sans arrondi : une tuile
    /// de grille ou une rangée pleine largeur.
    public static let rectangle: MeeshyPointerShape = .roundedRect(cornerRadius: .zero)

    public func path(in rect: CGRect) -> Path {
        switch self {
        case .roundedRect(let cornerRadius):
            return RoundedRectangle(cornerRadius: max(0, cornerRadius), style: .continuous).path(in: rect)
        case .capsule:
            return Capsule(style: .continuous).path(in: rect)
        case .circle:
            return Circle().path(in: rect)
        }
    }
}

/// **Le survol au pointeur ne se construit que là où un pointeur survole** (#24180).
///
/// Mesuré sur iPhone 18 Pro Max, build Release : 2 581 primitives de survol mises à jour dans les
/// trois premières secondes, 38 ms, pour un effet que l'iPhone n'affiche jamais. L'idiome ne change
/// pas pendant la vie du processus : la décision se prend une fois.
nonisolated public enum MeeshyPointerCapability {

    public static func hovers(idiom: UIUserInterfaceIdiom) -> Bool {
        if idiom == .pad || idiom == .mac { return true }
        if #available(iOS 17.0, *) { return idiom == .vision }
        return false
    }

    @MainActor public static let current = hovers(idiom: UIDevice.current.userInterfaceIdiom)
}

extension View {
    public func meeshyPointerInteractive(shape: MeeshyPointerShape = .roundedRect(cornerRadius: MeeshyRadius.smPlus)) -> some View {
        modifier(MeeshyPointerHighlightModifier(shape: shape))
    }

    @ViewBuilder
    public func meeshyColumnResizePointer() -> some View {
        #if os(visionOS) || os(macOS)
        pointerStyle(.columnResize)
        #else
        if MeeshyPointerCapability.current { hoverEffect(.highlight) } else { self }
        #endif
    }
}

private struct MeeshyPointerHighlightModifier: ViewModifier {
    let shape: MeeshyPointerShape

    @ViewBuilder
    func body(content: Content) -> some View {
        if MeeshyPointerCapability.current {
            content.contentShape(.hoverEffect, shape).hoverEffect(.highlight)
        } else {
            content
        }
    }
}

public struct MeeshyPointerButtonStyle: ButtonStyle {
    private let shape: MeeshyPointerShape

    public init(shape: MeeshyPointerShape = .roundedRect(cornerRadius: MeeshyRadius.smPlus)) {
        self.shape = shape
    }

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(configuration.isPressed ? 0.7 : 1)
            .meeshyPointerInteractive(shape: shape)
    }
}
