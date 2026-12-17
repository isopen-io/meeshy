import SwiftUI
import MeeshyUI

/// #24195 · #24184 — le haut de l'écran d'appel : Réduire · Image dans l'image · Conversation, et
/// l'indicateur « point · nom · durée » en haut à gauche. Les boutons se rangent avec le chrome ;
/// l'indicateur reste, et passe au-dessus ou au-dessous d'eux en glissant (`CallHeaderIndicatorPlacement`).
struct CallTopChrome<Buttons: View, Indicator: View>: View {
    let placement: CallHeaderIndicatorPlacement
    let showsIndicator: Bool
    let isChromeVisible: Bool
    let reduceMotion: Bool
    let topInset: CGFloat
    @ViewBuilder let buttons: Buttons
    @ViewBuilder let indicator: Indicator

    var body: some View {
        ZStack(alignment: .topLeading) {
            buttons
                .offset(y: showsIndicator ? placement.buttonsOffset : 0)
                .modifier(CallEdgeStow(edge: .top, margin: topInset, isVisible: isChromeVisible, reduceMotion: reduceMotion))
                .callChromeVisibility(isChromeVisible)
            if showsIndicator {
                indicator
                    .offset(y: placement.indicatorOffset)
                    .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 0.8, anchor: .leading)))
            }
        }
        .meeshyMotion(.morph, value: placement)
        .animation(MeeshyMotion.animation(.morph, reduce: reduceMotion), value: showsIndicator)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, topInset)
    }
}

/// Doctrine 82i : cercle de verre de 40 pt, glyphe figé, cible tactile HIG 44×44.
struct CallHeaderGlassButton: View {
    let symbol: String
    let glyphSize: CGFloat
    var isActive: Bool = false
    let label: String
    let hint: String?
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(MeeshyFont.fixedGlyph(glyphSize, weight: .semibold))
                .foregroundStyle(Color.white)
                .callControlGlass(diameter: 40, isActive: isActive, tint: .white)
                .modifier(CallGlassVeil(shape: Circle(), resting: 0))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(label)
        .optionalAccessibilityHint(hint)
    }
}
