import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Visual style of the leading status dot in a `SyncPillEntry`. Maps to
/// concrete `MeeshyColors` tokens at render time — kept as an opaque enum
/// here so `SyncPillEntry` stays `Equatable`/`Sendable` without depending
/// on SwiftUI `Color` / `LinearGradient` types (which are not stable
/// `Equatable` across iOS versions).
nonisolated enum SyncPillDotStyle: Equatable, Sendable {
    case brand     // Indigo brand gradient — default for "in-flight" ops
    case warning   // Amber — used for offline / transient reconnection states
    case success   // Green — used for the transient "En ligne" entry that
                   // appears for ~4s after coming back from offline
    case error     // Red — used for permanently failed ops in the queue
}

/// One row of information surfaced by the rotating sync pill. Built by the
/// orchestrator (`ConnectionBanner`) from a heterogenous set of sources:
/// pending outbox items (with concrete `source` for navigation),
/// connection states (offline / disconnected / syncing — no source,
/// label is the state name).
/// Les annonces des proches (batterie, sommeil, chute…) n'y défilent plus :
/// ce sont des ÉVÉNEMENTS, dits par un toast (`CloseOneToast`, #22045).
///
/// The view layer (`SyncPill`) is agnostic to the entry's origin — it
/// just rotates through the array, renders the label, and forwards taps
/// when `source != nil`.
/// Métriques partagées de la pastille — la taille qu'elle prend. Sa POSITION
/// ne vit pas ici : c'est `SyncPillPlacement` qui la décide, pour tous ses
/// points de montage.
///
/// **Deux tailles, et la frappe seule ouvre la grande.** La grande taille
/// n'est affichée QUE lorsque des amis écrivent dans les conversations
/// communes. Au repos — envoi, synchronisation, hors ligne — la pastille
/// garde sa taille compacte (22 pt) ; une entrée de frappe lui rend
/// l'agrandissement ×1,6.
nonisolated struct SyncPillMetrics: Equatable, Sendable {
    /// Hauteur rendue de la capsule, à la taille de texte par défaut : ligne de
    /// `labelSize` + `verticalPadding` des deux côtés ; Dynamic Type la fait
    /// grandir au-delà.
    let height: CGFloat
    let labelSize: CGFloat
    let counterSize: CGFloat
    let glyphSize: CGFloat
    let dotDiameter: CGFloat
    let verticalPadding: CGFloat
    let horizontalPadding: CGFloat
    let itemSpacing: CGFloat
    let maxTextWidth: CGFloat

    /// La pastille compacte (22 pt).
    static let compact = SyncPillMetrics(
        height: 22,
        labelSize: MeeshyFont.footnoteSize,
        counterSize: MeeshyFont.captionSize,
        glyphSize: MeeshyFont.footnoteSize,
        dotDiameter: 6,
        verticalPadding: MeeshySpacing.xs,
        horizontalPadding: MeeshySpacing.smPlus,
        itemSpacing: MeeshySpacing.xsPlus,
        maxTextWidth: 160
    )

    /// L'agrandissement ×1,6, réservé à
    /// la frappe.
    static let typing = SyncPillMetrics(
        height: 35,
        labelSize: MeeshyFont.bodySize,
        counterSize: MeeshyFont.labelSize,
        glyphSize: MeeshyFont.calloutSize,
        dotDiameter: 10,
        verticalPadding: MeeshySpacing.sm,
        horizontalPadding: MeeshySpacing.lg,
        itemSpacing: MeeshySpacing.sm,
        maxTextWidth: 220
    )

    /// La grande taille tant qu'au moins une entrée dit qu'un contact écrit
    /// (`typing.<conversationId>`, posée par `ConnectionBanner.typingEntries`),
    /// la compacte sinon.
    static func `for`(entries: [SyncPillEntry]) -> SyncPillMetrics {
        let someoneTypes = entries.contains {
            TypingAnnouncementLaw.conversationId(fromEntryId: $0.id) != nil
        }
        return someoneTypes ? .typing : .compact
    }
}

struct SyncPillEntry: Identifiable, Equatable, Sendable {
    let id: String
    let label: String
    /// SFSymbol name shown to the left of the label. Optional — when nil
    /// the leading slot is filled with the dotStyle's pulsing circle.
    let iconName: String?
    let dotStyle: SyncPillDotStyle
    /// Navigation target when the user taps this entry. `nil` for pure
    /// status rows (offline / reconnecting / syncing) — those swallow the
    /// tap as a manual advance instead.
    let source: OutboxUIItem.Source?
    /// Whether the trailing animated ellipsis ("…") is shown. `true` only for
    /// entries representing work actually in flight (sending, syncing,
    /// reconnecting); `false` for terminal / static states (offline, online,
    /// permanently failed) so a finished operation never reads as ongoing.
    let showsActivityDots: Bool
    /// **L'identifiant de la ligne outbox à RELANCER** quand cette entrée dit
    /// un échec définitif. `nil` partout ailleurs.
    ///
    /// Il vit ICI plutôt que dans `source` parce que ce n'est pas une
    /// destination : relancer une publication ne mène nulle part, ça agit sur
    /// place. Et il vit sur l'ENTRÉE plutôt que chez les deux racines parce que
    /// `RootView` et `iPadRootView` montent des arbres différents — un geste
    /// écrit deux fois diverge, et la divergence ne rougit nulle part
    /// (« Publier un post »). La pastille est le seul étage
    /// que les deux racines partagent.
    let retryOutboxId: String?
    /// **Le cmid d'une publication encore dans la file** (#10331) — celui que
    /// « Annuler l'envoi » retire. `nil` pour tout ce qui n'est pas une
    /// publication en attente (`PendingPublicationPill.cancellableId`).
    let pendingPublicationId: String?
    /// **La famille de l'entrée** (#25336) — ce que les réglages font taire ou
    /// laissent passer (`SyncPillFilter`).
    let category: SyncPillCategory
    /// **L'annonce que le doigt ouvre** (#25336) : une annonce de proche ou de
    /// l'acte du Jeu, tenue par `SyncPillAnnouncements`. `nil` ailleurs.
    let announcementId: String?

    init(
        id: String,
        label: String,
        iconName: String?,
        dotStyle: SyncPillDotStyle,
        source: OutboxUIItem.Source?,
        showsActivityDots: Bool = true,
        retryOutboxId: String? = nil,
        pendingPublicationId: String? = nil,
        category: SyncPillCategory? = nil,
        announcementId: String? = nil
    ) {
        self.id = id
        self.label = label
        self.iconName = iconName
        self.dotStyle = dotStyle
        self.source = source
        self.showsActivityDots = showsActivityDots
        self.retryOutboxId = retryOutboxId
        self.pendingPublicationId = pendingPublicationId
        self.category = category ?? Self.inferredCategory(id: id, dotStyle: dotStyle)
        self.announcementId = announcementId
    }

    /// La famille lue depuis la forme de l'entrée quand l'appelant ne la dit
    /// pas : `typing.` pour la frappe, `status.` pour la connexion, un point
    /// rouge pour un envoi qui a renoncé, un envoi sinon.
    static func inferredCategory(id: String, dotStyle: SyncPillDotStyle) -> SyncPillCategory {
        if id.hasPrefix(TypingAnnouncementLaw.typingIDPrefix) { return .typing }
        if id.hasPrefix("status.") { return .connection }
        return dotStyle == .error ? .outboxFailure : .outbox
    }

    /// **Ce qu'un doigt sur CETTE entrée déclenche** — une seule question, une
    /// seule réponse, hors de la vue pour être jouable sans écran.
    ///
    /// L'ordre n'est pas arbitraire : une publication en file ouvre son choix
    /// (annuler, ou relancer si elle a renoncé) ; sur toute autre ligne
    /// définitivement échouée, RELANCER est ce que le doigt veut. Naviguer vers
    /// « l'emplacement de l'opération » n'a pas de sens pour une publication —
    /// le post n'existe pas encore côté serveur, sa source ne vise que sa carte
    /// optimiste.
    enum TapOutcome: Equatable {
        /// Une publication en file : le doigt ouvre le choix « Annuler
        /// l'envoi », à côté de « Réessayer » quand la ligne est terminale
        /// (#10331). Elle ne navigue pas — son détail n'existe pas encore.
        case publicationChoices(cmid: String, retryOutboxId: String?)
        case retry(outboxId: String)
        case navigate(OutboxUIItem.Source)
        /// Une annonce (proche, acte du Jeu) : le doigt ouvre ce qu'elle dit,
        /// par `SyncPillAnnouncements.open(id:)`.
        case openAnnouncement(id: String)
        /// Ligne de statut pure (hors ligne, reconnexion, synchronisation), ou
        /// entrée sans destination (`.unknown`) : le tap fait juste avancer la
        /// rotation, et VoiceOver ne promet aucune ouverture.
        case advance
    }

    var tapOutcome: TapOutcome {
        if let pendingPublicationId {
            return .publicationChoices(cmid: pendingPublicationId, retryOutboxId: retryOutboxId)
        }
        if let retryOutboxId { return .retry(outboxId: retryOutboxId) }
        if let announcementId { return .openAnnouncement(id: announcementId) }
        if let source, source != .unknown { return .navigate(source) }
        return .advance
    }
}

/// **Les contextes auxquels la pastille CÈDE, en un seul endroit.**
///
/// La règle tient en UNE écriture : trois écritures d'une même question
/// (le viewer de story dans la bannière, les réels chez l'hôte iPhone,
/// l'iPad) sont trois occasions de diverger, et une garde des réels absente
/// de l'iPad ne se distinguerait pas d'un oubli.
///
/// Elle applique la doctrine : **un contenu qui prend le haut de
/// l'écran est un contexte à lui, et le chrome lui cède.** Une notification
/// in-app en est un — et l'ordre de rendu ne peut de toute façon pas les
/// départager, la pastille étant un `.overlay` appliqué APRÈS le `ZStack` qui
/// porte le toast : aucun `zIndex` interne ne pourrait la passer.
nonisolated enum SyncPillVisibility {
    static func isVisible(storyViewerPresenting: Bool,
                          inAppNoticePresenting: Bool) -> Bool {
        #if DEBUG
        // Vitrine : le serveur injoignable est voulu, son bandeau hors champ.
        if VitrineLaunch.isActive { return false }
        #endif
        return !storyViewerPresenting && !inAppNoticePresenting
    }
}

/// Ce que le choix « Annuler l'envoi » d'une publication en file porte (#10331).
struct SyncPillPublicationChoice: Equatable {
    let cmid: String
    let retryOutboxId: String?
}

/// **Les points d'activité « . .. ... » d'une entrée en cours**
///
/// Leur place est RÉSERVÉE à la largeur de trois points : seuls les points
/// visibles changent au tic, jamais la largeur de la capsule. Une frappe
/// entrante garde ainsi la taille de repos de la pastille — l'accent de
/// `TypingAnnouncementLaw` est le seul changement de taille permis.
nonisolated enum SyncPillActivityDots {
    static let reserved = "..."

    static func visible(phase: Int) -> String {
        String(repeating: ".", count: (abs(phase) % reserved.count) + 1)
    }
}
