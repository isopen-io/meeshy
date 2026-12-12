import SwiftUI
import MeeshySDK
import MeeshyUI

/// UNE DERNIÈRE POSITION CONNUE, prête à peindre (#23175) : qui, où, depuis quand. Distincte d'un partage en direct :
/// un contour pointillé et une horloge, jamais le point vivant.
nonisolated struct LocationKnownPin: Identifiable, Equatable, Sendable {
    let id: String
    let name: String
    let avatarURL: String?
    let latitude: Double
    let longitude: Double
    let at: Date
    /// Le contour équipé : servi par l'annuaire, sinon connu du cache des personnes (#23237).
    var ring: ServedProfileDecorItem? = nil

    /// Les épingles à peindre, nommées par l'annuaire ; une personne qu'il ne connaît pas reste « un proche ».
    @MainActor
    static func make(_ known: [LocationKnownPosition], people: [String: CirclePerson]) -> [LocationKnownPin] {
        known.map { position in
            let person = people[position.userId]
            return LocationKnownPin(id: position.userId,
                                    name: person?.name ?? BatteryAnnouncementWording.someoneClose,
                                    avatarURL: person?.avatarURL,
                                    latitude: position.latitude, longitude: position.longitude, at: position.at,
                                    ring: KnownPeopleCache.shared.ring(for: position.userId, served: person?.ring))
        }
    }

    func isFaded(now: Date) -> Bool { LocationKnownFade.isFaded(at: at, now: now) }
    func opacity(now: Date) -> Double { LocationKnownFade.opacity(at: at, now: now) }
}

/// L'épingle : l'avatar dans un contour pointillé avec son horloge, et sous lui l'âge. Au-delà de 12 h, l'avatar et
/// l'épingle s'estompent, l'âge reste lisible.
struct LocationKnownPinView: View, Equatable {
    let pin: LocationKnownPin
    let age: String
    let opacity: Double

    static let avatarSize: CGFloat = 40

    var body: some View {
        VStack(spacing: MeeshySpacing.xxs) {
            ZStack(alignment: .bottomTrailing) {
                MeeshyAvatar(name: pin.name, context: .custom(Self.avatarSize),
                             accentColor: DynamicColorGenerator.colorForName(pin.name), avatarURL: pin.avatarURL, ring: pin.ring)
                    .padding(3)
                    .overlay(Circle().strokeBorder(MeeshyColors.indigo500,
                                                   style: StrokeStyle(lineWidth: 2, dash: [4, 3])))
                Image(systemName: "clock.fill")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.white)
                    .padding(3)
                    .background(Circle().fill(MeeshyColors.indigo600))
            }
            .opacity(opacity)
            Text(verbatim: age)
                .font(.caption2.weight(.semibold))
                .lineLimit(1)
                .padding(.horizontal, MeeshySpacing.xs)
                .padding(.vertical, 2)
                .background(.ultraThinMaterial, in: Capsule())
        }
        .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(LocationKnownWording.spoken(name: pin.name, age: age))
    }
}

/// Les dernières positions connues, posées là où la carte dit qu'elle montre. Le temps avance à la minute : une épingle
/// franchit le seuil des 12 h sans attendre un événement.
struct LocationKnownPinsLayer: View {
    let viewport: LocationMapViewport?
    let pins: [LocationKnownPin]
    var menu: ((LocationKnownPin) -> LocationKnownPinMenu?)? = nil

    @Environment(\.locale) private var locale

    var body: some View {
        if let viewport, !pins.isEmpty {
            TimelineView(.periodic(from: .now, by: 60)) { context in
                ZStack(alignment: .topLeading) {
                    ForEach(pins) { pin in
                        placed(pin, at: viewport.point(latitude: pin.latitude, longitude: pin.longitude), now: context.date)
                    }
                }
                .frame(width: CGFloat(viewport.width), height: CGFloat(viewport.height), alignment: .topLeading)
            }
        }
    }

    @ViewBuilder
    private func placed(_ pin: LocationKnownPin, at point: CGPoint, now: Date) -> some View {
        let view = LocationKnownPinView(pin: pin, age: LocationKnownAge.text(since: pin.at, now: now, locale: locale),
                                        opacity: pin.opacity(now: now))
        Group {
            if let actions = menu?(pin) {
                Menu {
                    Button(action: actions.ask) { Label(LocationAskWording.action, systemImage: "location.magnifyingglass") }
                    if let withdraw = actions.withdraw {
                        Button(role: .destructive, action: withdraw) {
                            Label(LocationKnownWording.withdraw, systemImage: "location.slash")
                        }
                    }
                } label: { view }
                .accessibilityIdentifier("location.known.pin.\(pin.id)")
            } else {
                view.allowsHitTesting(false)
            }
        }
        .fixedSize()
        .position(x: point.x, y: point.y)
    }
}

/// Ce qu'on peut faire depuis l'épingle d'une dernière position connue.
struct LocationKnownPinMenu {
    let ask: () -> Void
    /// `nil` quand ma position n'est pas chez elle.
    let withdraw: (() -> Void)?
}

/// Les gestes de « Tu es où ? » que les écrans partagent : la demande et le retrait, leur issue dite en toast.
enum LocationAskGestures {
    static func ask(_ userId: String, asker: LocationAsking = LocationAskCenter.live) async {
        let note = await askedNote(userId, asker: asker)
        if note.isSent {
            FeedbackToastManager.shared.showSuccess(note.text)
        } else {
            FeedbackToastManager.shared.showError(note.text)
        }
    }

    /// La même demande, son issue rendue à l'écran qui la dit à côté du geste (la fiche d'un ami, #23315).
    static func askedNote(_ userId: String, asker: LocationAsking = LocationAskCenter.live) async -> LocationAskNote {
        let note = LocationAskNote(await asker.ask(userId: userId))
        if note.isSent { HapticFeedback.light() }
        return note
    }

    static func withdraw(_ userId: String, asker: LocationAsking = LocationAskCenter.live) async {
        switch await asker.withdrawMine(from: userId) {
        case .withdrawn: FeedbackToastManager.shared.showSuccess(LocationKnownWording.withdrawn)
        case .offline, .failed: FeedbackToastManager.shared.showError(LocationKnownWording.withdrawFailed)
        }
    }

    static func menu(for userId: String, asker: LocationAsking = LocationAskCenter.live) -> LocationKnownPinMenu {
        LocationKnownPinMenu(
            ask: { Task { await ask(userId, asker: asker) } },
            withdraw: asker.hasSentMine(to: userId) ? { Task { await withdraw(userId, asker: asker) } } : nil
        )
    }
}

/// Les dernières positions connues de la carte unifiée : lues au magasin des positions (déjà sans celles des
/// personnes présentes en direct), nommées par l'annuaire de mes cercles.
struct UnifiedMapKnownPins: View {
    @ObservedObject var holder: UnifiedMapViewportHolder
    @ObservedObject var live: SharedLocationsLive
    let people: CirclePeopleResolving
    let opacity: Double

    @State private var directory: [String: CirclePerson] = [:]

    var body: some View {
        let known = live.shownKnown
        LocationKnownPinsLayer(viewport: holder.viewport, pins: LocationKnownPin.make(known, people: directory),
                               menu: { LocationAskGestures.menu(for: $0.id) })
            .opacity(opacity)
            .task(id: known.map(\.userId)) {
                let ids = known.map(\.userId)
                guard !ids.isEmpty else { return }
                directory = await people.people(for: ids)
            }
    }
}
