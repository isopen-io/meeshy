import MeeshyUI
import SwiftUI
import UIKit

/// Le pavé de code du Kernel (K57, N1, N3, N9) : sans cadenas (#22450), points de saisie, pavé de
/// 44 pt, bascule vers un code alphanumérique, secousse et haptique d'échec.
/// Vivant (#23088) : les touches rebondissent, les points grossissent à la couleur de l'hôte (`KernelPinPadLook`).
/// Le dernier chiffre remplit son point avant la soumission, et les points pleins ondulent tant que l'hôte
/// vérifie le code et charge ce qu'il ouvre (#23671). VoiceOver annonce « chiffre saisi », jamais le chiffre.
struct KernelPinPad: View {
    let title: String
    var subtitle: String?
    var warning: String?
    var minimumLength: Int = 6
    /// À la création d'un code (N1), l'alphanumérique est dit « recommandé ».
    var recommendsAlphanumeric = false
    /// L'assistant a déjà fait choisir le type (N1a) : pas de bascule ici.
    var allowsAlphanumeric = true
    var isWorking: Bool = false
    /// Incrémenté par l'hôte à chaque refus : déclenche secousse et haptique.
    var rejection: Int = 0
    let onSubmit: (String) -> Void

    @State private var entry = KernelPinEntry()
    @State private var alphanumeric = false
    @State private var shake: CGFloat = 0
    /// Le battement du dernier point (#23671) : rempli et grossi avant que le code parte. Sa tâche s'annule si le
    /// pavé disparaît ou si l'app quitte l'avant-plan : un code ne part jamais d'un pavé qu'on a quitté.
    @State private var lastDotBeat: Task<Void, Never>?
    @Environment(\.scenePhase) private var scenePhase
    /// Le code alphanumérique tient le clavier : le panneau d'ajout le sait et rapetisse (P5, comme la recherche de lieu).
    @FocusState private var focus: KernelPinField?
    /// Les touches suivent la taille du texte : un chiffre ne se rogne jamais aux tailles d'accessibilité.
    @ScaledMetric(relativeTo: .title) private var keyWidth: CGFloat = 72
    @ScaledMetric(relativeTo: .title) private var keyHeight: CGFloat = 56
    /// L'accent de l'hôte : la conversation dans le fil, le post ou la scène dans le compositeur.
    @Environment(\.composerPanelTint) private var hostTint
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    /// Le code soumis tient ses points : pendant le battement, puis tant que l'hôte travaille.
    private var holdsSubmittedCode: Bool { lastDotBeat != nil || isWorking }

    var body: some View {
        // Le panneau compact a la hauteur du clavier : le pavé défile plutôt que de pousser l'en-tête hors de l'écran.
        ScrollView {
            pinContent.frame(maxWidth: .infinity)
        }
        .modifier(ComposerPanelFieldFocusReport(focused: focus == .code))
        .onDisappear(perform: cancelLastDotBeat)
        .adaptiveOnChange(of: scenePhase) { _, phase in
            if KernelPinPadLook.cancelsLastDotBeat(phase) { cancelLastDotBeat() }
        }
    }

    private var pinContent: some View {
        VStack(spacing: 14) {
            header
            if alphanumeric { alphanumericField } else { dots }
            if let warning {
                Text(warning)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(MeeshyColors.error)
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isStaticText)
                    .meeshyPopTransition()
            }
            if alphanumeric { submitButton } else { pad }
            if allowsAlphanumeric { typeSwitch }
        }
        .padding(.horizontal, MeeshySpacing.xxl)
        .padding(.vertical, MeeshySpacing.lg)
        .modifier(KernelShake(amount: shake))
        .adaptiveOnChange(of: rejection) { _, _ in
            entry.clear()
            HapticFeedback.error()
            withAnimation(.default) { shake += 1 }
        }
        .disabled(holdsSubmittedCode)
    }

    private var typeSwitch: some View {
        Button(alphanumeric
                   ? String(localized: "kernel.pin.useDigits", defaultValue: "Code à chiffres")
                   : recommendsAlphanumeric
                       ? String(localized: "kernel.pin.useAlphanumeric.recommended", defaultValue: "Utiliser un code alphanumérique (recommandé)")
                       : String(localized: "kernel.pin.useAlphanumeric", defaultValue: "Code alphanumérique")) {
                entry.clear()
                alphanumeric.toggle()
                focus = alphanumeric ? .code : nil
            }
            .font(.footnote)
    }

    private var header: some View {
        VStack(spacing: 6) {
            Text(title).font(.title3.weight(.semibold)).multilineTextAlignment(.center)
            if let subtitle {
                Text(subtitle).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
        }
    }

    private var dots: some View {
        let filledCount = entry.filledCount(holding: holdsSubmittedCode)
        let accent = KernelPinPadLook.accent(host: hostTint)
        let waves = KernelPinPadLook.waves(isWorking: isWorking, reduceMotion: reduceMotion)
        return TimelineView(.animation(minimumInterval: nil, paused: !waves)) { timeline in
            HStack(spacing: 14) {
                ForEach(0..<max(KernelPinEntry.pinLength, filledCount), id: \.self) { index in
                    let filled = index < filledCount
                    let wave = waves && filled ? KernelPinPadLook.waveScale(index: index, at: timeline.date.timeIntervalSinceReferenceDate) : 1
                    Circle()
                        .strokeBorder(filled ? accent : Color.primary.opacity(0.4), lineWidth: 1.5)
                        .background(Circle().fill(filled ? accent : Color.clear))
                        .frame(width: 14, height: 14)
                        .scaleEffect(KernelPinPadLook.dotScale(filled: filled) * wave)
                        .shadow(color: filled ? accent.opacity(0.45) : .clear, radius: filled ? 4 : 0)
                        .animation(KernelPinPadLook.motion(reduceMotion: reduceMotion), value: filled)
                }
            }
        }
        .accessibilityElement()
        .accessibilityLabel(String(localized: "kernel.pin.count", defaultValue: "\(filledCount) chiffres saisis"))
        .accessibilityValue(isWorking ? String(localized: "kernel.pin.working", defaultValue: "Vérification du code") : "")
    }

    private var alphanumericField: some View {
        MeeshyPasswordField(String(localized: "kernel.pin.placeholder", defaultValue: "Code"), text: $entry.code, role: .secret,
                            focus: $focus, equals: .code)
            .submitLabel(.go)
            .onSubmit(submit)
            .padding(MeeshySpacing.md)
            .background(RoundedRectangle(cornerRadius: 12).fill(Color(.secondarySystemBackground)))
    }

    private var submitButton: some View {
        MeeshyButton(String(localized: "kernel.pin.submit", defaultValue: "Valider"),
                     width: .fill, isPending: isWorking,
                     disabledReason: entry.code.count < minimumLength ? String(localized: "kernel.pin.tooShort", defaultValue: "Code trop court") : nil,
                     action: submit)
    }

    private var pad: some View {
        let keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"]
        return LazyVGrid(columns: Array(repeating: GridItem(.flexible(minimum: MeeshyControlSize.tapTarget, maximum: keyWidth + 4), spacing: 18), count: 3), spacing: 10) {
            ForEach(keys, id: \.self) { key in
                if key.isEmpty {
                    Color.clear.frame(height: keyHeight)
                } else {
                    Button { tap(key) } label: {
                        Text(key).font(.title.weight(.medium)).lineLimit(1).minimumScaleFactor(0.6)
                            .frame(maxWidth: keyWidth, minHeight: keyHeight)
                            .background(Circle().fill(Color(.secondarySystemBackground)))
                    }
                    .buttonStyle(KernelPinKeyStyle(reduceMotion: reduceMotion))
                    .accessibilityLabel(key == "⌫"
                        ? String(localized: "kernel.pin.delete", defaultValue: "Effacer")
                        : key)
                    .accessibilityHint(key == "⌫" ? "" : String(localized: "kernel.pin.digit", defaultValue: "Chiffre"))
                }
            }
        }
    }

    private func tap(_ key: String) {
        HapticFeedback.light()
        let submitted = entry.tap(key, minimumLength: minimumLength)
        if key != "⌫" {
            UIAccessibility.post(notification: .announcement,
                                 argument: String(localized: "kernel.pin.entered", defaultValue: "Chiffre saisi"))
        }
        submitted.map(submitAfterTheLastDot)
    }

    /// Le sixième point se remplit et grossit sous les yeux, PUIS le code part : soumis dans la même frappe, il
    /// s'effaçait avant d'avoir été vu. Remettre le battement et soumettre dans le même tour : l'hôte qui
    /// travaille prend le relais sans qu'une image montre les points vides.
    private func submitAfterTheLastDot(_ code: String) {
        lastDotBeat?.cancel()
        lastDotBeat = Task { @MainActor in
            do {
                try await Task.sleep(for: KernelPinPadLook.lastDotBeat)
            } catch {
                return
            }
            lastDotBeat = nil
            onSubmit(code)
        }
    }

    /// Le pavé quitté pendant le battement : le code tenu s'oublie, rien ne part.
    private func cancelLastDotBeat() {
        guard let beat = lastDotBeat else { return }
        beat.cancel()
        lastDotBeat = nil
        entry.clear()
    }

    private func submit() {
        entry.submit(minimumLength: minimumLength).map(onSubmit)
    }
}

/// **Le pavé vivant** (#23088) : la couleur des points, le rebond des touches et le grossissement d'un point
/// rempli, puis l'onde des points pleins pendant que l'hôte vérifie (#23671). Sous « Réduire les animations »,
/// aucun ressort ni onde : le changement d'état reste, le mouvement part.
nonisolated enum KernelPinPadLook {
    static let pressedKeyScale: CGFloat = 0.86
    static let filledDotScale: CGFloat = 1.35
    /// Le temps de voir le dernier point se remplir avant que le code parte.
    static let lastDotBeat: Duration = .milliseconds(220)
    /// L'onde : un tour par période, chaque point en retard sur le précédent.
    static let wavePeriod: Double = 0.9
    static let waveLag: Double = 0.12
    static let waveAmplitude: CGFloat = 0.28

    /// L'accent de l'hôte (`composerPanelTint`), la marque Meeshy à défaut (les réglages).
    static func accent(host: Color?) -> Color { host ?? MeeshyColors.brandPrimary }

    static func keyScale(pressed: Bool, reduceMotion: Bool) -> CGFloat {
        pressed && !reduceMotion ? pressedKeyScale : 1
    }

    static func dotScale(filled: Bool) -> CGFloat { filled ? filledDotScale : 1 }

    /// Les points ondulent pendant la vérification, jamais sous « Réduire les animations ».
    /// Tout ce qui n'est pas l'avant-plan coupe le battement : verrouillage, accueil, centre de contrôle.
    static func cancelsLastDotBeat(_ phase: ScenePhase) -> Bool { phase != .active }

    static func waves(isWorking: Bool, reduceMotion: Bool) -> Bool { isWorking && !reduceMotion }

    /// Le facteur de l'onde d'un point plein à l'instant `time` (secondes) : entre 1 et 1 + amplitude, chaque
    /// point au sommet à son tour, de gauche à droite.
    static func waveScale(index: Int, at time: Double) -> CGFloat {
        let turn = (time / wavePeriod - Double(index) * waveLag).truncatingRemainder(dividingBy: 1)
        return 1 + waveAmplitude * CGFloat(max(0, sin(2 * .pi * turn)))
    }

    /// Le ressort `morph` de K26 ; son fondu court sous réduction.
    static func motion(reduceMotion: Bool) -> Animation? { MeeshyMotion.animation(.morph, reduce: reduceMotion) }
}

/// Une touche du pavé s'enfonce sous le doigt et rebondit en le quittant.
private struct KernelPinKeyStyle: ButtonStyle {
    let reduceMotion: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(KernelPinPadLook.keyScale(pressed: configuration.isPressed, reduceMotion: reduceMotion))
            .animation(KernelPinPadLook.motion(reduceMotion: reduceMotion), value: configuration.isPressed)
    }
}

/// La saisie du pavé, sans vue : un code soumis est REMIS À ZÉRO (#22695).
/// Sans cela, la confirmation d'un nouveau code repartait des six chiffres du
/// premier, et la frappe suivante soumettait un septième : « Les deux codes
/// diffèrent » à chaque essai, sur la création comme dans les réglages.
///
/// Le code soumis garde ses points (#23671) : `held` dit combien en remplir tant que le pavé les tient (le
/// battement du dernier point, puis le travail de l'hôte). Un refus les vide, une nouvelle frappe les oublie.
nonisolated struct KernelPinEntry: Equatable {
    static let pinLength = 6
    var code = ""
    var held = 0

    mutating func tap(_ key: String, minimumLength: Int) -> String? {
        held = 0
        if key == "⌫" {
            if !code.isEmpty { code.removeLast() }
            return nil
        }
        code.append(key)
        return code.count >= Self.pinLength ? submit(minimumLength: minimumLength) : nil
    }

    mutating func submit(minimumLength: Int) -> String? {
        guard code.count >= minimumLength else { return nil }
        defer { held = code.count; code = "" }
        return code
    }

    mutating func clear() {
        code = ""
        held = 0
    }

    /// Les points pleins : la saisie, et, tant que le pavé tient le code soumis, tous ses points.
    func filledCount(holding: Bool) -> Int { holding ? max(code.count, held) : code.count }
}

/// Saisie puis confirmation d'un nouveau code (N1, N2, N9) : la loi partagée par
/// la création du coffre et par les réglages (« Nouveau code », « Code de … »).
struct KernelNewCodeFlow: Equatable {
    enum Step: Equatable {
        case confirm
        case rejected(String)
        case save(String)
    }

    private(set) var first: String?

    mutating func receive(_ code: String) -> Step {
        if let rule = KernelCodeRule.rejection(for: code) { return .rejected(rule) }
        guard let first else {
            self.first = code
            return .confirm
        }
        self.first = nil
        guard first == code else {
            return .rejected(String(localized: "kernel.create.mismatch", defaultValue: "Les deux codes diffèrent. Recommence."))
        }
        return .save(code)
    }
}

/// La secousse d'un refus.
struct KernelShake: GeometryEffect {
    var amount: CGFloat
    var animatableData: CGFloat {
        get { amount }
        set { amount = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        ProjectionTransform(CGAffineTransform(translationX: 10 * sin(amount * .pi * 4), y: 0))
    }
}

/// Codes refusés à la création (N1) : trop courts, triviaux, répétitifs, ou
/// en forme de date — une date de naissance se devine, et l'appareil ne la
/// connaît pas : toute date plausible est refusée.
nonisolated enum KernelCodeRule {
    static func rejection(for code: String) -> String? {
        if code.count < 6 {
            return String(localized: "kernel.code.tooShort", defaultValue: "6 caractères au moins.")
        }
        let digits = Array(code)
        if Set(digits).count == 1 {
            return String(localized: "kernel.code.repeated", defaultValue: "Un code fait d'un seul caractère se devine trop vite.")
        }
        let ascending = "0123456789012345", descending = "9876543210987654"
        if ascending.contains(code) || descending.contains(code) {
            return String(localized: "kernel.code.sequence", defaultValue: "Une suite comme 123456 se devine trop vite.")
        }
        if isDateShaped(code) {
            return String(localized: "kernel.code.date", defaultValue: "Une date, comme une date de naissance, se devine trop vite.")
        }
        return nil
    }

    /// JJMMAA, MMJJAA, AAMMJJ, JJMMAAAA, MMJJAAAA ou AAAAMMJJ d'un jour qui existe.
    static func isDateShaped(_ code: String) -> Bool {
        guard code.allSatisfy({ $0.isASCII && $0.isNumber }), code.count == 6 || code.count == 8 else { return false }
        let n = Array(code).map { Int(String($0)) ?? 0 }
        func number(_ range: Range<Int>) -> Int { range.reduce(0) { $0 * 10 + n[$1] } }
        let thisYear = Calendar(identifier: .gregorian).component(.year, from: Date())
        let candidates: [(day: Int, month: Int, year: Int)] = code.count == 6
            ? [(number(0..<2), number(2..<4), 1900 + number(4..<6)),
               (number(2..<4), number(0..<2), 1900 + number(4..<6)),
               (number(4..<6), number(2..<4), 1900 + number(0..<2))]
            : [(number(0..<2), number(2..<4), number(4..<8)),
               (number(2..<4), number(0..<2), number(4..<8)),
               (number(6..<8), number(4..<6), number(0..<4))]
        return candidates.contains { candidate in
            let years = code.count == 6 ? [candidate.year, candidate.year + 100] : [candidate.year]
            return years.contains { year in
                guard (1900...thisYear).contains(year), (1...12).contains(candidate.month), candidate.day >= 1 else { return false }
                let components = DateComponents(year: year, month: candidate.month, day: candidate.day)
                return Calendar(identifier: .gregorian).date(from: components).map {
                    Calendar(identifier: .gregorian).component(.day, from: $0) == candidate.day
                } ?? false
            }
        }
    }
}

/// Le seul champ du pavé : le code alphanumérique.
enum KernelPinField: Hashable {
    case code
}
