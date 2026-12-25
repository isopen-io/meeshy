import SwiftUI

public extension View {
    /// Une feuille ancrée levée par une RANGÉE ou une barre : elle s'ancre au bas de l'écran entier, jamais au bas de la
    /// vue qui la demande, et l'écran reste visible derrière elle. `raised` pose la feuille sur la vue pleine qu'il
    /// reçoit ; avant iOS 16.4, `fallback` paraît dans une feuille du système.
    func meeshyAnchoredSheetCover<Raised: View, Fallback: View>(
        isPresented: Binding<Bool>,
        @ViewBuilder raised: @escaping (_ screen: Color, _ isRaised: Binding<Bool>) -> Raised,
        @ViewBuilder fallback: @escaping () -> Fallback
    ) -> some View {
        modifier(MeeshyAnchoredSheetCover(isPresented: isPresented, raised: raised, fallback: fallback))
    }
}

private struct MeeshyAnchoredSheetCover<Raised: View, Fallback: View>: ViewModifier {
    @Binding var isPresented: Bool
    let raised: (Color, Binding<Bool>) -> Raised
    let fallback: () -> Fallback
    @State private var isShown = false

    func body(content: Content) -> some View {
        if #available(iOS 16.4, *) {
            content
                .fullScreenCover(isPresented: relay) {
                    MeeshyAnchoredSheetPage(raised: raised, onFinish: { quietly { relay.wrappedValue = false } })
                        .presentationBackground(.clear)
                }
                .adaptiveOnChange(of: isPresented, initial: true) { _, value in
                    guard value != isShown else { return }
                    quietly { isShown = value }
                }
        } else {
            content.sheet(isPresented: $isPresented) {
                fallback()
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
        }
    }

    private var relay: Binding<Bool> {
        Binding(get: { isShown }, set: { value in
            isShown = value
            if !value { isPresented = false }
        })
    }

    /// La feuille a sa propre entrée : la page qui la porte paraît et se retire sans la sienne.
    private func quietly(_ change: () -> Void) {
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction, change)
    }
}

/// La page transparente qui ancre la feuille : elle la lève en paraissant, et se retire quand elle est redescendue.
private struct MeeshyAnchoredSheetPage<Raised: View>: View {
    let raised: (Color, Binding<Bool>) -> Raised
    let onFinish: () -> Void
    @State private var isRaised = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        raised(Color.clear, Binding(get: { isRaised }, set: { if !$0 { lower() } }))
            .onAppear { isRaised = true }
            .accessibilityAction(.escape) { lower() }
    }

    private func lower() {
        guard isRaised else { return }
        isRaised = false
        let exit = MeeshyAnchoredSheetMetrics.motion(reduceMotion: reduceMotion).durationMilliseconds
        Task {
            do { try await Task.sleep(for: .milliseconds(exit)) } catch { return }
            onFinish()
        }
    }
}
