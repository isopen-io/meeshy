import SwiftUI

// MARK: - Une liste commence sous les disques flottants (#22115)

/// La loi qui garde le haut d'une liste hors des disques flottants au repos.
///
/// Les disques (Flux, Menu) flottent au-dessus des écrans de premier niveau, à
/// la place que l'utilisateur leur a choisie. Sur la liste des conversations,
/// leur place par défaut tombe dans la bande des stories ; sur les autres
/// listes, elle tombait sur l'en-tête de la première section et sa première
/// ligne, que rien ne pouvait plus dégager. La liste réserve donc, en tête de
/// son contenu défilant, la hauteur qui la fait commencer sous eux.
///
/// Seuls comptent les disques qui mordent le DÉBUT de la liste (`leadZone`) :
/// un disque posé bas flotte sur la liste défilée, il ne vide pas son haut.
public nonisolated enum FloatingDiscsClearance {
    /// L'écart entre le bas d'un disque et le haut du contenu.
    public static let gap: CGFloat = 8
    /// La hauteur du début de liste qu'un disque ne doit pas recouvrir : un
    /// en-tête de section et sa première ligne.
    public static let leadZone: CGFloat = 120

    /// La réserve à poser en tête d'une liste dont le haut est à `listTop`
    /// (global), sous les disques `discs` (globaux). Zéro si aucun ne la mord.
    public static func topInset(listTop: CGFloat, discs: [CGRect]) -> CGFloat {
        let reserve = discs
            .filter { $0.maxY > listTop && $0.minY < listTop + leadZone }
            .map { $0.maxY + gap - listTop }
            .max() ?? 0
        return max(0, reserve.rounded(.up))
    }
}

// MARK: - Les disques au repos, publiés par la racine

private struct FloatingDiscFramesKey: EnvironmentKey {
    static let defaultValue: [CGRect] = []
}

public extension EnvironmentValues {
    /// Les disques flottants au repos, en coordonnées globales ; vide quand
    /// la racine ne les montre pas (écran profond, réel, onboarding, iPad).
    var floatingDiscFrames: [CGRect] {
        get { self[FloatingDiscFramesKey.self] }
        set { self[FloatingDiscFramesKey.self] = newValue }
    }
}

// MARK: - Le modificateur des listes

private struct FloatingDiscsListTopKey: PreferenceKey {
    static let defaultValue: CGFloat? = nil
    static func reduce(value: inout CGFloat?, nextValue: () -> CGFloat?) {
        value = nextValue() ?? value
    }
}

private struct FloatingDiscsClearanceModifier: ViewModifier {
    @Environment(\.floatingDiscFrames) private var discs
    @State private var listTop: CGFloat?

    func body(content: Content) -> some View {
        let inset = listTop.map { FloatingDiscsClearance.topInset(listTop: $0, discs: discs) } ?? 0
        content
            .safeAreaInset(edge: .top, spacing: 0) {
                Color.clear
                    .frame(height: inset)
                    .accessibilityHidden(true)
            }
            .background(
                GeometryReader { proxy in
                    Color.clear.preference(key: FloatingDiscsListTopKey.self, value: proxy.frame(in: .global).minY)
                }
            )
            .onPreferenceChange(FloatingDiscsListTopKey.self) { measured in
                guard let measured, measured != listTop else { return }
                listTop = measured
            }
    }
}

public extension View {
    /// Fait commencer le contenu défilant de cette liste sous les disques
    /// flottants au repos (`FloatingDiscsClearance`). À poser sur le
    /// `ScrollView` / la `List` d'un écran de premier niveau.
    func clearsFloatingDiscs() -> some View {
        modifier(FloatingDiscsClearanceModifier())
    }
}
