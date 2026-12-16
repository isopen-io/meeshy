import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Press feedback (réduction pendant l'appui + rebond au trigger)

/// Feedback d'appui de la ligne : enfoncement à 0.97 dès le toucher (easeOut
/// ≈ 0.2 s), puis rebond élastique visible quand le long-press aboutit à
/// 0.4 s — le spring peu amorti (0.25) donne ≈ 1.05 à ~0.6 s, ≈ 0.98 à
/// ~0.9 s, repos à ~1.5 s, pendant que l'overlay preview jaillit (zoom
/// 0.7 → 1.0, +Overlays). Relâcher (ou scroller > 10 pt) avant les 0.4 s
/// ANNULE : `onPressingChanged(false)` arrive à l'échec du geste et la
/// ligne remonte élastiquement, sans ouvrir le menu.
///
/// Les gestes (tap + détecteur d'appui + déclencheur du menu) sont attachés
/// à un OVERLAY transparent qui couvre la ligne SAUF la bande avatar
/// (`ConversationRowMetrics.avatarInteractionExclusionWidth`, miroir
/// automatique en RTL via le HStack). La bande laissée claire n'est pas
/// hit-testable : les touches y traversent vers l'avatar en dessous (tap
/// story/profil, badge mood, menu contextuel MeeshyAvatar) sans jamais
/// déclencher le long-press de la ligne. Un `.contentShape` restrictif sur
/// la ligne entière n'aurait pas fait l'affaire : il élague le hit-testing
/// du sous-arbre et aurait tué les gestes propres de l'avatar ; et le swipe
/// de `SwipeableRow` (simultaneousGesture ancêtre) doit continuer de
/// fonctionner partout, bande avatar comprise.
///
/// `onPressingChanged` (et PAS `LongPressGesture.updating`) : le callback
/// `updating`/@GestureState ne fire qu'à la RECONNAISSANCE du long-press,
/// pas au touch-down (vérifié frame par frame sur simulateur 2026-07-03 —
/// aucune réduction pendant l'appui) ; `onPressingChanged(true)` arrive,
/// lui, dès le toucher. Le @State vit dans ce ViewModifier, PAS dans
/// `ConversationRowItem` : une View conformée manuellement à Equatable avec
/// du state interne perd ses invalidations @State sur iOS 18+ (footgun
/// BubbleExpandableText). Le modifier est un nœud enfant du gate
/// `.equatable()` — son state s'invalide indépendamment, comme le drag
/// interne de `SwipeableRow`.
struct RowPressBounceModifier: ViewModifier {
    let onTap: () -> Void
    let onTrigger: (CGRect) -> Void
    /// Le doigt se pose : l'ouverture se prépare pendant qu'il est encore là (#24171).
    var onPressBegan: () -> Void = {}
    /// La rangée se vide le temps de l'aperçu qui naît d'elle (#18722) :
    /// opacité seule, aucun relayout (`ConcealedWhilePreviewed`).
    let conversationId: String

    @State private var isPressing = false
    /// true quand le long-press a ABOUTI (menu ouvert) : le retour de scale
    /// rebondit alors visiblement (damping 0.25). Tout autre relâchement —
    /// début de swipe d'actions, départ de scroll, tap — retombe sur un
    /// retour discret quasi sans rebond (damping 0.85) : le rebond appartient
    /// au long-press/preview, PAS au swipe des lignes.
    @State private var triggered = false
    /// La loi de l'appui (#17316) : un appui qui a montré l'aperçu n'ouvre
    /// jamais la conversation, même quand son tap part au relâchement.
    @State private var press = ConversationRowPress()
    @State private var frameBox = RowFrameBox()
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var reduce: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    /// Réduire les animations : la rangée ne bouge pas sous le doigt.
    private var pressedScale: CGFloat {
        reduce ? 1 : ConversationRowMetrics.pressedScale
    }

    func body(content: Content) -> some View {
        content
            .modifier(ConcealedWhilePreviewed(conversationId: conversationId, source: .shared))
            .scaleEffect(isPressing ? pressedScale : 1.0)
            // Frame globale de la ligne, tenue à jour à chaque layout (scroll
            // compris) dans une boîte INERTE : écrire dans la classe ne
            // déclenche aucune invalidation SwiftUI — une @State CGRect
            // invaliderait la ligne à chaque tick de scroll. `onTrigger` la
            // lit au déclenchement : le cadre d'où l'aperçu naît et où il
            // revient. Mesurée HORS de l'échelle d'appui : la carte rejoint la
            // ligne à sa vraie taille, et la rangée revient sans saut.
            .background(
                GeometryReader { geo in
                    Color.clear
                        .onAppear { frameBox.rect = geo.frame(in: .global) }
                        .adaptiveOnChange(of: geo.frame(in: .global)) { _, frame in
                            frameBox.rect = frame
                        }
                }
            )
            // Appui : réduction nette, atteinte vers ~0.2 s (léger delay pour
            // que les débuts de scroll/swipe ne fassent pas flasher la ligne).
            // Relâchement : rebond visible UNIQUEMENT si le menu s'est ouvert ;
            // annulation (swipe, scroll, tap) = retour discret.
            // Jetons du kit (#21692) : `rise` à l'appui et au retour discret,
            // `morph` (rebond franc) quand l'aperçu s'est ouvert.
            .animation(
                isPressing
                    ? MeeshyMotion.animation(.rise, reduce: reduce)?.delay(0.05)
                    : MeeshyMotion.animation(triggered ? .morph : .rise, reduce: reduce),
                value: isPressing
            )
            // Surface d'interaction de la ligne : tout SAUF la bande avatar.
            // Le Spacer avant n'est pas hit-testable → les touches sur
            // l'avatar traversent vers ses propres gestes ; la zone claire
            // trailing porte le tap d'ouverture + les deux long-press.
            .overlay {
                HStack(spacing: 0) {
                    Spacer()
                        .frame(width: ConversationRowMetrics.avatarInteractionExclusionWidth)
                    Color.clear
                        .contentShape(Rectangle())
                        .onTapGesture {
                            guard press.handle(.tapped) == .openConversation else { return }
                            HapticFeedback.light()
                            onTap()
                        }
                        .accessibilityHidden(true)
                        // Détecteur d'état d'appui PUR : minimumDuration
                        // inatteignable, seul `onPressingChanged` sert (true au
                        // touch-down, false au relâchement/échec). Sa variante
                        // `perform:` composée avec le `.onTapGesture` de la
                        // ligne ne fire qu'au RELÂCHEMENT — d'où le déclencheur séparé.
                        .onLongPressGesture(
                            minimumDuration: 3600,
                            maximumDistance: 10,
                            perform: {},
                            onPressingChanged: { pressing in
                                if pressing { triggered = false; onPressBegan() }
                                _ = press.handle(pressing ? .began : .released)
                                isPressing = pressing
                            }
                        )
                        // Déclencheur du menu : la variante simultanée fire à
                        // minimumDuration PENDANT l'appui (0.4 s), pas au
                        // relâchement.
                        .simultaneousGesture(
                            LongPressGesture(minimumDuration: 0.4)
                                .onEnded { _ in
                                    guard press.handle(.longPressRecognized) == .showPeek else { return }
                                    triggered = true
                                    HapticFeedback.medium()
                                    onTrigger(frameBox.rect)
                                }
                        )
                }
            }
    }
}

// MARK: - La rangée source se vide pendant l'aperçu (#18722)

/// La rangée d'où l'aperçu d'appui long est né : écrite par la liste à
/// l'entrée et au retrait de l'aperçu, lue par le modificateur de chaque
/// rangée. Une boîte À PART : la vider ne ré-évalue ni la liste ni le corps
/// des rangées (portillon `.equatable()`), seulement leur opacité.
@MainActor
final class ConversationPreviewSourceRow: ObservableObject {
    static let shared = ConversationPreviewSourceRow()

    @Published private(set) var concealedId: String?

    nonisolated deinit {}

    /// Vide la rangée `conversationId` ; nil les rend toutes.
    func conceal(_ conversationId: String?) {
        guard concealedId != conversationId else { return }
        concealedId = conversationId
    }
}

/// La rangée se vide pendant que l'aperçu qui naît d'elle est ouvert : l'œil ne
/// voit qu'une ligne qui se transforme. Seul ce modificateur observe la boîte.
struct ConcealedWhilePreviewed: ViewModifier {
    let conversationId: String
    @ObservedObject var source: ConversationPreviewSourceRow

    func body(content: Content) -> some View {
        content.opacity(ConversationPreviewMorph.sourceRowOpacity(conversationId: conversationId, concealedId: source.concealedId))
    }
}

/// Boîte mutable inerte pour la frame globale de la ligne — voir le
/// commentaire du `background` dans `RowPressBounceModifier`.
private final class RowFrameBox {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    var rect: CGRect = .zero
}
