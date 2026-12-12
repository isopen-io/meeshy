import SwiftUI
import UIKit
import MeeshySDK

// MARK: - Le sticker vivant à l'écran (#23432)

/// **Un sticker vivant à l'écran** : la même vue sert la case du sélecteur,
/// l'image qui part et la bulle qui la reçoit.
///
/// Un dessin FIGÉ (calendrier, épingle, pile…) est dessiné une fois : aucun
/// battement. Une donnée VIVANTE (l'heure des horloges) est mise à jour par
/// l'événement « le temps passe », que `TimelineView` ne délivre qu'à une vue
/// montée : une bulle qui défile hors de l'écran cesse de battre, et revient à
/// l'heure juste. Le cadran bat chaque seconde et n'en redessine que les
/// aiguilles ; les horloges numériques battent à la minute. Avec « Réduire les
/// animations », plus de trotteuse : tout bat à la minute.
/// `now` fige l'heure : c'est l'image qui part.
public struct StickerVivantView: View {
    private let vivant: StickerVivant
    private let values: StickerVivantValues
    private let side: CGFloat
    private let now: Date?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public init(vivant: StickerVivant, slots: [String: String], side: CGFloat, now: Date? = nil) {
        self.vivant = vivant
        self.values = StickerVivantValues(slots: slots)
        self.side = side
        self.now = now
    }

    public var body: some View {
        ZStack {
            if vivant.live == nil {
                still.voiced(StickerVivantSpeech.label(vivant, values: values, live: nil))
            } else {
                still.accessibilityHidden(true)
                if let now {
                    live(at: now)
                } else {
                    TimelineView(.periodic(from: StickerVivantTick.minuteStart(of: Date()), by: tickInterval)) { context in
                        live(at: context.date)
                    }
                }
            }
        }
        .frame(width: side, height: side)
    }

    /// L'événement : chaque seconde pour la trotteuse du cadran, chaque minute sinon.
    private var tickInterval: TimeInterval { vivant == .horloge && !reduceMotion ? 1 : 60 }

    /// Ce qui ne bouge pas : un dessin figé entier, ou le cadran sans ses aiguilles.
    @ViewBuilder
    private var still: some View {
        switch vivant {
        case .horloge: StickerVivantDialFace(values: values, side: side).equatable()
        case .flip, .reveil, .neon: Color.clear
        case .calendrier: StickerVivantCalendarArt(values: values, side: side)
        case .billet: StickerVivantTicketArt(values: values, side: side)
        case .epingle: StickerVivantPinArt(values: values, side: side)
        case .polaroid: StickerVivantPolaroidArt(values: values, side: side)
        case .meteo: StickerVivantWeatherArt(values: values, side: side)
        case .pile: StickerVivantBatteryArt(values: values, side: side)
        case .route: StickerVivantRoadArt(values: values, side: side)
        case .bulle: StickerVivantBubbleArt(values: values, side: side)
        }
    }

    /// Ce que l'événement met à jour, et ce que VoiceOver en dit.
    private func live(at date: Date) -> some View {
        let reading = StickerVivantClock.reading(at: date, timeZoneID: values.slots[StickerVivant.timeZoneSlot])
        let digits = StickerVivantDigits.of(reading, twelveHour: StickerVivantTick.twelveHour,
                                            am: Calendar.current.amSymbol, pm: Calendar.current.pmSymbol)
        return Group {
            switch vivant {
            case .horloge:
                StickerVivantDialHands(hands: StickerVivantClock.hands(reading), seconds: !reduceMotion, side: side)
            case .flip: StickerVivantFlipArt(values: values, digits: digits, side: side)
            case .reveil: StickerVivantAlarmArt(values: values, digits: digits, side: side)
            case .neon: StickerVivantNeonArt(values: values, digits: digits, side: side)
            case .calendrier, .billet, .epingle, .polaroid, .meteo, .pile, .route, .bulle: Color.clear
            }
        }
        .frame(width: side, height: side)
        .voiced(StickerVivantSpeech.label(vivant, values: values, live: digits.text))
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
}

/// **Ce que VoiceOver dit d'un sticker vivant** : son nom, ce qu'il écrit, et l'heure qu'il montre s'il vit.
enum StickerVivantSpeech {
    static func label(_ vivant: StickerVivant, values: StickerVivantValues, live: String?) -> String {
        let written = vivant.written.compactMap { values($0) }
        let clock = live.map {
            String(format: String(localized: "sticker.vivant.live.a11y", defaultValue: "en direct, il est %@",
                                  bundle: .module), $0)
        }
        return ([vivant.title] + written + [clock].compactMap { $0 }).joined(separator: ", ")
    }
}

// MARK: - L'hôte qui ENVOIE un sticker vivant

/// **Les stickers vivants n'apparaissent que si un hôte sait les envoyer** (loi 4).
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
    /// L'hôte reçoit l'Instant touché et les emplacements qui partent au fil (`StickerVivant.slots`).
    public func stickerVivantsProvided(onPick: @escaping (StickerVivant, [String: String]) -> Void) -> some View {
        environment(\.stickerVivantPick, onPick)
    }
}

// MARK: - L'image qui part avec le message

extension StickerVivant {

    /// **Le PNG joint** — le repli des clients qui ne redessinent pas encore ce
    /// sticker : le dessin tel qu'il est à l'instant de l'envoi.
    @MainActor
    public func stillImage(slots: [String: String], at now: Date = Date(), side: CGFloat = 256) -> UIImage? {
        let renderer = ImageRenderer(content: StickerVivantView(vivant: self, slots: slots, side: side, now: now))
        renderer.scale = 2
        renderer.isOpaque = false
        return renderer.uiImage
    }
}
