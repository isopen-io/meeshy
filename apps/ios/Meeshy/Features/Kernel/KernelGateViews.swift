import MeeshySDK
import MeeshyUI
import SwiftUI

/// N3 + N5 — ouverture, avec les essais restants, et le dernier avertissement.
struct KernelUnlockView: View {
    @ObservedObject var model: KernelVaultModel
    let info: KernelLockInfo
    var category: KernelCategory?
    /// Un genre gardé à part (#26896) ; jamais avec `category`.
    var kept: KernelSeparateFolder?
    /// Le code du Kernel, redemandé pour un dossier au code oublié (#26902) ; jamais avec les deux précédents.
    var recovery: KernelFolderRecovery?
    /// « Annuler » du dernier avertissement : rendu à l'hôte.
    let onCancel: () -> Void
    var onOpened: () -> Void = {}
    /// Le code oublié de ce dossier vient d'être changé ou enlevé.
    var onReset: () -> Void = {}
    @State private var rejection = 0
    @State private var warning: String?
    /// N3 : l'état que le serveur a rendu avec le dernier échec — la source
    /// des essais restants, même si la relecture de l'hôte échoue ensuite.
    @State private var lastFailure: KernelLockInfo?
    @State private var confirmedLastChance = false
    /// Le code est parti : le pavé tient ses points dès la soumission, avant que l'essai ne démarre (#23671).
    @State private var submitting = false
    @Environment(\.composerPanelNeeds) private var panelNeeds
    @Environment(\.kernelUnlockIsForKeeping) private var forKeeping
    @Environment(\.kernelUnlockChromeMeasured) private var chromeMeasured
    @Environment(\.kernelUnlockIsAbandoned) private var isAbandoned
    @Environment(\.kernelCodeHaptic) private var haptic
    @Environment(\.dynamicTypeSize) private var typeSize
    /// Ce que le pavé prend hors de ses touches, mesuré au-dessus de la liste de « Ajouter au Kernel » (#26100).
    @State private var chrome: CGFloat?
    /// La forme que le pavé montre, bascule comprise : le coffre se place d'après elle.
    @State private var shownKind: KernelCodeKind?

    var body: some View {
        let line = currentLine
        let title = folder.map { Self.title(folder: $0.title) } ?? Self.title(category: nil)
        let subtitle = Self.remaining(line) ?? Self.createdNotice(createdWhileLeaving: model.createdWhileLeaving, unconfirmed: model.creationUnconfirmed)
            ?? recovery.map { String(localized: "kernel.forgot.detail", defaultValue: "Il permet de changer le code du dossier \($0.folder.title), ou de l’enlever.") }
            ?? model.closedBy?.notice
            ?? Self.reservedLine
        Group {
            // L'état se relit pendant le calcul du code : montré avant la fin de l'essai, l'avertissement accepté revenait une
            // seconde fois quand l'essai retenu répondait.
            if line.nextFailureDestroys && !confirmedLastChance && !submitting {
                KernelFinalWarningView(onContinue: { confirmedLastChance = true }, onCancel: onCancel)
            } else {
                // La place du coffre et du pavé ensemble se lit dans la MÊME passe : le coffre prend ce que le pavé laisse
                // (#26080). Retenue d'une passe à l'autre, elle donnait au pavé une hauteur passagère, qu'iOS 26.1 gardait :
                // des touches trop petites et un vide sous elles (#26100).
                VStack(spacing: 0) {
                    GeometryReader { place in
                        door(in: place.size, title: title, subtitle: subtitle)
                    }
                    // Au-dessus de la liste de « Ajouter au Kernel », la place est mesurée pour le pavé seul.
                    if let folder, !forKeeping { KernelForgottenCodeButton(model: model, folder: folder, onReset: onReset) }
                }
                // K1 — le pavé entier tient dans le panneau : il monte à sa grande hauteur.
                .onAppear {
                    panelNeeds?(.large)
                    model.codePadAppeared()
                }
            }
        }
        // Une relecture a abouti : l'hôte fait foi, même revenu à zéro.
        .adaptiveOnChange(of: model.statusReads) { _, _ in lastFailure = nil }
        // L'accord vaut pour CE dernier essai : le compte revenu à zéro, le suivant se redemande.
        .adaptiveOnChange(of: line.nextFailureDestroys) { _, destroys in
            if !destroys { confirmedLastChance = false }
        }
        .task(id: model.status?.alertPosition) { await model.alertPosition.prepare(for: model.status) }
    }

    private func door(in available: CGSize, title: String, subtitle: String) -> some View {
        VStack(spacing: KernelVaultDoorLayout.spacing) {
            vault(in: available)
            KernelPinPad(
                title: title,
                subtitle: subtitle,
                warning: warning,
                minimumLength: 6,
                kind: servedKind,
                isWorking: submitting || model.isWorking,
                rejection: rejection,
                chromeHeight: chrome ?? KernelPinPadLook.chromeHeight,
                onKind: { shownKind = $0 },
                onSubmit: { submit($0, as: $1) })
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(alignment: .top) {
            // Mesuré une fois la place connue, et de nouveau à chaque largeur : la feuille s'ouvre étroite, la phrase
            // y prend deux lignes, et cette mesure-là restait.
            if forKeeping, available.height > 0 {
                KernelPinPadChrome(title: title, subtitle: subtitle, warning: warning)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                        chrome = height
                        chromeMeasured?(height)
                    }
                    .id(available.width)
            }
        }
        .dynamicTypeSize(...(forKeeping ? Self.largestTextAboveTheList(width: available.width) : .accessibility5))
    }

    @ViewBuilder private func vault(in available: CGSize) -> some View {
        if let side = KernelVaultDoorLayout.side(in: available, isAccessibilitySize: typeSize.isAccessibilitySize, measured: forKeeping ? chrome ?? KernelPinPadLook.chromeHeight : nil,
                                                 kind: shownKind ?? servedKind ?? .digits) {
            KernelVaultDoorView(door: model.door(of: folder).shown(whileWorking: submitting || model.isWorking), side: side, rejection: rejection)
                .padding(.top, KernelVaultDoorLayout.margin(side: side))
        }
    }

    /// Ouvrir le coffre pour le PARCOURIR précharge ses Récents sous les points qui ondulent (#23671) : l'accueil
    /// s'ouvre rempli. Garder (G6) ou ouvrir un dossier n'en montre aucun : rien à précharger.
    static func warmsRecents(category: KernelCategory?, forKeeping: Bool) -> Bool {
        category == nil && !forKeeping
    }

    private var servedKind: KernelCodeKind? {
        kept == nil ? Self.codeKind(of: model.status, category: category, remembered: KernelCodeKindMemory.remembered(for: model.account())) : nil
    }

    /// Le code d'un dossier ne se compte pas : son pavé ne parle ni d'essais restants, ni de destruction (#26902).
    private var currentLine: KernelLockInfo {
        guard model.status?.countsCode(of: folder?.target) != false else { return .uncounted }
        return Self.lockLine(host: info, lastFailure: lastFailure)
    }

    private var folder: KernelFolderDoor? { KernelFolderDoor(category: category, kept: kept) }

    /// La forme servie est celle du code du coffre : un dossier à code propre garde la bascule (#22929).
    /// Un Kernel plus ancien n'en sert aucune : celle du dernier code qui a ouvert ici (#22847).
    static func codeKind(of status: KernelStatus?, category: KernelCategory?, remembered: KernelCodeKind? = nil) -> KernelCodeKind? {
        category == nil ? status?.vaultCodeKind ?? remembered : nil
    }

    /// La page du code ne dit qu'UNE phrase (#26179), à l'ouverture comme à l'ajout ; un dossier à code propre y met
    /// son nom.
    static func title(category: KernelCategory?) -> String {
        if let category {
            return title(folder: KernelCategoryLabel.title(category))
        }
        return String(localized: "kernel.unlock.prompt", defaultValue: "Saisis ton code Kernel")
    }

    static func title(folder: String) -> String {
        String(localized: "kernel.unlock.category", defaultValue: "Saisis le code du dossier \(folder)")
    }

    /// Sous la phrase, la place d'un avertissement, tenue même vide : au premier refus les touches ne descendent pas
    /// sous le doigt.
    static let reservedLine = "\u{00A0}"

    /// Une création non confirmée ne se dit jamais « la tienne » : le Kernel
    /// trouvé peut avoir été créé sur un autre appareil au même moment, et
    /// chaque code faux compte sur l'échelle des échecs.
    static func createdNotice(createdWhileLeaving: Bool, unconfirmed: Bool) -> String? {
        if unconfirmed {
            return String(localized: "kernel.created.unconfirmed", defaultValue: "Création non confirmée. Si ce Kernel vient d'un autre appareil, saisis le code choisi là-bas.")
        }
        guard createdWhileLeaving else { return nil }
        return String(localized: "kernel.created.locked", defaultValue: "Ton Kernel est créé. Ouvre-le avec ton code.")
    }

    static func remaining(_ info: KernelLockInfo, bundle: Bundle = .main, locale: Locale = .current) -> String? {
        guard info.failures > 0 else { return nil }
        let n = info.attemptsBeforeNextConsequence
        if info.nextConsequenceIsDestroy {
            return String(localized: "kernel.unlock.beforeDestroy", defaultValue: "Encore \(n) essais avant la destruction du Kernel.",
                          bundle: bundle, locale: locale)
        }
        let pause = MediaFormat.duration(info.nextPause, style: .approximate)
        return String(localized: "kernel.unlock.beforePause", defaultValue: "Encore \(n) essais avant une pause de \(pause).", bundle: bundle, locale: locale)
    }

    /// N3 et N5 lisent la MÊME ligne : la réponse que l'échec vient de rendre,
    /// tant que l'hôte n'a pas relu d'état (la vue l'efface dès qu'il en relit
    /// un). Une relecture qui échoue ne l'efface pas.
    static func lockLine(host: KernelLockInfo, lastFailure: KernelLockInfo?) -> KernelLockInfo {
        lastFailure ?? host
    }

    /// L'alerte sous le pavé après un essai. N3 : le sous-titre porte déjà les
    /// essais restants ; l'alerte dit seulement que le code est faux. `nil` ⇒
    /// l'alerte en place ne change pas (pause, destruction : l'hôte change d'écran).
    static func warning(for outcome: KernelVaultModel.UnlockOutcome) -> String? {
        switch outcome {
        case .wrong: String(localized: "kernel.unlock.wrong", defaultValue: "Code incorrect.")
        case .error(let message): message
        case .opened, .paused, .destroyed, .lastTry: nil
        }
    }

    /// L'état d'échec que l'essai a rendu, s'il en a rendu un.
    static func failure(after outcome: KernelVaultModel.UnlockOutcome) -> KernelLockInfo? {
        guard case .wrong(let next) = outcome else { return nil }
        return next
    }

    /// Au-dessus de la liste, le texte s'arrête là : plus grand, « Code alphanumérique » passe sur deux lignes et se coupe.
    static func largestTextAboveTheList(width: CGFloat) -> DynamicTypeSize {
        // Sur un petit iPhone la phrase prendrait deux lignes, et la liste n'aurait plus sa seconde rangée.
        width > 0 && width < 340 ? .xxxLarge : .accessibility2
    }

    private func submit(_ code: String, as kind: KernelCodeKind) {
        // Fermée pendant le battement du dernier point : le code ne part pas, aucun essai ne se compte.
        guard isAbandoned?() != true else { return }
        submitting = true
        // Accepté à l'instant, pour le compte d'essais que l'écran montre.
        let accepted = confirmedLastChance && currentLine.nextFailureDestroys
        Task {
            defer { submitting = false }
            let outcome = await model.unlock(code: code, category: category, kept: kept,
                                             warmsRecents: kept == nil && recovery == nil && Self.warmsRecents(category: category, forKeeping: forKeeping), forKeeping: forKeeping,
                                             lastTryAccepted: accepted, recovery: recovery, accepted: { haptic(.soft) })
            if outcome == .opened {
                if folder == nil { KernelCodeKindMemory.opened(with: kind, for: model.account()) }
                return onOpened()
            }
            if outcome == .lastTry {
                (confirmedLastChance, warning) = (false, nil)
                return
            }
            if let line = Self.warning(for: outcome) { warning = line }
            if let next = Self.failure(after: outcome) { lastFailure = next }
            rejection += 1
        }
    }
}

/// N5 — écran plein avant l'essai qui détruirait le Kernel.
struct KernelFinalWarningView: View {
    let onContinue: () -> Void
    let onCancel: () -> Void

    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: "exclamationmark.octagon.fill").font(.largeTitle).imageScale(.large).foregroundStyle(.white)
                .accessibilityHidden(true)
            Text(String(localized: "kernel.final.title", defaultValue: "Un échec de plus détruit définitivement ton Kernel"))
                .font(.title3.weight(.bold)).multilineTextAlignment(.center).foregroundStyle(.white)
            Text(String(localized: "kernel.final.body", defaultValue: "Tout son contenu sera effacé, sans récupération possible."))
                .multilineTextAlignment(.center).foregroundStyle(.white.opacity(0.9))
            MeeshyButton(String(localized: "kernel.final.continue", defaultValue: "Saisir mon code"), kind: .glass, width: .fill, action: onContinue)
            MeeshyButton(String(localized: "kernel.final.cancel", defaultValue: "Annuler"), kind: .text, width: .fill, action: onCancel)
        }
        .padding(MeeshySpacing.xxxl)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(MeeshyColors.errorDark.ignoresSafeArea())
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(Self.identifier)
    }

    static let identifier = "kernel.final.warning"
}

/// N4 — pause imposée : compte à rebours lu à la demande.
struct KernelLockoutView: View {
    let until: Date
    let failures: Int
    /// La pause vient d'ouvertures interrompues (#26535) : aucun essai raté à compter, aucun intrus à craindre.
    var isInterrupted = false
    /// La pause finie, l'hôte relit l'état : le pavé revient.
    let onElapsed: () -> Void
    let onDestroyRequest: () -> Void

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(spacing: 16) {
            if typeSize.isAccessibilitySize {
                Image(systemName: "hourglass").font(.largeTitle).imageScale(.large).accessibilityHidden(true)
            } else {
                KernelVaultArt(side: 96, symbol: "hourglass").accessibilityHidden(true)
            }
            Text(String(localized: "kernel.pause.title", defaultValue: "Ton Kernel est en pause")).font(.title3.weight(.semibold))
                .multilineTextAlignment(.center)
            Text(isInterrupted
                 ? String(localized: "kernel.pause.interrupted", defaultValue: "Plusieurs ouvertures ont été interrompues. Tes essais restants ne changent pas.")
                 : String(localized: "kernel.pause.body", defaultValue: "\(failures) essais ratés de suite. Un courriel t'a été envoyé avec l'heure, le lieu et l'appareil."))
                .multilineTextAlignment(.center).foregroundStyle(.secondary)
            Text(until, style: .relative).font(.largeTitle.monospacedDigit().weight(.semibold))
                .accessibilityLabel(String(localized: "kernel.pause.until", defaultValue: "Prochain essai possible") + " " + until.formatted(date: .abbreviated, time: .shortened))
            if !isInterrupted, KernelAttemptPolicy.offersDestroy(failures: failures) {
                MeeshyButton(String(localized: "kernel.pause.notMe", defaultValue: "Ce n'était pas moi : tout supprimer"), kind: .danger, width: .fill, action: onDestroyRequest)
            }
        }
        .padding(MeeshySpacing.xxl)
        .task(id: until) { await Self.waitOut(until, onElapsed: onElapsed) }
    }

    /// La pause attendue jusqu'à son terme, puis l'hôte relit l'état. Une vue
    /// partie avant (tâche annulée) ne relit rien.
    static func waitOut(_ until: Date, now: Date = Date(),
                        sleep: (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
                        onElapsed: () -> Void) async {
        do {
            try await sleep(.seconds(max(0, until.timeIntervalSince(now))))
        } catch {
            return
        }
        onElapsed()
    }
}

/// N6 — Kernel détruit.
struct KernelDestroyedView: View {
    let at: Date?
    let cause: KernelErasureCause
    let onRecreate: () -> Void

    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "trash.slash.fill").font(.largeTitle).imageScale(.large).foregroundStyle(MeeshyColors.error)
                .accessibilityHidden(true)
            Text(String(localized: "kernel.destroyed.title", defaultValue: "Ton Kernel a été détruit")).font(.title3.weight(.semibold))
            if let at {
                Text(Self.sentence(at: at, cause: cause))
                    .multilineTextAlignment(.center).foregroundStyle(.secondary)
            }
            MeeshyButton(String(localized: "kernel.destroyed.recreate", defaultValue: "Recréer un Kernel"), width: .fill, action: onRecreate)
        }
        .padding(MeeshySpacing.xxl)
    }

    static func sentence(at: Date, cause: KernelErasureCause) -> String {
        let when = at.formatted(date: .long, time: .shortened)
        return switch cause {
        case .failures:
            String(localized: "kernel.destroyed.failures", defaultValue: "Le \(when), après \(KernelAttemptPolicy.destroyAt) échecs consécutifs.")
        case .request: String(localized: "kernel.destroyed.request", defaultValue: "Le \(when), à ta demande.")
        case .unknown: String(localized: "kernel.destroyed.unknown", defaultValue: "Le \(when).")
        }
    }
}

/// Les lignes du pavé sans ses touches, jamais montrées : leur hauteur dit où la liste peut commencer. La ligne d'un
/// refus est toujours comptée, pour qu'un code faux ne déplace pas la liste.
private struct KernelPinPadChrome: View {
    let title: String
    let subtitle: String
    let warning: String?

    var body: some View {
        VStack(spacing: 14) {
            VStack(spacing: 6) {
                Text(title).font(.title3.weight(.semibold))
                Text(subtitle).font(.subheadline)
            }
            Color.clear.frame(height: 14)
            Text(warning ?? " ").font(.footnote.weight(.semibold))
            Text(String(localized: "kernel.pin.useAlphanumeric", defaultValue: "Code alphanumérique")).font(.footnote)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, KernelPinPadLook.horizontalInset)
        .padding(.vertical, MeeshySpacing.lg)
        .padding(.bottom, 14)
        .fixedSize(horizontal: false, vertical: true)
        .hidden()
        .accessibilityHidden(true)
    }
}

private struct KernelUnlockChromeMeasuredKey: EnvironmentKey {
    static let defaultValue: (@MainActor @Sendable (CGFloat) -> Void)? = nil
}

private struct KernelUnlockIsAbandonedKey: EnvironmentKey {
    static let defaultValue: (@MainActor @Sendable () -> Bool)? = nil
}

private struct KernelUnlockIsForKeepingKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// Le pavé s'ouvre dans la feuille G6 « Ajouter au Kernel ».
    var kernelUnlockIsForKeeping: Bool {
        get { self[KernelUnlockIsForKeepingKey.self] }
        set { self[KernelUnlockIsForKeepingKey.self] = newValue }
    }

    /// La feuille qui montre le pavé se ferme : lu à l'instant où le code partirait.
    var kernelUnlockIsAbandoned: (@MainActor @Sendable () -> Bool)? {
        get { self[KernelUnlockIsAbandonedKey.self] }
        set { self[KernelUnlockIsAbandonedKey.self] = newValue }
    }

    /// Le pavé dit à la feuille « Ajouter au Kernel » ce qu'il prend hors de ses touches.
    var kernelUnlockChromeMeasured: (@MainActor @Sendable (CGFloat) -> Void)? {
        get { self[KernelUnlockChromeMeasuredKey.self] }
        set { self[KernelUnlockChromeMeasuredKey.self] = newValue }
    }
}

enum KernelCategoryLabel {
    static func title(_ category: KernelCategory) -> String {
        switch category {
        case .image: return String(localized: "kernel.category.image", defaultValue: "Images")
        case .video: return String(localized: "kernel.category.video", defaultValue: "Vidéos")
        case .document: return String(localized: "kernel.category.document", defaultValue: "Documents")
        case .audio: return String(localized: "kernel.category.audio", defaultValue: "Audio")
        }
    }

    static func tint(_ category: KernelCategory) -> Color {
        switch category {
        case .image: return MeeshyColors.tileAmethyst
        case .video: return MeeshyColors.tileRose
        case .document: return MeeshyColors.tileBlue
        case .audio: return MeeshyColors.tileEmerald
        }
    }

    static func icon(_ category: KernelCategory) -> String {
        switch category {
        case .image: return "photo.fill"
        case .video: return "video.fill"
        case .document: return "doc.fill"
        case .audio: return "music.note"
        }
    }
}

/// Ce qui se garde entier ou par son lien, nommé comme sa puce.
enum KernelKeptLabel {
    static func title(_ folder: KernelKeptShelf.Folder) -> String {
        switch folder {
        case .conversations: return KernelKeptCopy.folder
        case .publications: return KernelBookmarkCopy.folder
        case .communities: return KernelBookmarkCopy.communities
        }
    }

    static func tint(_ folder: KernelKeptShelf.Folder) -> Color {
        switch folder {
        case .conversations: return MeeshyColors.tileSaffron
        case .publications: return MeeshyColors.tileCoral
        case .communities: return MeeshyColors.tileTeal
        }
    }

    static func icon(_ folder: KernelKeptShelf.Folder) -> String {
        switch folder {
        case .conversations: return "bubble.left.fill"
        case .publications: return "square.text.square.fill"
        case .communities: return "person.3.fill"
        }
    }
}
