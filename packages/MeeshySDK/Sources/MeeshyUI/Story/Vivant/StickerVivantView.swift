import SwiftUI
import UIKit
import MeeshySDK

// MARK: - L'Instant vivant à l'écran (#23432)

/// **Un Instant vivant** : un dessin qui écrit sa donnée en lui-même — la même
/// vue sert la case du sélecteur, l'image qui part et la bulle qui la reçoit.
///
/// Une horloge en direct LIT l'heure, au fuseau de l'expéditeur, tant qu'elle
/// est à l'écran : `TimelineView` ne bat que pour une vue montée, donc une
/// bulle qui défile hors de l'écran cesse de battre, et reprend à l'heure
/// juste en revenant. La trotteuse avance chaque seconde ; avec « Réduire les
/// animations », elle disparaît et le cadran ne change qu'à la minute.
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
        Group {
            if vivant.isLive, now == nil {
                TimelineView(.periodic(from: StickerVivantTick.minuteStart(of: Date()), by: tickInterval)) { context in
                    face(at: context.date)
                }
            } else {
                face(at: now ?? Date())
            }
        }
        .frame(width: side, height: side)
    }

    /// La trotteuse ne vit que sur le cadran, et jamais quand le mouvement est réduit.
    private var ticksSeconds: Bool { vivant == .horloge && !reduceMotion }
    private var tickInterval: TimeInterval { ticksSeconds ? 1 : 60 }

    private func face(at date: Date) -> some View {
        let reading = StickerVivantClock.reading(at: date, timeZoneID: values.slots[StickerVivant.timeZoneSlot])
        let digits = StickerVivantDigits.of(reading, twelveHour: StickerVivantTick.twelveHour,
                                            am: Calendar.current.amSymbol, pm: Calendar.current.pmSymbol)
        return art(reading: reading, digits: digits)
            .frame(width: side, height: side)
            .accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isImage)
            .accessibilityLabel(StickerVivantSpeech.label(vivant, values: values, live: vivant.isLive ? digits.text : nil))
    }

    @ViewBuilder
    private func art(reading: StickerVivantClock.Reading, digits: StickerVivantDigits) -> some View {
        switch vivant {
        case .horloge: StickerVivantDialArt(values: values, reading: reading, ticks: ticksSeconds, side: side)
        case .flip: StickerVivantFlipArt(values: values, digits: digits, side: side)
        case .reveil: StickerVivantAlarmArt(values: values, digits: digits, side: side)
        case .neon: StickerVivantNeonArt(values: values, digits: digits, side: side)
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
}

/// Le battement d'une horloge en direct : aligné sur la minute, pour que le
/// chiffre change avec elle et non une minute après l'ouverture.
enum StickerVivantTick {
    static func minuteStart(of date: Date) -> Date {
        Date(timeIntervalSinceReferenceDate: (date.timeIntervalSinceReferenceDate / 60).rounded(.down) * 60)
    }

    static let twelveHour = StickerVivantDigits.usesTwelveHour()
}

/// **Ce que VoiceOver dit d'un Instant** : son nom, ce qu'il écrit, et l'heure qu'il montre s'il vit.
enum StickerVivantSpeech {
    static func label(_ vivant: StickerVivant, values: StickerVivantValues, live: String?) -> String {
        let written = vivant.data.compactMap { values($0) }
        let clock = live.map {
            String(format: String(localized: "sticker.vivant.live.a11y", defaultValue: "en direct, il est %@",
                                  bundle: .module), $0)
        }
        return ([vivant.title] + written + [clock].compactMap { $0 }).joined(separator: ", ")
    }
}

// MARK: - L'hôte qui ENVOIE un Instant vivant

/// **Les Instants vivants n'apparaissent que si un hôte sait les envoyer** (loi 4).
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

    /// **Le PNG joint** — le repli des clients qui ne redessinent pas encore cet
    /// Instant : le dessin tel qu'il est à l'instant de l'envoi.
    @MainActor
    public func stillImage(slots: [String: String], at now: Date = Date(), side: CGFloat = 256) -> UIImage? {
        let renderer = ImageRenderer(content: StickerVivantView(vivant: self, slots: slots, side: side, now: now))
        renderer.scale = 2
        renderer.isOpaque = false
        return renderer.uiImage
    }
}
