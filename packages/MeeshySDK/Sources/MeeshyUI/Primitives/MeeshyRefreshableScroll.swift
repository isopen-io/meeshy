import SwiftUI
import MeeshySDK

// MARK: - Meeshy Refreshable Scroll
//
// Wrapper ScrollView brand-coherent qui combine :
//   - le pull-to-refresh natif d'iOS (`.refreshable`) — solide, gere
//     automatiquement la detection du seuil, le release et le maintien
//     du spinner pendant que la closure async tourne ;
//   - un `MeeshyPullIndicator` overlay au top — meme animation visuelle
//     que la liste de conversations (logo dashes Meeshy + degrade indigo,
//     breathing pendant refresh, ring rotatif). Pas le spinner natif.
//
// L'animation `.pulling(progress:)` (logo qui rotate + scale en fonction
// du tirage) est calculee depuis le scroll offset via une PreferenceKey,
// AVANT que `.refreshable` ne trigger. Une fois `.refreshable` actif, on
// passe en `.refreshing` jusqu'a la fin de la closure, puis en
// `.completing` -> `.idle` avec haptic success.
//
// Usage minimal :
// ```swift
// MeeshyRefreshableScroll {
//     await viewModel.refresh()
// } content: {
//     LazyVStack { ForEach(items) { ItemRow(item: $0) } }
// }
// ```
//
// Le spinner natif iOS est masque par le proxy UIKit
// `UIRefreshControl.appearance().tintColor = .clear` (AppDelegate de l'app
// hote) — l'utilisateur ne voit que notre indicator brand. Ne JAMAIS le
// masquer via `.tint(.clear)` sur le ScrollView : l'environnement se
// propage au contenu et efface les icones des menus contextuels natifs
// iOS 26. Le coordinate space est expose au caller pour permettre un
// header sticky/collapsible qui reagit au scroll : passer un binding
// `headerScrollOffset` recupere l'offset.

public struct MeeshyRefreshableScroll<Content: View>: View {
    private let onRefresh: @MainActor () async -> Void
    private let coordinateSpaceName: String
    private let onScrollOffsetChange: ((CGFloat) -> Void)?
    private let topPadding: CGFloat
    private let content: Content

    @State private var pullPhase: MeeshyPullPhase = .idle
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    /// Seuil de pull (pt) au-dela duquel on passe en `.armed` visuellement
    /// (logo a 100% scale + rotation 180°). Choisi pour matcher le seuil
    /// implicite de `.refreshable` natif iOS (~80-100pt selon device) — au
    /// moment du release, l'animation termine sa transition vers `.armed`
    /// et iOS chaine sur la closure async juste apres.
    private static var pullThreshold: CGFloat { 90 }

    public init(
        onRefresh: @escaping @MainActor () async -> Void,
        coordinateSpaceName: String = "meeshyRefreshableScroll",
        onScrollOffsetChange: ((CGFloat) -> Void)? = nil,
        topPadding: CGFloat = 0,
        @ViewBuilder content: () -> Content
    ) {
        self.onRefresh = onRefresh
        self.coordinateSpaceName = coordinateSpaceName
        self.onScrollOffsetChange = onScrollOffsetChange
        self.topPadding = topPadding
        self.content = content()
    }

    public var body: some View {
        ScrollView(showsIndicators: false) {
            VStack(spacing: 0) {
                // Sentinel: capture le scroll offset dans le coordinate
                // space du ScrollView. Au repos minY = topPadding ;
                // overscroll au top fait minY > topPadding ; scroll vers
                // le bas (lecture) fait minY < topPadding. Un contenu REMONTÉ
                // (`topPadding` négatif) est rapporté à 0 au repos : voir
                // `MeeshyScrollRestGeometry`.
                GeometryReader { geo in
                    Color.clear.preference(
                        key: ScrollOffsetPreferenceKey.self,
                        value: MeeshyScrollRestGeometry.reportedOffset(
                            sentinelMinY: geo.frame(in: .named(coordinateSpaceName)).minY,
                            topPadding: topPadding
                        )
                    )
                }
                .frame(height: 0)

                // Indicator au top du contenu — sa hauteur croit avec
                // pullPhase (0 en idle, 90pt en armed/refreshing). Quand
                // .refreshable est actif, le ScrollView native garde le
                // contenu pousse vers le bas, donc l'indicator reste
                // visible naturellement.
                MeeshyPullIndicator(phase: pullPhase)

                content
            }
            .padding(.top, topPadding)
        }
        .coordinateSpace(name: coordinateSpaceName)
        // iOS 16–17: the sentinel preference drives both the collapsing header and
        // the pull-to-refresh phase.
        .onPreferenceChange(ScrollOffsetPreferenceKey.self) { offset in
            onScrollOffsetChange?(offset)
            updatePullingPhase(scrollOffset: offset)
        }
        // iOS 18+: `.onPreferenceChange` no longer re-fires on scroll. Read
        // `contentOffset.y` natively and negate it to recover the sentinel's `minY`
        // sign (0 at rest, negative scrolling up, positive while pulling down) so
        // both the header collapse and the pull indicator keep working.
        .trackScrollContentOffset { contentOffsetY in
            let offset = -contentOffsetY
            onScrollOffsetChange?(offset)
            updatePullingPhase(scrollOffset: offset)
        }
        .refreshable {
            // iOS detecte le release armed et appelle cette closure. On
            // bascule visuellement en .refreshing, on lance le travail
            // async, puis on rejoue completing -> idle avec haptics.
            await performRefresh()
        }
        // PAS de `.tint(.clear)` ici pour masquer le spinner natif : le tint
        // d'environnement se propage a TOUT le contenu du scroll, et sur
        // iOS 26 les icones des menus contextuels natifs (Liquid Glass)
        // suivent ce tint → icones invisibles app-wide (cause racine du
        // faux « iOS 26 n'affiche pas les icones », elucide 2026-07-11).
        // Le spinner natif est masque par le proxy UIKit
        // `UIRefreshControl.appearance().tintColor = .clear` (AppDelegate),
        // documente comme le seul mecanisme efficace sur iOS 17+ — le tint
        // SwiftUI ne masquait deja plus rien ici. Invariant verrouille par
        // ConversationMenuSystemDesignGuardTests.
    }

    /// Met a jour pullPhase pendant le pull (avant que .refreshable
    /// ne trigger). La transition elle-meme est la loi pure
    /// `MeeshyPullPhaseLaw.next` (testee sans rendu) ; cette methode ne
    /// fait que l'appliquer et jouer l'haptique du franchissement de seuil.
    private func updatePullingPhase(scrollOffset: CGFloat) {
        // L'overscroll au top produit un offset POSITIF (le contenu
        // descend → minY augmente). On retire le `topPadding` pour
        // matcher le seuil quel que soit le contexte d'inclusion (header
        // sticky, safe area, etc.).
        let pullDistance = MeeshyScrollRestGeometry.pullDistance(
            reportedOffset: scrollOffset,
            topPadding: topPadding
        )
        guard let next = MeeshyPullPhaseLaw.next(
            phase: pullPhase,
            pullDistance: pullDistance,
            threshold: Self.pullThreshold
        ) else { return }
        if case .armed = next {
            // Haptic au crossing du seuil — feedback que le geste
            // est arme. Si l'utilisateur lache maintenant, refresh.
            HapticFeedback.medium()
        }
        pullPhase = next
    }

    /// Joue la sequence refresh : refreshing -> work -> completing -> idle,
    /// avec haptic success/error et delai de respiration final.
    private func performRefresh() async {
        // Si `.refreshable` est trigger sans qu'on ait passe par .armed
        // (rare : ScrollView natif applique son propre seuil),
        // on emet l'haptic medium ici par securite.
        if case .armed = pullPhase {
            // Deja arme — pas besoin de re-haptic.
        } else {
            HapticFeedback.medium()
        }

        meeshyWithAnimation(MeeshyAnimation.springDefault, reduceMotion: reduceMotion) {
            pullPhase = .refreshing
        }

        await onRefresh()

        HapticFeedback.success()
        meeshyWithAnimation(MeeshyAnimation.springDefault, reduceMotion: reduceMotion) {
            pullPhase = .completing
        }
        // Petite fenetre ou l'utilisateur voit que c'est fini avant
        // que l'indicator se replie. Aligne avec l'experience originale
        // de la liste de conversations (350ms).
        _ = await cancellableSleep(for: .milliseconds(400))
        meeshyWithAnimation(MeeshyAnimation.springDefault, reduceMotion: reduceMotion) {
            pullPhase = .idle
        }
    }
}

// MARK: - Repos d'un contenu remonté (pure)

/// Le repos d'un contenu posé PLUS HAUT que le bord de sa région visible (#24573).
///
/// `topPadding` positif : le contenu commence sous un en-tête déployé, et rien
/// ne change — le sentinel rend sa cote brute, le tirage s'en retranche.
///
/// `topPadding` NÉGATIF : le chrome épinglé une fois défilé (barre repliée +
/// bande) est plus haut que l'en-tête au repos. La région visible commence
/// alors sous ce chrome, et le contenu REMONTE de la différence pour reposer
/// au ras de l'en-tête déployé. Le sentinel remonte avec lui : sa cote brute
/// au repos vaut `topPadding`, que l'appelant lirait comme un défilement déjà
/// entamé (un en-tête à moitié replié avant le premier geste). Cette loi rend
/// donc 0 au repos, et ne compte pas la remontée comme un tirage.
nonisolated public enum MeeshyScrollRestGeometry {
    public static func reportedOffset(sentinelMinY: CGFloat, topPadding: CGFloat) -> CGFloat {
        sentinelMinY - min(0, topPadding)
    }

    public static func pullDistance(reportedOffset: CGFloat, topPadding: CGFloat) -> CGFloat {
        max(0, reportedOffset - max(0, topPadding))
    }
}

// MARK: - Loi de phase du pull (pure)

/// Transition de `MeeshyPullPhase` pilotee par la distance de pull (pt,
/// `0` au repos). Rend `nil` quand rien ne change — l'appelant n'ecrit
/// alors pas son `@State`, donc pas d'invalidation pour un tick immobile.
///
/// - `.refreshing` / `.completing` : la sequence de rafraichissement a la
///   main, le defilement ne la perturbe jamais.
/// - distance `0` : retour a `.idle` (si on n'y est pas deja).
/// - distance ≥ seuil : `.armed` (une seule fois).
/// - sinon : `.pulling(progress:)`, progres = distance / seuil.
nonisolated public enum MeeshyPullPhaseLaw {
    public static func next(
        phase: MeeshyPullPhase,
        pullDistance: CGFloat,
        threshold: CGFloat
    ) -> MeeshyPullPhase? {
        switch phase {
        case .refreshing, .completing:
            return nil
        case .idle, .pulling, .armed:
            break
        }
        // Filtrage par motif (pas `==`) : la conformance `Equatable` de
        // `MeeshyPullPhase` est isolée au main actor, cette loi ne l'est pas.
        guard pullDistance > 0 else {
            if case .idle = phase { return nil }
            return .idle
        }
        guard threshold > 0 else { return .armed }
        if pullDistance >= threshold {
            if case .armed = phase { return nil }
            return .armed
        }
        return .pulling(progress: pullDistance / threshold)
    }
}
