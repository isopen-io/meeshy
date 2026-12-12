import SwiftUI
import UIKit
import MeeshySDK

// MARK: - Un dessin d'Instant à l'écran (#23432)

/// **Un dessin d'Instant à l'écran** : la même vue sert la case du sélecteur,
/// l'image qui part et la bulle qui la reçoit.
///
/// FIGÉ, il montre ce que l'expéditeur a envoyé — une horloge met ses
/// aiguilles à l'heure écrite —, et ne bat pas. EN DIRECT (l'expéditeur l'a
/// décidé, `StickerLive`), l'heure est mise à jour par l'événement « le temps
/// passe », que `TimelineView` ne délivre qu'à une vue montée : une bulle qui
/// défile hors de l'écran cesse de battre, et revient à l'heure juste. Le
/// cadran bat chaque seconde et n'en redessine que les aiguilles ; le reste
/// bat à la minute. Avec « Réduire les animations », plus de trotteuse.
/// `now` fige l'instant : c'est l'image qui part.
public struct StickerVivantView: View {
    private let vivant: StickerVivant
    private let values: StickerVivantValues
    private let live: StickerLive?
    private let side: CGFloat
    private let now: Date?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public init(vivant: StickerVivant, slots: [String: String], side: CGFloat, now: Date? = nil) {
        self.vivant = vivant
        self.values = StickerVivantValues(slots: slots)
        self.live = StickerLive.of(slots).flatMap { $0.datum == vivant.livable ? $0 : nil }
        self.side = side
        self.now = now
    }

    public var body: some View {
        Group {
            if let live, now == nil {
                TimelineView(.periodic(from: StickerVivantTick.minuteStart(of: Date()), by: tickInterval)) { context in
                    drawn(StickerVivantClock.reading(at: context.date, timeZoneID: live.timeZoneID), live: true)
                }
            } else if let live, let now {
                drawn(StickerVivantClock.reading(at: now, timeZoneID: live.timeZoneID), live: true)
            } else {
                drawn(stillReading, live: false)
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

    /// Le dessin à l'heure `reading`. En direct, l'heure écrite cède la place à celle qu'il est.
    private func drawn(_ reading: StickerVivantClock.Reading, live: Bool) -> some View {
        let digits = StickerVivantDigits.of(reading, twelveHour: StickerVivantTick.twelveHour,
                                            am: Calendar.current.amSymbol, pm: Calendar.current.pmSymbol)
        let shown = live ? values.replacing(.heure, with: digits.text) : values
        return art(shown, reading: reading, digits: digits, seconds: live && now == nil && !reduceMotion)
            .frame(width: side, height: side)
            .voiced(StickerVivantSpeech.label(vivant, values: shown, live: live ? digits.text : nil))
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
        case .calendrier: StickerVivantCalendarArt(values: shown, side: side)
        case .billet: StickerVivantTicketArt(values: shown, side: side)
        case .epingle: StickerVivantPinArt(values: shown, side: side)
        case .polaroid: StickerVivantPolaroidArt(values: shown, side: side)
        case .meteo: StickerVivantWeatherArt(values: shown, side: side)
        case .pile: StickerVivantBatteryArt(values: shown, side: side)
        case .route: StickerVivantRoadArt(values: shown, side: side)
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
}

/// **Ce que VoiceOver dit d'un dessin d'Instant** : son nom, ce qu'il écrit, et l'heure qu'il montre s'il vit.
enum StickerVivantSpeech {
    static func label(_ vivant: StickerVivant, values: StickerVivantValues, live: String?) -> String {
        let written = vivant.data.filter { live == nil || $0 != vivant.livable }.compactMap { values($0) }
        let clock = live.map {
            String(format: String(localized: "sticker.vivant.live.a11y", defaultValue: "en direct, il est %@",
                                  bundle: .module), $0)
        }
        return ([vivant.title] + written + [clock].compactMap { $0 }).joined(separator: ", ")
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
