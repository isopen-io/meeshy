import SwiftUI
import CoreLocation
import MeeshySDK
import MeeshyUI

// MARK: - La loi

/// **Ce qu'une carte de position en direct dit d'elle-même** (#24831).
///
/// La fenêtre vient du message (`SharedPlaceLive`) ; ce qui la rend vivante vient de la conversation : les points de
/// l'expéditeur (`LiveSenderStates`) et, pour mes propres cartes, mon partage (`LiveLocationMyShare`). Une carte dont
/// l'échéance est passée est terminée ; ma carte l'est aussi dès que mon partage s'arrête.
enum BubbleLiveLocationPhase: Equatable {
    /// Le partage court et un point frais est arrivé (`updatedAt` nil : c'est ma carte, je suis la source).
    case live(until: Date, updatedAt: Date?)
    /// La fenêtre court, mais aucun point frais n'est arrivé : le dernier point connu reste affiché.
    case waiting(until: Date)
    case ended

    static func of(live: SharedPlaceLive, sentAt: Date, now: Date, isMe: Bool,
                   myShareExpiresAt: Date?, lastPoint: LiveSenderPoint?) -> BubbleLiveLocationPhase {
        guard case .live(let until) = live.state(sentAt: sentAt, now: now) else { return .ended }
        if isMe {
            guard let mine = myShareExpiresAt, mine > now else { return .ended }
            return .live(until: min(until, mine), updatedAt: nil)
        }
        guard let lastPoint else { return .waiting(until: until) }
        return .live(until: until, updatedAt: lastPoint.updatedAt)
    }

    var isLive: Bool {
        if case .ended = self { return false }
        return true
    }

    /// Le lieu que la carte montre : le dernier point frais de l'expéditeur tant que le partage court, sinon celui
    /// du message.
    static func shownPlace(_ place: SharedPlace, phase: BubbleLiveLocationPhase,
                           lastPoint: LiveSenderPoint?) -> SharedPlace {
        guard phase.isLive, let lastPoint else { return place }
        return SharedPlace(latitude: lastPoint.latitude, longitude: lastPoint.longitude, name: place.name,
                           address: place.address, category: place.category, id: place.id, live: place.live)
    }
}

// MARK: - Le titre et la ligne de détail

/// **Ce que la carte du fil dit sous sa vignette** (#25070) : le lieu par son nom ou son adresse, sinon par ce que le
/// géocodeur en trouve — jamais « Position partagée » quand un nom est connu —, puis depuis quand et la distance à moi.
enum BubbleLocationLines {
    static func named(_ place: SharedPlace, found: String?) -> SharedPlace {
        guard isBlank(place.name), isBlank(place.address), let found, !isBlank(found) else { return place }
        return SharedPlace(latitude: place.latitude, longitude: place.longitude, name: place.name, address: found,
                           category: place.category, id: place.id, live: place.live)
    }

    /// La distance de ma position à ce lieu ; aucune sur ma propre carte, ni sans ma position.
    static func distance(to place: SharedPlace, from me: CLLocation?, isMe: Bool,
                         locale: Locale = .current) -> String? {
        guard !isMe, let me else { return nil }
        let measured = UnifiedMapDistance.resolve(
            from: UnifiedMapPoint(latitude: me.coordinate.latitude, longitude: me.coordinate.longitude),
            to: UnifiedMapPoint(latitude: place.latitude, longitude: place.longitude), precision: .exact)
        return UnifiedMapPublicationCopy.fromMe(measured, locale: locale)
    }

    static func point(of place: SharedPlace) -> UnifiedMapPoint {
        UnifiedMapPoint(latitude: place.latitude, longitude: place.longitude)
    }

    private static func isBlank(_ value: String?) -> Bool {
        value?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true
    }

    /// Ce que dit la citation d'un lieu, à droite de son repère (#25302).
    struct Quoted: Equatable {
        let title: String
        let subtitle: String?

        var spoken: String { [title, subtitle].compactMap { $0 }.joined(separator: ", ") }
    }

    /// Le lieu de la carte du message cité : `message.location`, sinon sa pièce de lieu, comme la bulle les rend.
    /// Rien pour un message protégé.
    static func quotedPlace(of message: Message?, isProtected: Bool) -> SharedPlace? {
        guard !isProtected, let message else { return nil }
        if let place = message.location { return place }
        guard let pin = message.attachments.first(where: { $0.type == .location }),
              let latitude = pin.latitude, let longitude = pin.longitude else { return nil }
        return SharedPlace(latitude: latitude, longitude: longitude,
                           name: pin.originalName.isEmpty ? nil : pin.originalName)
    }

    /// Le nom et l'adresse de la carte, sinon le nom qu'elle a trouvé, sinon « Position » : jamais des coordonnées,
    /// jamais une ligne vide. `found` ne vient que de ce que la carte a déjà résolu.
    static func quoted(_ place: SharedPlace, found: String?) -> Quoted {
        let shown = named(place, found: found)
        let lines = LocationCardMetrics.infoLines(name: shown.name, address: shown.address)
        return Quoted(title: lines.title ?? MediaKindLabel.name(.location), subtitle: lines.subtitle)
    }
}

// MARK: - La vue

/// **Le lieu d'une bulle** : la carte en direct quand le message en porte la fenêtre, la carte fixe sinon. Les deux
/// portent le visage de l'expéditeur ; seule une carte en direct qui porte une action ou une fin a un pied (#25086).
/// Les deux répondent au toucher comme la carte d'une publication (`OpensLocationCard`, #25071) : la carte s'enfonce
/// et n'ouvre le lieu qu'au toucher franc — jamais au relâché d'un appui long qui a ouvert le menu du message.
struct BubbleLocationCard: View {
    let place: SharedPlace
    let sender: BubbleLocationSender
    let sentAt: Date
    let isMe: Bool
    let accentColor: String
    let onOpen: (SharedPlace) -> Void

    @StateObject private var places = LocationPlaceNamer()

    var body: some View {
        if let live = place.live {
            BubbleLiveLocationCard(place: place, live: live, sender: sender, sentAt: sentAt, isMe: isMe,
                                   accentColor: accentColor, onOpen: onOpen)
        } else {
            TimelineView(.periodic(from: .now, by: 60)) { context in
                fixedCard(now: context.date)
            }
            .task(id: BubbleLocationLines.point(of: place)) {
                await places.resolve(at: BubbleLocationLines.point(of: place), precision: .exact)
            }
        }
    }

    private func fixedCard(now: Date) -> some View {
        let named = BubbleLocationLines.named(
            place, found: places.name(at: BubbleLocationLines.point(of: place), precision: .exact))
        let detail = BubbleLocationSince.of(phase: nil, sentAt: sentAt, now: now).detail(
            distance: BubbleLocationLines.distance(to: place, from: NearbyLocationProvider.shared.lastLocation,
                                                   isMe: isMe),
            now: now)
        return LocationMessageView(place: named, accentColor: accentColor, detail: detail,
                                   onTapFullscreen: { onOpen(place) },
                                   pin: { BubbleLocationSenderPin(sender: sender) },
                                   footer: { EmptyView() })
            .modifier(OpensLocationCard { onOpen(place) })
    }
}

/// **La carte d'un partage de position en direct dans le fil** (#24831) : la mini-carte suit l'expéditeur ; mon pied
/// dit le temps restant et arrête le partage, celui d'un partage terminé dit quand il a pris fin (#25086). Seules ces cartes lisent les points
/// de la conversation : un relevé ne réévalue jamais le reste du fil.
struct BubbleLiveLocationCard: View {
    let place: SharedPlace
    let live: SharedPlaceLive
    let sender: BubbleLocationSender
    let sentAt: Date
    let isMe: Bool
    let accentColor: String
    let onOpen: (SharedPlace) -> Void

    @Environment(\.liveSenderStates) private var states
    @Environment(\.liveLocationMyShare) private var myShare
    @StateObject private var places = LocationPlaceNamer()

    var body: some View {
        if let states {
            BubbleLiveLocationFollow(store: states, senderId: sender.userId) { lastPoint, now in
                card(lastPoint: lastPoint, now: now)
            }
        } else {
            TimelineView(.periodic(from: .now, by: LiveSenderFollow<EmptyView>.recheck)) { context in
                card(lastPoint: nil, now: context.date)
            }
        }
    }

    private func card(lastPoint: LiveSenderPoint?, now: Date) -> some View {
        let phase = BubbleLiveLocationPhase.of(live: live, sentAt: sentAt, now: now, isMe: isMe,
                                               myShareExpiresAt: myShare?.expiresAt, lastPoint: lastPoint)
        let shown = BubbleLiveLocationPhase.shownPlace(place, phase: phase, lastPoint: lastPoint)
        let point = BubbleLocationLines.point(of: shown)
        let named = BubbleLocationLines.named(shown, found: places.name(at: point, precision: .exact))
        let detail = BubbleLocationSince.of(phase: phase, sentAt: sentAt, now: now).detail(
            distance: BubbleLocationLines.distance(to: shown, from: NearbyLocationProvider.shared.lastLocation,
                                                   isMe: isMe),
            now: now)
        let footnote = BubbleLocationFootnote.of(phase: phase, isMe: isMe, endsAt: live.expiry(sentAt: sentAt),
                                                 now: now)
        let onStop = isMe && phase.isLive ? myShare?.stop : nil
        return Group {
            if let footnote {
                mapCard(named, detail: detail, shown: shown) {
                    BubbleLocationFooter(footnote: footnote, now: now, onStop: onStop)
                }
            } else {
                mapCard(named, detail: detail, shown: shown) { EmptyView() }
            }
        }
        .modifier(OpensLocationCard { onOpen(shown) })
        .task(id: point) { await places.resolve(at: point, precision: .exact) }
    }

    /// Sans pied, la carte ne réserve pas sa rangée : `LocationMessageView` la retire quand le pied est `EmptyView`.
    private func mapCard<Footer: View>(_ named: SharedPlace, detail: String, shown: SharedPlace,
                                       @ViewBuilder footer: () -> Footer) -> some View {
        LocationMessageView(place: named, accentColor: accentColor, detail: detail,
                            onTapFullscreen: { onOpen(shown) },
                            pin: { BubbleLocationSenderPin(sender: sender) },
                            footer: footer)
    }
}

/// Seule cette vue observe le registre des points, et elle se relit toutes les 30 s : un partage qui échoit ou se tait
/// change d'état sans attendre d'événement.
private struct BubbleLiveLocationFollow<Content: View>: View {
    @ObservedObject var store: LiveSenderStates
    let senderId: String
    @ViewBuilder let content: (LiveSenderPoint?, Date) -> Content

    var body: some View {
        TimelineView(.periodic(from: .now, by: LiveSenderFollow<EmptyView>.recheck)) { context in
            content(store.lastPoint(of: senderId, at: context.date), context.date)
        }
    }
}
