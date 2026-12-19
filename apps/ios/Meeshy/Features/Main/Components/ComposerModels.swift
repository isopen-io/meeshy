import SwiftUI
import MeeshyUI
import MeeshySDK
import AVFoundation
import Combine

// MARK: - Extracted from UniversalComposerBar.swift

// ============================================================================
// MARK: - Models
// ============================================================================

enum ComposerAttachmentType: String, Equatable {
    case image, file, voice, location, video
}

extension ComposerAttachmentType {
    /// Glyphe SF Symbols d'une pièce jointe de composeur — site unique.
    var glyph: String {
        switch self {
        case .voice: return "mic.fill"
        case .location: return "location.fill"
        case .image: return "photo.fill"
        case .file: return "doc.fill"
        case .video: return "video.fill"
        }
    }
}

struct ComposerAttachment: Identifiable, Equatable {
    let id: String
    let type: ComposerAttachmentType
    let name: String
    var url: URL?
    var size: Int?
    var duration: TimeInterval?
    var thumbnailColor: String = "808080"
    /// Le sticker que cette image REPRÉSENTE (#23513) : posé par la porte
    /// sticker d'un commentaire, il part comme sticker, pas comme photo.
    var sticker: MessageSticker? = nil

    /// **Égales seulement si ELLES SONT les mêmes** (#9743). Comparer le seul
    /// identifiant faisait tenir pour inchangée une pièce dont le fichier
    /// venait d'arriver : SwiftUI sautait le rendu de la zone et de la barre,
    /// la tuile tournait sans fin, et l'envoi lisait une pièce « en
    /// préparation » qui ne l'était plus.
    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.id == rhs.id && lhs.url == rhs.url && lhs.size == rhs.size
            && lhs.duration == rhs.duration && lhs.type == rhs.type && lhs.name == rhs.name
            && lhs.sticker == rhs.sticker
    }

    // Convenience factories
    static func voice(duration: TimeInterval) -> ComposerAttachment {
        ComposerAttachment(
            id: "voice-\(Int(Date().timeIntervalSince1970 * 1000))",
            type: .voice,
            name: MediaKindLabel.voiceRecording(duration: duration),
            duration: duration,
            thumbnailColor: "FF6B6B"
        )
    }

    static func image(url: URL? = nil, name: String = MediaKindLabel.name(.photo), color: String = "9B59B6") -> ComposerAttachment {
        ComposerAttachment(
            id: "image-\(Int(Date().timeIntervalSince1970 * 1000))-\(Int.random(in: 0...9999))",
            type: .image,
            name: name,
            url: url,
            thumbnailColor: color
        )
    }

    static func file(url: URL? = nil, name: String = MediaKindLabel.name(.file), size: Int? = nil, color: String = "45B7D1") -> ComposerAttachment {
        ComposerAttachment(
            id: "file-\(Int(Date().timeIntervalSince1970 * 1000))-\(Int.random(in: 0...9999))",
            type: .file,
            name: name,
            url: url,
            size: size,
            thumbnailColor: color
        )
    }
}

struct LanguageOption: Identifiable {
    var id: String { code }
    let code: String
    let name: String
    let flag: String

    // Derived from the single translation base (LanguageData) — the composer
    // pill shows the curated quick-translation subset. No hardcoded list here.
    static let defaults: [LanguageOption] = LanguageData.quickTranslationLanguages.map {
        LanguageOption(code: $0.code, name: $0.nativeName, flag: $0.flag)
    }
}

// ============================================================================
// MARK: - Default Composer Language
// ============================================================================

/// Resolves the initial source language used when composing a new piece of content
/// (message, post, comment, story reply).
///
/// Priority chain:
///   1. Active keyboard layout (QWERTY -> "en", AZERTY -> "fr", ...) when its
///      `primaryLanguage` matches a supported `LanguageOption`.
///   2. `"fr"` fallback.
///
/// `Locale.current` (device UI language) is intentionally excluded — see the
/// Prisme Linguistique section in the root `CLAUDE.md`. The composer's
/// `TextAnalyzer` overrides this value once the user types enough characters
/// for reliable on-device detection.
enum DefaultComposerLanguage {
    /// The composer always starts in French. `TextAnalyzer` re-detects the
    /// language as the user types (up to 18 words), so a French start point
    /// is corrected in-flight when the user writes in another language.
    /// The keyboard layout intentionally does NOT drive this — see the
    /// Prisme Linguistique section in the root `CLAUDE.md`.
    static func resolve() -> String { "fr" }

    /// La langue sur laquelle la pastille s'OUVRE quand on corrige un
    /// commentaire (#6600) : celle du texte corrigé, normalisée. L'édition la
    /// DÉCLARE au serveur — ouverte sur le défaut « fr », elle réécrirait la
    /// langue d'un commentaire espagnol à la première faute corrigée. Sans
    /// langue exploitable, la pastille garde ce qu'elle montre.
    static func resolve(editing originalLanguage: String?, current: String) -> String {
        MeeshyUser.normalizeLanguageCode(originalLanguage) ?? current
    }
}

/// Rendu compact du bouton langue du composer de post : le bouton replié ne
/// montre QUE le drapeau — le nom de la langue n'apparaît que dans la liste
/// du picker. Le nom reste porté par l'accessibilité
/// (`accessibilityValue`), VoiceOver ne lit pas un emoji de drapeau utilement.
/// `nonisolated` au niveau du type : la cible app compile sous
/// `SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor`, le bundle de tests non.
nonisolated enum ComposerLanguageFlag {
    /// Code hors référentiel → code brut en capitales, jamais un bouton vide.
    ///
    /// Cette règle a été REDÉCOUVERTE ici, mot pour mot, sans savoir que #4248
    /// l'avait déjà choisie pour la puce de langue : deux sites, même
    /// raisonnement, aucun ne connaissait l'autre.
    ///
    /// **Ce site NE rejoint PAS la source unique, et la raison est mesurée**
    /// (252i, #4260) : sur les 39 codes que les deux tables partagent, elles
    /// s'accordent sur 38 et divergent sur UN — `pt`, que `LanguageDisplay`
    /// rend 🇵🇹 et `LanguageData` 🇧🇷. Le banc voisin épingle `pt-BR` → 🇧🇷.
    /// Trancher « quel drapeau porte le portugais » est une décision PRODUIT,
    /// pas un détail de refactor : elle a son issue, et ce helper garde sa
    /// table jusqu'à ce qu'elle soit prise.
    static func label(for code: String) -> String {
        let base = MeeshyUser.normalizeLanguageCode(code) ?? code.lowercased()
        return LanguageData.info(for: base)?.flag ?? code.uppercased()
    }
}

// ============================================================================
// MARK: - Composer Language Resolver
// ============================================================================

/// Pure helper that decides which language code the composer should switch
/// to given the current state (current code, manual override, detected code,
/// detection confidence). Extracted from `UniversalComposerBar` so the
/// real-time language detection logic is unit-testable in isolation.
///
/// Resolution order :
/// 1. **Manual override** (`languageOverride` in `TextAnalyzer`) wins — the
///    user picked a language in the menu or picker sheet.
/// 2. **Detected language** propagates if confidence ≥ floor, or if `force`
///    is `true` (analyzer transitioned to locked, override changed, etc.).
/// 3. Below the confidence floor the helper returns `nil` — pill stays
///    where it was (no flicker on 2-3 char noise).
enum ComposerLanguageResolver {
    /// Confidence threshold below which the detected language is considered
    /// noise and **not** propagated to the composer's `currentLanguage`.
    ///
    /// Spec (May 2026) : 0.86. La détection ré-évalue à chaque frappe
    /// pendant les 10 premiers mots, et on n'adopte la langue détectée que
    /// si `NLLanguageRecognizer` la donne avec ≥ 86 % de confiance. En
    /// dessous, la langue reste sur le défaut « fr » — c'est-à-dire qu'un
    /// utilisateur qui tape « ok » ou « lol » envoie son message tagué
    /// français tant que le détecteur n'a pas un signal franc.
    static let confidenceFloor: Double = 0.86

    /// Returns the next language code to apply, or `nil` if `current`
    /// already wins (no change needed).
    static func resolve(
        current: String,
        override: String?,
        detected: String?,
        confidence: Double,
        force: Bool
    ) -> String? {
        if let override {
            return override == current ? nil : override
        }
        guard let detected else { return nil }
        if !force && confidence < confidenceFloor { return nil }
        return detected == current ? nil : detected
    }
}

// ============================================================================
// MARK: - Keyboard Observer
// ============================================================================

@MainActor
class KeyboardObserver: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    @Published var height: CGFloat = 0
    @Published var isVisible = false
    /// Le clavier à l'écran est celui des emojis : Retour n'y envoie pas, Envoyer paraît (#24353, A5, C2).
    @Published var isEmojiKeyboard = false

    /// Le mode de saisie système des emojis s'annonce par cette langue primaire.
    nonisolated static func isEmoji(primaryLanguage: String?) -> Bool { primaryLanguage == "emoji" }

    /// La langue du mode de saisie : celle du champ qui a le focus fait foi, celle qu'annonce la
    /// notification ne sert qu'à défaut (son `object` est nul en pratique, #24546).
    nonisolated static func resolvedInputLanguage(focused: String?, announced: String?) -> String? {
        focused ?? announced
    }

    /// La langue du mode de saisie du premier répondant, relue à la demande.
    static func focusedInputLanguage() -> String? {
        KeyInputResponderLocator.current()?.textInputMode?.primaryLanguage
    }

    /// Hauteur servie tant qu'aucun clavier n'a été mesuré.
    static let fallbackHeight: CGFloat = 280

    /// Last non-zero keyboard height — useful for sizing emoji panel
    var lastKnownHeight: CGFloat = KeyboardObserver.fallbackHeight

    private var cancellables = Set<AnyCancellable>()

    /// La hauteur de la fenêtre contre laquelle le clavier se mesure — injectable pour les témoins.
    private let windowHeight: () -> CGFloat

    /// La langue du mode de saisie du champ focalisé — injectable pour les témoins.
    private let inputLanguage: @MainActor () -> String?

    /// Un observateur qui n'écoute rien : il tient la place tant que la barre
    /// n'a pas encore adopté le sien, sans un abonnement de plus (#10544).
    static let idle = KeyboardObserver(listens: false)

    init(windowHeight: @escaping () -> CGFloat = { DeviceLayout.windowSize.height }, listens: Bool = true,
         inputLanguage: @escaping @MainActor () -> String? = KeyboardObserver.focusedInputLanguage) {
        self.windowHeight = windowHeight
        self.inputLanguage = inputLanguage
        guard listens else { return }
        observeInputMode()
        NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] notification in
                guard let self = self,
                      let endFrame = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect,
                      let duration = notification.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double
                else { return }

                // Use the keyboard-hosting window's height (not the full
                // display) so split-screen on iPad produces the correct
                // visible keyboard portion.
                // A degenerate or floating end frame is not a measurement
                // (#8869): it docks nothing, and it must never become the
                // height the attachment panel reopens at.
                let windowHeight = self.windowHeight()
                let measured = ComposerPanelHeightLaw.keyboardHeight(
                    endFrame: endFrame,
                    windowHeight: windowHeight
                )

                if let measured, measured > 0 {
                    self.lastKnownHeight = measured
                }
                self.refreshInputMode()

                // Une trame nulle garde la hauteur levée (#10544) ; c'est
                // `keyboardDidHide`, ci-dessous, qui garantit le retour à zéro.
                self.publish(
                    ComposerPanelHeightLaw.liftHeight(
                        endFrame: endFrame, windowHeight: windowHeight, current: self.height),
                    duration: duration
                )
            }
            .store(in: &cancellables)

        NotificationCenter.default.publisher(for: UIResponder.keyboardDidHideNotification)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                self?.publish(0, duration: 0)
            }
            .store(in: &cancellables)
    }

    /// Le globe change le mode sans changer forcément la trame, et un clavier peut s'ouvrir déjà sur
    /// les emojis sans changer de mode : la langue se relit sur les deux signaux (#24546).
    private func observeInputMode() {
        NotificationCenter.default.publisher(for: UITextInputMode.currentInputModeDidChangeNotification)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] notification in
                self?.refreshInputMode(announced: (notification.object as? UITextInputMode)?.primaryLanguage)
            }
            .store(in: &cancellables)

        NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.refreshInputMode() }
            .store(in: &cancellables)
    }

    private func refreshInputMode(announced: String? = nil) {
        let emoji = Self.isEmoji(primaryLanguage: Self.resolvedInputLanguage(focused: inputLanguage(), announced: announced))
        guard isEmojiKeyboard != emoji else { return }
        isEmojiKeyboard = emoji
    }

    private func publish(_ newHeight: CGFloat, duration: Double) {
        guard newHeight != height else { return }
        withAnimation(.easeInOut(duration: max(duration, 0.15))) {
            height = newHeight
            isVisible = newHeight > 0
        }
    }
}

/// **Un écran, un observateur de clavier** (#10544).
///
/// Chaque `UniversalComposerBar` créait le sien, en plus de celui de son hôte :
/// deux par écran de story, chacun rejouant sa transaction animée à chaque
/// notification. La barre ne lit que la dernière hauteur connue (son panneau
/// la reprend) : elle la prend chez l'hôte s'il en publie un
/// (`composerHostKeyboard`), et n'en crée un que sinon.
final class ComposerKeyboardSource {
    nonisolated deinit {}
    private var own: KeyboardObserver?

    var ownsObserver: Bool { own != nil }

    func adopt(host: KeyboardObserver?) {
        guard host == nil else {
            own = nil
            return
        }
        if own == nil { own = KeyboardObserver() }
    }

    /// L'observateur que la barre lit : celui de l'hôte, sinon le sien, sinon `KeyboardObserver.idle`.
    func observer(host: KeyboardObserver?) -> KeyboardObserver {
        host ?? own ?? .idle
    }

    func lastKnownHeight(host: KeyboardObserver?) -> CGFloat {
        (host ?? own)?.lastKnownHeight ?? KeyboardObserver.fallbackHeight
    }
}

private struct ComposerHostKeyboardKey: EnvironmentKey {
    static let defaultValue: KeyboardObserver? = nil
}

extension EnvironmentValues {
    /// L'observateur de clavier de l'hôte, quand il en tient déjà un.
    var composerHostKeyboard: KeyboardObserver? {
        get { self[ComposerHostKeyboardKey.self] }
        set { self[ComposerHostKeyboardKey.self] = newValue }
    }
}

// ============================================================================
// MARK: - Waveform Bar Animation
// ============================================================================

struct ComposerWaveformBar: View {
    let index: Int
    let isRecording: Bool
    let accentColor: String

    @State private var height: CGFloat = 4

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    private static let restingMin: CGFloat = 4
    private static let restingMax: CGFloat = 24

    var body: some View {
        RoundedRectangle(cornerRadius: 2)
            .fill(
                LinearGradient(
                    colors: [Color(hex: accentColor).opacity(MeeshyOpacity.intense), Color(hex: accentColor).opacity(0.4)],
                    startPoint: .top,
                    endPoint: .bottom
                )
            )
            .frame(width: 3, height: height)
            .onAppear { animate() }
            .onDisappear {
                withTransaction(Transaction(animation: nil)) {
                    height = 4
                }
            }
            .adaptiveOnChange(of: isRecording) { _, rec in
                if rec { animate() } else { height = 4 }
            }
    }

    private func animate() {
        guard isRecording else { return }
        // Sous Reduce Motion la barre se POSE au lieu de battre. Elle ne se pose
        // NI sur la cible (tirée au hasard, donc instable d'un rendu à l'autre)
        // NI sur `minHeight` (toutes les barres à la même hauteur = un trait
        // plat, qui se lit « enregistreur cassé »). Le chrono d'enregistrement
        // continue de dire que c'est en cours ; la forme d'onde doit seulement
        // rester lisible comme une forme d'onde.
        guard !reduceMotion else {
            withTransaction(Transaction(animation: nil)) {
                height = RestingWaveform.height(
                    index: index,
                    minHeight: Self.restingMin,
                    maxHeight: Self.restingMax
                )
            }
            return
        }
        let delay = Double(index) * 0.05
        withAnimation(
            .easeInOut(duration: Double.random(in: 0.3...0.6))
            .repeatForever(autoreverses: true)
            .delay(delay)
        ) {
            height = CGFloat.random(in: 6...24)
        }
    }
}

/// **La porte vocale du composeur** (#12918). `byMode` suit le mode de la barre ;
/// `open` l'ouvre là où le mode la cache (commentaires) ; `closed` la ferme
/// quoi qu'en dise le mode : une conversation chiffrée de bout en bout, dont
/// les vocaux ne se chiffrent pas encore (#10789), ou un lien invité sans audio.
/// Ni micro ni tuile « Vocal » : jamais un geste que l'envoi refuserait.
enum ComposerVoiceDoor: Equatable {
    case byMode, open, closed

    func isOpen(byMode modeShowsVoice: Bool) -> Bool {
        switch self {
        case .byMode: modeShowsVoice
        case .open: true
        case .closed: false
        }
    }
}
