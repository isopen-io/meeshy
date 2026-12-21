import SwiftUI
import UIKit

// MARK: - Adaptive Liquid Glass (iOS 26)

/// iOS 26 introduced Liquid Glass (`glassEffect`, `GlassEffectContainer`,
/// `Glass`). These wrappers apply the real effect on iOS 26+ and degrade to a
/// translucent material (regular) or a solid tinted fill (prominent) on earlier
/// versions, so controls stay legible on every supported OS.
///
/// The gate lives here — like every other `Compatibility/` wrapper — because the
/// Swift compiler requires a real `if #available` to unlock a version-restricted
/// symbol; a `Platform` runtime `Bool` cannot. The iOS 26 branch is the
/// canonical Apple call, kept byte-for-byte so nothing regresses on iOS 26.
///
/// These are opaque atoms: the caller passes a `Shape` + `Color`; the wrapper
/// stays agnostic of any product styling (per SDK purity).
/// Reference: developer.apple.com/documentation/SwiftUI/Applying-Liquid-Glass-to-custom-views
public extension View {
    /// Regular Liquid Glass — translucent, for secondary / neutral controls.
    ///
    /// - iOS 26+: `.glassEffect(.regular[.tint][.interactive], in: shape)`.
    /// - iOS < 26: an `.ultraThinMaterial` blur (the defining trait of glass) with
    ///   the `tint` layered on top when given, plus a hairline stroke so the
    ///   control reads as a distinct surface.
    ///
    /// Apply LAST in the modifier chain (after sizing) for correct rendering.
    ///
    /// Applique via un `ViewModifier` — JAMAIS via un `@ViewBuilder`.
    ///
    /// Un `@ViewBuilder` portant l'`if #available` produirait
    /// `_ConditionalContent<iOS26Branch, FallbackBranch>`, qui embarque les
    /// DEUX branches : le type de l'appelant doublerait à chaque appel et
    /// coûterait 2 niveaux d'imbrication au lieu de 1. Avec 87 sites d'appel,
    /// c'était un contributeur direct du débordement de pile du décodeur de
    /// métadonnées documenté dans `AdaptiveOnChange.swift`. Encapsulé ici, le
    /// site d'appel ne voit que `ModifiedContent<Base, AdaptiveGlassModifier<S>>`.
    func adaptiveGlass<S: Shape>(
        in shape: S = Circle(),
        tint: Color? = nil,
        interactive: Bool = false
    ) -> some View {
        modifier(AdaptiveGlassModifier(shape: shape, tint: tint, interactive: interactive))
    }

    /// Prominent Liquid Glass — stronger emphasis, for the primary / destructive
    /// control (mirrors Apple's `.glassProminent`).
    ///
    /// - iOS 26+: tinted `.glassEffect`.
    /// - iOS < 26: a solid `tint` gradient + soft shadow, preserving the bold
    ///   affordance (e.g. a red hang-up button) instead of a pale translucency.
    func adaptiveGlassProminent<S: Shape>(
        in shape: S = Circle(),
        tint: Color,
        interactive: Bool = true
    ) -> some View {
        modifier(AdaptiveGlassProminentModifier(shape: shape, tint: tint, interactive: interactive))
    }

    /// Translucent sheet backdrop — the Liquid Glass treatment for sheets: the
    /// presenting context shows through instead of an opaque slab.
    ///
    /// - iOS 16.4+ (incl. 26): `presentationBackground(.ultraThinMaterial)` —
    ///   on iOS 26 the system sheet chrome already composes this as glass.
    /// - iOS < 16.4: no-op (the API doesn't exist; the sheet keeps its default
    ///   opaque background).
    ///
    /// Apply on the sheet's ROOT view, alongside `presentationDetents`.
    func adaptiveSheetGlassBackground() -> some View {
        modifier(AdaptiveSheetGlassBackgroundModifier())
    }
}

/// Construit la valeur `Glass` d'iOS 26 depuis les paramètres agnostiques.
///
/// Fonction libre parce que son appelant est un corps `@ViewBuilder`, qui ne
/// peut pas porter d'instructions locales. Depuis le 2026-08-19 cet appelant
/// n'est plus une extension de `View` mais le `body(content:)` des
/// `ViewModifier` ci-dessous — la contrainte est la même, la localisation a
/// changé.
@available(iOS 26.0, *)
func makeMeeshyGlass(tint: Color?, interactive: Bool, clear: Bool = false) -> Glass {
    var glass: Glass = clear ? .clear : .regular
    if let tint { glass = glass.tint(tint) }
    if interactive { glass = glass.interactive() }
    return glass
}

/// Porte la bascule de disponibilité SANS l'exposer au type de l'appelant
/// (cf. `adaptiveGlass`). L'`if #available` vit dans `body(content:)`, que
/// SwiftUI évalue depuis son PROPRE nœud d'attribut, à pile plate.
private struct AdaptiveGlassModifier<S: Shape>: ViewModifier {
    let shape: S
    let tint: Color?
    let interactive: Bool

    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.meeshyGlassIsNested) private var isNested

    /// Le voile de teinte du verre dessiné (`translucentFallback`), sans matière.
    static var nestedTintWash: Double { 0.22 }

    /// Posé DANS un verre, aucun second verre : la teinte seule (#25335). Le
    /// contenu reçoit `meeshyGlassIsNested`, comme sous le verre du kit.
    func body(content: Content) -> some View {
        if isNested {
            content.background(shape.fill((tint ?? .clear).opacity(Self.nestedTintWash)))
        } else if #available(iOS 26.0, *) {
            content
                .environment(\.meeshyGlassIsNested, true)
                .glassEffect(makeMeeshyGlass(tint: tint, interactive: interactive), in: shape)
        } else {
            content
                .environment(\.meeshyGlassIsNested, true)
                .background(regularFallback)
        }
    }

    @ViewBuilder
    private var regularFallback: some View {
        switch MeeshySurface.translucent.resolved(reduceTransparency: reduceTransparency) {
        case .translucent:
            translucentFallback
        case .opaque:
            opaqueFallback
        }
    }

    @ViewBuilder
    private var translucentFallback: some View {
        if let tint {
            shape.fill(.ultraThinMaterial)
                .overlay(shape.fill(tint.opacity(0.22)))
                .overlay(shape.stroke(tint.opacity(0.5), lineWidth: 1))
        } else {
            shape.fill(.ultraThinMaterial)
                .overlay(shape.stroke(Color.white.opacity(0.18), lineWidth: 1))
        }
    }

    @ViewBuilder
    private var opaqueFallback: some View {
        if let tint {
            shape.fill(Color(uiColor: .secondarySystemBackground))
                .overlay(shape.fill(tint.opacity(0.22)))
                .overlay(shape.stroke(tint.opacity(0.5), lineWidth: 1))
        } else {
            shape.fill(Color(uiColor: .secondarySystemBackground))
                .overlay(shape.stroke(Color.white.opacity(0.18), lineWidth: 1))
        }
    }
}

private struct AdaptiveGlassProminentModifier<S: Shape>: ViewModifier {
    let shape: S
    let tint: Color
    let interactive: Bool

    @Environment(\.meeshyGlassIsNested) private var isNested

    /// Posé DANS un verre, le fond plein de l'emphase remplace le second verre (#25335).
    func body(content: Content) -> some View {
        if !isNested, #available(iOS 26.0, *) {
            content
                .environment(\.meeshyGlassIsNested, true)
                .glassEffect(makeMeeshyGlass(tint: tint, interactive: interactive), in: shape)
        } else {
            content
                .environment(\.meeshyGlassIsNested, true)
                .background(prominentFallback)
        }
    }

    private var prominentFallback: some View {
        shape
            .fill(
                LinearGradient(
                    colors: [tint, tint.opacity(0.85)],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
            )
            .shadow(color: tint.opacity(0.4), radius: 8, y: 4)
    }
}

private struct AdaptiveSheetGlassBackgroundModifier: ViewModifier {
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    func body(content: Content) -> some View {
        if #available(iOS 16.4, *), MeeshySurface.translucent.resolved(reduceTransparency: reduceTransparency) == .translucent {
            content.presentationBackground(.ultraThinMaterial)
        } else {
            content
        }
    }
}

/// Groups adjacent Liquid Glass elements so they blend/morph (glass cannot
/// sample glass; without a container, overlapping glass clips). iOS 26+ uses the
/// real `GlassEffectContainer`; earlier versions render the content unchanged.
public struct AdaptiveGlassContainer<Content: View>: View {
    private let spacing: CGFloat
    private let content: Content

    public init(spacing: CGFloat = 20, @ViewBuilder content: () -> Content) {
        self.spacing = spacing
        self.content = content()
    }

    public var body: some View {
        if #available(iOS 26.0, *) {
            GlassEffectContainer(spacing: spacing) { content }
        } else {
            content
        }
    }
}
