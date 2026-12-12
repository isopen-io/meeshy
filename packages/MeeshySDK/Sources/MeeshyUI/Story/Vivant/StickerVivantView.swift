import SwiftUI
import UIKit
import MeeshySDK

// MARK: - Le sticker vivant à l'écran (#23432)

/// **Un sticker vivant** : un sticker Instant dont UNE donnée se met à jour
/// par événement tant qu'il est à l'écran. La même vue sert la case du
/// sélecteur, l'image qui part et la bulle qui la reçoit.
///
/// L'horloge, le premier : l'événement est « une seconde passe ». Il vient de
/// `TimelineView`, qui ne bat que pour une vue montée : une bulle qui défile
/// hors de l'écran cesse de battre, et revient à l'heure juste. À chaque
/// battement, seules les aiguilles se redessinent ; le cadran et ce que
/// l'auteur a saisi restent tels quels. Avec « Réduire les animations », la
/// trotteuse disparaît et l'événement devient « une minute passe ».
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
            face
            if let now {
                live(at: now)
            } else {
                TimelineView(.periodic(from: StickerVivantTick.minuteStart(of: Date()), by: tickInterval)) { context in
                    live(at: context.date)
                }
            }
        }
        .frame(width: side, height: side)
    }

    /// L'événement : une seconde, ou une minute quand le mouvement est réduit.
    private var tickInterval: TimeInterval { reduceMotion ? 60 : 1 }

    /// Ce qui ne bouge pas : redessiné seulement si ce que l'auteur a saisi change.
    @ViewBuilder
    private var face: some View {
        switch vivant {
        case .horloge: StickerVivantDialFace(values: values, side: side).equatable().accessibilityHidden(true)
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
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isImage)
        .accessibilityLabel(StickerVivantSpeech.label(vivant, values: values, live: digits.text))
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

/// **Ce que VoiceOver dit d'un sticker vivant** : son nom, ce que l'auteur a saisi, et l'heure qu'il montre.
enum StickerVivantSpeech {
    static func label(_ vivant: StickerVivant, values: StickerVivantValues, live: String) -> String {
        let written = vivant.written.compactMap { values($0) }
        let clock = String(format: String(localized: "sticker.vivant.live.a11y", defaultValue: "en direct, il est %@",
                                          bundle: .module), live)
        return ([vivant.title] + written + [clock]).joined(separator: ", ")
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
