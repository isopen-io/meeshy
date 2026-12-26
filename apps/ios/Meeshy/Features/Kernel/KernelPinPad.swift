import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit

/// Le pavé de code du Kernel (K57, N1, N3, N9) : sans cadenas (#22450), points de saisie, touches de verre
/// qui prennent la place que leur surface leur donne (#25157 : grandes en plein écran, 44 pt au moins dans le
/// panneau d'ajout), bascule vers un code alphanumérique, secousse et haptique d'échec ; l'hôte joue celle du code ACCEPTÉ.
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
    /// La forme du code, quand le serveur la dit (#22929) : le pavé s'ouvre dedans, et la bascule reste offerte, car elle peut
    /// être périmée. Elle peut arriver après lui.
    var kind: KernelCodeKind?
    var isWorking: Bool = false
    /// Incrémenté par l'hôte à chaque refus : déclenche secousse et haptique.
    var rejection: Int = 0
    /// Ce que le titre, les points et la bascule prennent hors des touches, quand l'hôte l'a mesuré.
    var chromeHeight: CGFloat = KernelPinPadLook.chromeHeight
    /// La hauteur que l'hôte lui laisse, quand il la partage lui-même : mesurée ici, elle arrive parfois après la dernière image,
    /// et les touches restent à la taille d'avant.
    var givenHeight: CGFloat?
    /// La forme montrée, à l'ouverture puis à chaque bascule : l'hôte place le coffre d'après elle.
    var onKind: ((KernelCodeKind) -> Void)?
    /// Le code, et la forme sous laquelle il a été tapé.
    let onSubmit: (String, KernelCodeKind) -> Void

    @State private var entry = KernelPinEntry()
    @State private var chosen: KernelCodeKind?
    @State private var shake: CGFloat = 0
    /// Le battement du dernier point (#23671) : rempli et grossi avant que le code parte. Sa tâche s'annule si le
    /// pavé disparaît ou si l'app quitte l'avant-plan : un code ne part jamais d'un pavé qu'on a quitté.
    @State private var lastDotBeat: Task<Void, Never>?
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.composerPanelPageIsCurrent) private var isCurrentPage
    @Environment(\.kernelCodeHaptic) private var haptic
    /// Le code alphanumérique tient le clavier : le panneau d'ajout le sait et rapetisse (P5, comme la recherche de lieu).
    @FocusState private var focus: KernelPinField?
    /// La place que la surface donne au pavé (#25157) : la touche s'en déduit (`KernelPinPadLook.keySide`).
    @State private var viewport: CGSize?
    /// L'accent de l'hôte : la conversation dans le fil, le post ou la scène dans le compositeur.
    @Environment(\.composerPanelTint) private var hostTint
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    /// Le code soumis tient ses points : pendant le battement, puis tant que l'hôte travaille.
    private var holdsSubmittedCode: Bool { lastDotBeat != nil || isWorking }

    private var shownKind: KernelCodeKind { KernelPinKindLaw.shown(served: kind, chosen: chosen) }
    private var alphanumeric: Bool { shownKind == .alphanumeric }
    /// Le champ servi prend le clavier ; pas depuis une page que le panneau monte d'avance.
    private var opensKeyboard: Bool { kind == .alphanumeric && alphanumeric && isCurrentPage }

    var body: some View {
        // Le panneau compact a la hauteur du clavier : le pavé défile plutôt que de pousser l'en-tête hors de l'écran.
        ScrollView {
            pinContent.frame(maxWidth: .infinity)
        }
        .onGeometryChange(for: CGSize.self) { $0.size } action: { viewport = $0 }
        .modifier(ComposerPanelFieldFocusReport(focused: focus == .code))
        .onDisappear(perform: cancelLastDotBeat)
        .adaptiveOnChange(of: shownKind, initial: true) { _, kind in onKind?(kind) }
        .adaptiveOnChange(of: opensKeyboard, initial: true) { _, opens in if opens { focus = .code } }
        .adaptiveOnChange(of: scenePhase) { _, phase in
            if KernelPinPadLook.cancelsLastDotBeat(phase) { cancelLastDotBeat() }
        }
    }

    private var pinContent: some View {
        VStack(spacing: 14) {
            header
            if alphanumeric { alphanumericField } else { dots }
            warningLine
            if alphanumeric { submitButton } else { pad }
            if allowsAlphanumeric { typeSwitch }
        }
        .padding(.horizontal, KernelPinPadLook.horizontalInset)
        .padding(.vertical, MeeshySpacing.lg)
        .modifier(KernelShake(amount: shake))
        .adaptiveOnChange(of: rejection) { _, _ in
            entry.clear()
            haptic(.error)
            guard !reduceMotion else { return }
            meeshyWithMotion(.morph, reduceMotion: false) { shake += 1 }
        }
        .disabled(holdsSubmittedCode)
    }

    /// Sa ligne est réservée avant le refus : les touches ne descendent pas sous le doigt au moment de retaper.
    private var warningLine: some View {
        ZStack {
            Text(verbatim: " ").hidden().accessibilityHidden(true)
            if let warning {
                Text(warning)
                    .foregroundStyle(MeeshyColors.error)
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isStaticText)
                    .meeshyPopTransition()
            }
        }
        .font(.footnote.weight(.semibold))
    }

    private var typeSwitch: some View {
        Button(alphanumeric
                   ? KernelCodeKind.digits.title
                   : recommendsAlphanumeric
                       ? String(localized: "kernel.pin.useAlphanumeric.recommended", defaultValue: "Utiliser un code alphanumérique (recommandé)")
                       : KernelCodeKind.alphanumeric.title) {
                let next: KernelCodeKind = alphanumeric ? .digits : .alphanumeric
                entry.clear()
                chosen = next
                focus = next == .alphanumeric ? .code : nil
            }
            .font(.footnote)
    }

    private var header: some View {
        VStack(spacing: 6) {
            Text(title).font(.title3.weight(.semibold)).multilineTextAlignment(.center)
            if let subtitle {
                Text(subtitle).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
                    // Une ligne réservée tient sa place sans se lire.
                    .accessibilityHidden(subtitle.allSatisfy(\.isWhitespace))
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
        .accessibilityLabel(Self.countLabel(filledCount))
        .accessibilityValue(isWorking ? String(localized: "kernel.pin.working", defaultValue: "Vérification du code") : "")
    }

    static func countLabel(_ count: Int, bundle: Bundle = .main, locale: Locale = .current) -> String {
        String(localized: "kernel.pin.count", defaultValue: "\(count) chiffres saisis", bundle: bundle, locale: locale)
    }

    private var alphanumericField: some View {
        MeeshyPasswordField(String(localized: "kernel.pin.placeholder", defaultValue: "Code"), text: $entry.code, role: .secret,
                            focus: $focus, equals: .code)
            .submitLabel(.go)
            .onSubmit(submit)
            .modifier(KernelCodeFieldSurface())
    }

    private var submitButton: some View {
        MeeshyButton(String(localized: "kernel.pin.submit", defaultValue: "Valider"),
                     width: .fill, isPending: isWorking,
                     disabledReason: entry.isTooShort(minimumLength: minimumLength, holding: holdsSubmittedCode) ? String(localized: "kernel.pin.tooShort", defaultValue: "Code trop court") : nil,
                     action: submit)
    }

    private var pad: some View {
        let keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"]
        let side = viewport.map { KernelPinPadLook.keySide(in: CGSize(width: $0.width, height: givenHeight ?? $0.height), chrome: chromeHeight) } ?? KernelPinPadLook.restingKey
        // Le chiffre suit sa touche ET la taille du texte : il se réduit plutôt que de se rogner.
        let digit = MeeshyFont.relative(KernelPinPadLook.digitSize(side: side), weight: .medium, design: .rounded)
        let columns = Array(repeating: GridItem(.fixed(side), spacing: KernelPinPadLook.columnSpacing(side: side)), count: 3)
        return LazyVGrid(columns: columns, spacing: KernelPinPadLook.rowSpacing(side: side)) {
            ForEach(keys, id: \.self) { key in
                if key.isEmpty {
                    Color.clear.frame(width: side, height: side)
                } else {
                    KernelPinKey(accent: KernelPinPadLook.accent(host: hostTint), reduceMotion: reduceMotion, isGlass: key != "⌫") {
                        tap(key)
                    } label: {
                        Text(key).font(digit)
                            .lineLimit(1).minimumScaleFactor(0.6)
                            .frame(width: side, height: side)
                            .contentShape(Circle())
                    }
                    .accessibilityLabel(key == "⌫"
                        ? String(localized: "kernel.pin.delete", defaultValue: "Effacer")
                        : key)
                    .accessibilityHint(key == "⌫" ? "" : String(localized: "kernel.pin.digit", defaultValue: "Chiffre"))
                }
            }
        }
        // Un pavé téléphonique se lit 1 2 3 dans toutes les langues, l'arabe compris.
        .environment(\.layoutDirection, .leftToRight)
        .animation(KernelPinPadLook.motion(reduceMotion: reduceMotion), value: side)
    }

    private func tap(_ key: String) {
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
            onSubmit(code, .digits)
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
        let kind = shownKind
        guard let code = entry.submit(minimumLength: minimumLength) else { return }
        onSubmit(code, kind)
    }
}

private struct KernelCodeHapticKey: EnvironmentKey {
    static let defaultValue: @MainActor @Sendable (HapticSignature.Intent) -> Void = { HapticFeedback.play($0) }
}

extension EnvironmentValues {
    /// La vibration du code (#25157) : `soft` une fois ACCEPTÉ, `error` au refus, rien tant que la réponse n'est pas là.
    var kernelCodeHaptic: @MainActor @Sendable (HapticSignature.Intent) -> Void {
        get { self[KernelCodeHapticKey.self] }
        set { self[KernelCodeHapticKey.self] = newValue }
    }
}

extension KernelCodeKind {
    /// Le nom d'une forme : la bascule du pavé et les réglages disent le même mot.
    nonisolated var title: String {
        switch self {
        case .digits: String(localized: "kernel.pin.useDigits", defaultValue: "Code à chiffres")
        case .alphanumeric: String(localized: "kernel.pin.useAlphanumeric", defaultValue: "Code alphanumérique")
        }
    }
}

/// **Quelle forme le pavé montre** (#22929) : celle qu'on a choisie à la bascule, sinon celle que le serveur dit, sinon les
/// chiffres. La forme servie ne choisit que le DÉPART : une passerelle plus ancienne a pu changer le code sans la mettre à
/// jour, et un code juste doit toujours pouvoir se saisir. Servie en cours de saisie, elle ne reprend donc rien à la main.
nonisolated enum KernelPinKindLaw {
    static func shown(served: KernelCodeKind?, chosen: KernelCodeKind?) -> KernelCodeKind { chosen ?? served ?? .digits }
}

/// **La forme du dernier code du coffre qui a ouvert ici** (#22847), par compte : un Kernel créé avant que le serveur ne dise
/// la forme s'ouvre quand même au bon clavier dès la deuxième fois. La forme seulement, jamais le code ; ce que le serveur
/// dit l'emporte.
nonisolated enum KernelCodeKindMemory {
    static func remembered(for account: String?, in defaults: UserDefaults = .standard) -> KernelCodeKind? {
        account.flatMap { defaults.string(forKey: key($0)) }.flatMap(KernelCodeKind.init(rawValue:))
    }

    static func opened(with kind: KernelCodeKind, for account: String?, in defaults: UserDefaults = .standard) {
        guard let account else { return }
        defaults.set(kind.rawValue, forKey: key(account))
    }

    private static func key(_ account: String) -> String { "kernel.codeKind.\(account)" }
}

/// **Le pavé vivant** (#23088) : la couleur des points, le rebond des touches et le grossissement d'un point
/// rempli, puis l'onde des points pleins pendant que l'hôte vérifie (#23671). Sous « Réduire les animations »,
/// aucun ressort ni onde : le changement d'état reste, le mouvement part.
nonisolated enum KernelPinPadLook {
    static let pressedKeyScale: CGFloat = 0.86
    static let filledDotScale: CGFloat = 1.35
    /// Une frappe franche garde la touche enfoncée et allumée ce temps de plus : dans un pavé qui défile, l'appui
    /// d'un toucher bref ne dure qu'une image ou deux, et le rebond ne se voyait pas.
    static let tapHold: Duration = .milliseconds(110)
    /// La lueur d'accent d'une touche enfoncée, sous le chiffre : il reste lisible.
    static let litOpacity: Double = 0.38
    /// L'anneau qui s'échappe de la touche frappée : jusqu'où il grandit.
    static let haloScale: CGFloat = 1.42
    static let haloOpacity: Double = 0.75
    /// Ce que l'anneau vit après le relâché : le temps de s'effacer.
    static let haloLife: Duration = .milliseconds(500)
    /// Le temps de voir le dernier point se remplir avant que le code parte.
    static let lastDotBeat: Duration = .milliseconds(220)
    /// L'onde : un tour par période, chaque point en retard sur le précédent.
    static let wavePeriod: Double = 0.9
    static let waveLag: Double = 0.12
    static let waveAmplitude: CGFloat = 0.28

    /// La touche la plus petite : la cible tactile (panneau d'ajout compact).
    static let smallestKey: CGFloat = 44
    /// La plus grande : celle du verrouillage du système, en plein écran.
    static let largestKey: CGFloat = 88
    /// Avant la première mesure de la surface.
    static let restingKey: CGFloat = 64
    /// La marge latérale du pavé (`MeeshySpacing.xxl`).
    static let horizontalInset: CGFloat = 24
    /// La hauteur que prennent le titre, les points, l'avertissement possible et la bascule de type.
    static let chromeHeight: CGFloat = 236
    /// Un code alphanumérique : le champ à la place des points, « Valider » à la place des touches.
    static let fieldRows: CGFloat = MeeshyControlSize.buttonHeight * 2 - 14

    static func columnSpacing(side: CGFloat) -> CGFloat { side * 0.3 }
    static func rowSpacing(side: CGFloat) -> CGFloat { side * 0.2 }

    /// **La touche prend la place que sa surface lui donne** (#25157) : quatre rangées dans la hauteur laissée
    /// par le reste du pavé, trois colonnes dans la largeur, bornées entre la cible tactile et le plafond.
    /// En plein écran les touches grandissent ; dans la petite zone d'attachement elles rapetissent, et le pavé
    /// défile plutôt que de passer sous 44 pt.
    static func keySide(in available: CGSize, chrome: CGFloat = chromeHeight) -> CGFloat {
        let byWidth = (available.width - horizontalInset * 2) / 3.6
        let byHeight = (available.height - chrome) / 4.6
        return min(largestKey, max(smallestKey, min(byWidth, byHeight)))
    }

    /// Le chiffre grandit avec sa touche.
    static func digitSize(side: CGFloat) -> CGFloat { max(22, side * 0.4) }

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

    /// La touche s'enfonce vite et REBONDIT au relâché (#25176) : le ressort des cartes, qui dépasse avant de se
    /// poser, même après un toucher bref. Sous « Réduire les animations », elle ne bouge pas.
    static func keyMotion(pressed: Bool, reduceMotion: Bool) -> Animation? {
        reduceMotion ? nil : ElasticPressLaw.settle(pressed: pressed)
    }

    /// La touche s'allume à la frappe. C'est un changement d'état, pas un mouvement : « Réduire les animations » le garde.
    static func keyGlow(pressed: Bool) -> Double { pressed ? litOpacity : 0 }

    /// Un anneau par frappe, jamais sous « Réduire les animations ».
    static func showsHalo(taps: Int, reduceMotion: Bool) -> Bool { taps > 0 && !reduceMotion }
}

/// Une touche du pavé, vivante à CHAQUE frappe (#23088) : elle s'enfonce et s'allume à l'accent de l'hôte, un anneau
/// s'en échappe, puis elle rebondit. La frappe compte autant que l'appui : un toucher bref se voit en entier.
private struct KernelPinKey<Label: View>: View {
    let accent: Color
    let reduceMotion: Bool
    let isGlass: Bool
    let action: () -> Void
    @ViewBuilder let label: () -> Label

    @State private var taps = 0
    @State private var isHeld = false
    /// L'anneau quitte la vue une fois effacé : resté là, invisible, il élargissait la touche pour VoiceOver.
    @State private var isRinging = false
    @State private var hold: Task<Void, Never>?

    var body: some View {
        Button {
            strike()
            action()
        } label: {
            label()
        }
        .buttonStyle(KernelPinKeyStyle(accent: accent, reduceMotion: reduceMotion, isGlass: isGlass, isHeld: isHeld,
                                       isRinging: isRinging, taps: taps))
        .onDisappear { hold?.cancel() }
    }

    private func strike() {
        hold?.cancel()
        taps += 1
        isHeld = true
        isRinging = true
        hold = Task { @MainActor in
            do {
                try await Task.sleep(for: KernelPinPadLook.tapHold)
                isHeld = false
                try await Task.sleep(for: KernelPinPadLook.haloLife)
                isRinging = false
            } catch {
                return
            }
        }
    }
}

/// Le verre liquide du kit (#25157), la lueur et l'anneau d'une touche. La touche d'effacement n'a pas de verre, comme
/// sur le verrouillage du système ; elle s'allume et rebondit comme les autres.
private struct KernelPinKeyStyle: ButtonStyle {
    let accent: Color
    let reduceMotion: Bool
    let isGlass: Bool
    let isHeld: Bool
    let isRinging: Bool
    let taps: Int

    func makeBody(configuration: Configuration) -> some View {
        let pressed = configuration.isPressed || isHeld
        configuration.label
            .background {
                Circle().fill(accent).opacity(KernelPinPadLook.keyGlow(pressed: pressed))
            }
            .background {
                if isGlass {
                    Color.clear.meeshyGlass(in: Circle(), tone: .theme, isInteractive: true, isPressed: pressed)
                }
            }
            .scaleEffect(KernelPinPadLook.keyScale(pressed: pressed, reduceMotion: reduceMotion))
            .background {
                if isRinging, KernelPinPadLook.showsHalo(taps: taps, reduceMotion: reduceMotion) {
                    KernelKeyHalo(accent: accent).id(taps)
                }
            }
            .animation(KernelPinPadLook.keyMotion(pressed: pressed, reduceMotion: reduceMotion), value: pressed)
    }
}

/// L'anneau d'une frappe : il naît au bord de la touche, grandit et s'efface. Une frappe neuve, un anneau neuf.
private struct KernelKeyHalo: View {
    let accent: Color
    @State private var spread = false

    var body: some View {
        Circle()
            .strokeBorder(accent, lineWidth: 2.5)
            .scaleEffect(spread ? KernelPinPadLook.haloScale : 0.9)
            .opacity(spread ? 0 : KernelPinPadLook.haloOpacity)
            .meeshyAnimation(MeeshyMotion.animation(.rise, reduce: false), reduced: nil, value: spread)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .onAppear { spread = true }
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

    /// Trop court pour partir ; un code déjà parti ne l'est plus, même si la saisie est vide.
    func isTooShort(minimumLength: Int, holding: Bool) -> Bool { !(holding && held > 0) && code.count < minimumLength }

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

/// Le fond d'UN champ de code du Kernel (saisie du PIN, création du code) : un seul rayon, une seule matière.
struct KernelCodeFieldSurface: ViewModifier {
    func body(content: Content) -> some View {
        MeeshyGroupCard {
            content
                .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .medium))
                .padding(.horizontal, MeeshySpacing.lg)
                .frame(minHeight: MeeshyControlSize.buttonHeight)
        }
    }
}
