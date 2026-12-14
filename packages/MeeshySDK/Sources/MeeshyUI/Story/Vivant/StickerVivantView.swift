import SwiftUI
import UIKit
import MeeshySDK

// MARK: - Un dessin d'Instant à l'écran (#23432)

/// **Un dessin d'Instant à l'écran** : la même vue sert la case du sélecteur,
/// l'image qui part et la bulle qui la reçoit.
///
/// FIGÉ, il montre ce que l'expéditeur a envoyé — une horloge met ses
/// aiguilles à l'heure écrite —, et ne bat pas. EN DIRECT (l'expéditeur l'a
/// décidé, `StickerLive`), chaque donnée de l'horloge qu'il porte — l'heure, la
/// date, la saison (#23810), le moment de la journée (#23811) — est mise à jour, au fuseau de l'expéditeur,
/// par l'événement « le temps passe », que `TimelineView` ne délivre qu'à une
/// vue montée : une bulle qui défile hors de l'écran cesse de battre, et
/// revient à l'heure juste. Le
/// cadran bat chaque seconde et n'en redessine que les aiguilles ; le reste
/// bat à la minute. Avec « Réduire les animations », plus de trotteuse.
/// `now` fige l'instant : c'est l'image qui part.
public struct StickerVivantView: View {
    private let vivant: StickerVivant
    private let values: StickerVivantValues
    private let live: StickerLive?
    private let side: CGFloat
    private let now: Date?
    private let target: StickerLiveTarget?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Ce que le partage en direct de l'expéditeur montre (#23813, #23815) ; `nil` sans partage en cours.
    @Environment(\.stickerSenderState) private var sender

    public init(vivant: StickerVivant, slots: [String: String], side: CGFloat, now: Date? = nil) {
        self.vivant = vivant
        self.values = StickerVivantValues(slots: slots)
        self.live = StickerLive.of(slots).flatMap { $0.datum == vivant.livable ? $0 : nil }
        self.side = side
        self.now = now
        self.target = StickerLiveTarget.of(slots)
    }

    public var body: some View {
        Group {
            if let live, now == nil {
                TimelineView(.periodic(from: StickerVivantTick.minuteStart(of: Date()), by: tickInterval)) { context in
                    drawn(at: context.date, live: live)
                }
            } else if let live, let now {
                drawn(at: now, live: live)
            } else {
                drawn(stillReading, shown: values, live: false)
            }
        }
        .frame(width: side, height: side)
    }

    /// L'événement : chaque seconde pour la trotteuse du cadran, chaque minute sinon.
    private var tickInterval: TimeInterval { vivant == .horloge && !reduceMotion ? 1 : 60 }

    /// L'heure d'un dessin FIGÉ : celle que l'expéditeur a écrite ; à défaut, l'instant de l'image.
    private var stillReading: StickerVivantClock.Reading {
        values(.heure).flatMap {
            StickerVivantClock.reading(parsing: $0, am: Calendar.current.amSymbol, pm: Calendar.current.pmSymbol)
        } ?? StickerVivantClock.reading(at: now ?? Date(), timeZoneID: nil)
    }

    /// Le dessin EN DIRECT à l'instant `date` : chaque donnée de l'horloge qu'il porte cède la place à celle de
    /// l'expéditeur, lue à son fuseau, et la donnée suivie qu'il MARQUE à celle que son partage en direct montre.
    /// Un Instant parti en direct pour son heure ne suit rien d'autre : ce que l'expéditeur a écrit reste.
    private func drawn(at date: Date, live: StickerLive) -> some View {
        let clock = StickerVivantTick.texts(vivant.data, at: date, timeZoneID: live.timeZoneID)
        let followed = sender?.texts([live.datum], target: target) ?? [:]
        return drawn(StickerVivantClock.reading(at: date, timeZoneID: live.timeZoneID),
                     shown: values.replacing(clock.merging(followed) { time, _ in time }), live: true)
    }

    /// Le réseau de l'expéditeur, que la pile en direct montre.
    private var network: LiveDeviceNetwork? { live != nil && now == nil ? sender?.device?.network : nil }

    /// Le dessin à l'heure `reading`, avec les valeurs `shown`.
    private func drawn(_ reading: StickerVivantClock.Reading, shown: StickerVivantValues, live: Bool) -> some View {
        let digits = StickerVivantDigits.of(reading, twelveHour: StickerVivantTick.twelveHour,
                                            am: Calendar.current.amSymbol, pm: Calendar.current.pmSymbol)
        return art(shown, reading: reading, digits: digits, seconds: live && now == nil && !reduceMotion)
            .frame(width: side, height: side)
            .voiced(StickerVivantSpeech.label(vivant, values: shown, live: live, network: live ? network : nil))
    }

    @ViewBuilder
    private func art(_ shown: StickerVivantValues, reading: StickerVivantClock.Reading,
                     digits: StickerVivantDigits, seconds: Bool) -> some View {
        switch vivant {
        case .horloge:
            ZStack {
                StickerVivantDialFace(values: values, side: side).equatable()
                StickerVivantDialHands(hands: StickerVivantClock.hands(reading), seconds: seconds, side: side)
            }
        case .flip: StickerVivantFlipArt(values: shown, digits: digits, side: side)
        case .reveil: StickerVivantAlarmArt(values: shown, digits: digits, side: side)
        case .neon: StickerVivantNeonArt(values: shown, digits: digits, side: side)
        case .ciel: StickerVivantDaylightArt(values: shown, hour: reading.hour, side: side)
        case .calendrier: StickerVivantCalendarArt(values: shown, side: side)
        case .billet: StickerVivantTicketArt(values: shown, side: side)
        case .epingle: StickerVivantPinArt(values: shown, side: side)
        case .polaroid: StickerVivantPolaroidArt(values: shown, side: side)
        case .meteo: StickerVivantWeatherArt(values: shown, side: side)
        case .pile: StickerVivantBatteryArt(values: shown, side: side, network: network)
        case .route: StickerVivantRoadArt(values: shown, side: side)
        case .tension: StickerVivantPressureArt(values: shown, side: side)
        case .bulle: StickerVivantBubbleArt(values: shown, side: side)
        }
    }
}

private extension View {
    /// Le sticker est UNE image pour VoiceOver, qui dit ce qu'elle montre.
    func voiced(_ label: String) -> some View {
        accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isImage)
            .accessibilityLabel(label)
    }
}

/// Le battement de l'heure vivante : aligné sur la minute, pour que l'heure
/// change avec elle et non une minute après l'ouverture.
enum StickerVivantTick {
    static func minuteStart(of date: Date) -> Date {
        Date(timeIntervalSinceReferenceDate: (date.timeIntervalSinceReferenceDate / 60).rounded(.down) * 60)
    }

    static let twelveHour = StickerVivantDigits.usesTwelveHour()

    /// L'heure en direct écrite dans le cycle du lecteur — ce qu'un Instant de
    /// Mee pose à la place de l'heure saisie.
    static func text(at date: Date, timeZoneID: String?) -> String {
        StickerVivantDigits.of(StickerVivantClock.reading(at: date, timeZoneID: timeZoneID), twelveHour: twelveHour,
                               am: Calendar.current.amSymbol, pm: Calendar.current.pmSymbol).text
    }

    /// L'heure en direct pour des AIGUILLES (#23606) : sur 24 heures, quel que soit le cycle du lecteur — un
    /// cadran ne lit ni AM ni PM, et « 7:53 PM » n'est pas une heure qu'il sait poser.
    static func dialText(at date: Date, timeZoneID: String?) -> String {
        StickerVivantDigits.of(StickerVivantClock.reading(at: date, timeZoneID: timeZoneID), twelveHour: false).text
    }

    /// La date en direct (#23810), au fuseau de l'expéditeur, dans le style que la case montre.
    static func dateText(at date: Date, timeZoneID: String?) -> String {
        var style = Date.FormatStyle(date: .abbreviated, time: .omitted)
        style.timeZone = StickerVivantClock.timeZone(timeZoneID) ?? .current
        return date.formatted(style)
    }

    /// La saison en direct (#23810) : celle du mois et de l'hémisphère du fuseau de l'expéditeur.
    static func seasonText(at date: Date, timeZoneID: String?) -> String {
        let zone = StickerVivantClock.timeZone(timeZoneID) ?? .current
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let month = calendar.component(.month, from: date)
        return StickerInstantPrefill.seasonName(StickerInstantPrefill.season(month: month, timeZone: zone))
    }

    /// Le moment de la journée en direct (#23811) : celui de l'heure de l'expéditeur, à son fuseau.
    static func momentText(at date: Date, timeZoneID: String?) -> String {
        let hour = StickerVivantClock.reading(at: date, timeZoneID: timeZoneID).hour
        return StickerInstantPrefill.momentName(StickerMomentOfDay.of(hour: hour))
    }

    /// **Ce qu'un Instant en direct réécrit à `date`** : chaque donnée de l'horloge qu'il porte
    /// (`StickerLive.refreshed(in:)`), au fuseau de l'expéditeur. `dial` : l'heure sur 24 heures, pour des
    /// aiguilles ou des segments.
    static func texts(_ data: [StickerInstantData], at date: Date, timeZoneID: String?,
                      dial: Bool = false) -> [StickerInstantData: String] {
        let pairs: [(StickerInstantData, String)] = StickerLive.refreshed(in: data).compactMap { datum in
            switch datum {
            case .heure: (datum, dial ? dialText(at: date, timeZoneID: timeZoneID) : text(at: date, timeZoneID: timeZoneID))
            case .date: (datum, dateText(at: date, timeZoneID: timeZoneID))
            case .saison: (datum, seasonText(at: date, timeZoneID: timeZoneID))
            case .moment: (datum, momentText(at: date, timeZoneID: timeZoneID))
            default: nil
            }
        }
        return Dictionary(pairs, uniquingKeysWith: { first, _ in first })
    }
}

/// **Ce que VoiceOver dit d'un dessin d'Instant** : son nom, ce qu'il écrit, et qu'il vit. Un dessin qui porte
/// l'heure la dit en dernier (« en direct, il est 18:42 ») ; un autre dit « en direct » après ses données.
enum StickerVivantSpeech {
    static func label(_ vivant: StickerVivant, values: StickerVivantValues, live: Bool,
                      network: LiveDeviceNetwork? = nil) -> String {
        let clock = live && vivant.data.contains(.heure) ? values(.heure) : nil
        let written = vivant.data.filter { clock == nil || $0 != .heure }.compactMap { values($0) }
            + [network.map(networkName)].compactMap { $0 }
        let tail: String? = if let clock {
            String(format: String(localized: "sticker.vivant.live.a11y", defaultValue: "en direct, il est %@",
                                  bundle: .module), clock)
        } else if live {
            String(localized: "sticker.vivant.live.short.a11y", defaultValue: "en direct", bundle: .module)
        } else {
            nil
        }
        return ([vivant.title] + written + [tail].compactMap { $0 }).joined(separator: ", ")
    }

    /// Le réseau de l'expéditeur, dit en clair.
    static func networkName(_ network: LiveDeviceNetwork) -> String {
        switch network {
        case .wifi: String(localized: "sticker.vivant.network.wifi.a11y", defaultValue: "en Wi-Fi", bundle: .module)
        case .cellular: String(localized: "sticker.vivant.network.cellular.a11y", defaultValue: "sur le réseau mobile",
                               bundle: .module)
        case .offline: String(localized: "sticker.vivant.network.offline.a11y", defaultValue: "hors ligne", bundle: .module)
        }
    }
}

// MARK: - L'expéditeur suivi par un Instant en direct

/// **L'état de l'expéditeur, posé par l'hôte de la bulle** (#23813, #23815) : le SDK ne lit aucun partage, il
/// dessine celui qu'on lui remet.
public struct StickerSenderStateKey: EnvironmentKey {
    public static let defaultValue: StickerSenderState? = nil
}

extension EnvironmentValues {
    public var stickerSenderState: StickerSenderState? {
        get { self[StickerSenderStateKey.self] }
        set { self[StickerSenderStateKey.self] = newValue }
    }
}

// MARK: - L'hôte qui ENVOIE un dessin d'Instant

/// **Les dessins d'Instants n'apparaissent que si un hôte sait les envoyer** (loi 4).
public struct StickerVivantPickKey: EnvironmentKey {
    public static let defaultValue: ((StickerVivant, [String: String]) -> Void)? = nil
}

extension EnvironmentValues {
    public var stickerVivantPick: ((StickerVivant, [String: String]) -> Void)? {
        get { self[StickerVivantPickKey.self] }
        set { self[StickerVivantPickKey.self] = newValue }
    }
}

extension View {
    /// L'hôte reçoit le dessin touché et les emplacements qui partent au fil (`StickerVivant.slots`) :
    /// en direct, ils portent le marqueur et le fuseau (`StickerLive`).
    public func stickerVivantsProvided(onPick: @escaping (StickerVivant, [String: String]) -> Void) -> some View {
        environment(\.stickerVivantPick, onPick)
    }
}

// MARK: - L'image qui part avec le message

extension StickerVivant {

    /// **Le PNG joint** — le repli des clients qui ne redessinent pas encore ce
    /// dessin : tel qu'il est à l'instant de l'envoi.
    @MainActor
    public func stillImage(slots: [String: String], at now: Date = Date(), side: CGFloat = 256) -> UIImage? {
        let renderer = ImageRenderer(content: StickerVivantView(vivant: self, slots: slots, side: side, now: now))
        renderer.scale = 2
        renderer.isOpaque = false
        return renderer.uiImage
    }
}
