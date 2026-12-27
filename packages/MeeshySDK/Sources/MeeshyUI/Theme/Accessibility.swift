import SwiftUI
import Combine

// MARK: - In-app accessibility preferences (user-configurable)

/// Settings the *app* lets the user tune on top of the OS accessibility
/// settings. Generic and extensible — add fields here (e.g. an in-app
/// increase-contrast or bold-text override) as the remediation progresses.
public struct MeeshyAccessibilitySettings: Codable, Equatable, Sendable {
    /// When `true`, the app behaves as if system Reduce Motion were on, even if
    /// it isn't. The override can only *add* motion reduction — it never
    /// re-enables animations the OS asked to suppress (see `MeeshyMotion`).
    public var reduceMotion: Bool

    public init(reduceMotion: Bool = false) {
        self.reduceMotion = reduceMotion
    }

    public static let defaults = MeeshyAccessibilitySettings()
}

/// Persists `MeeshyAccessibilitySettings` in `UserDefaults` and publishes
/// changes. Pattern mirrors `MediaDownloadPreferencesStore` (debounced save).
@MainActor
public final class MeeshyAccessibilityPreferences: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    public static let shared = MeeshyAccessibilityPreferences()

    @Published public var settings: MeeshyAccessibilitySettings

    public static let storageKey = "me.meeshy.accessibilityPreferences"

    private var cancellables = Set<AnyCancellable>()

    private init() {
        self.settings = Self.load()
        $settings
            .dropFirst()
            .debounce(for: .milliseconds(100), scheduler: DispatchQueue.main)
            .sink { Self.save($0) }
            .store(in: &cancellables)
    }

    /// Convenience pass-through for the most common toggle.
    public var reduceMotion: Bool {
        get { settings.reduceMotion }
        set { settings.reduceMotion = newValue }
    }

    public static func load(userDefaults: UserDefaults = .standard) -> MeeshyAccessibilitySettings {
        guard let data = userDefaults.data(forKey: storageKey),
              let decoded = try? JSONDecoder().decode(MeeshyAccessibilitySettings.self, from: data)
        else { return .defaults }
        return decoded
    }

    public static func save(_ settings: MeeshyAccessibilitySettings, userDefaults: UserDefaults = .standard) {
        guard let data = try? JSONEncoder().encode(settings) else { return }
        userDefaults.set(data, forKey: storageKey)
    }
}

// MARK: - Reduce Motion resolution

/// Pure resolution of "should we suppress motion right now" — testable without a
/// running app. The app override can only *strengthen* the OS preference.
public enum MeeshyMotion {
    public nonisolated static func shouldReduce(system: Bool, userForced: Bool) -> Bool {
        system || userForced
    }

    public nonisolated static func animation(_ animation: Animation?, reduce: Bool) -> Animation? {
        reduce ? nil : animation
    }
}

public func meeshyWithAnimation<Result>(
    _ animation: Animation? = .default,
    reduceMotion: Bool,
    _ body: () throws -> Result
) rethrows -> Result {
    try withAnimation(MeeshyMotion.animation(animation, reduce: reduceMotion), body)
}

public extension MeeshyMotion {
    /// Ce que la racine laisse passer d'une animation explicite : rien sous
    /// « Réduire les animations », sauf le fondu court qu'un site a demandé
    /// pour ce mode (`meeshyWithAnimation(_:reduced:reduceMotion:_:)`).
    nonisolated static func rootAnimation(_ animation: Animation?, reduce: Bool, preserved: Bool) -> Animation? {
        reduce && !preserved ? nil : animation
    }

    /// Le fondu court du mode réduit : la valeur réduite des pilules du kit
    /// (K10, K16), sans nouveau littéral.
    nonisolated static var reducedFade: Animation {
        .easeOut(duration: MeeshyGlassPillRecipe.reducedStowDuration)
    }

    static func transition(_ full: AnyTransition, reduced: AnyTransition = .opacity, reduce: Bool) -> AnyTransition {
        reduce ? reduced : full
    }
}

nonisolated private struct MeeshyPreservedMotionKey: TransactionKey {
    static let defaultValue = false
}

extension Transaction {
    /// Marque une transaction dont l'animation est déjà la variante réduite :
    /// la racine la laisse passer. iOS 16 n'a pas de clé de transaction ; le
    /// fondu réduit y devient un changement immédiat.
    var meeshyPreservesMotion: Bool {
        get {
            guard #available(iOS 17, *) else { return false }
            return self[MeeshyPreservedMotionKey.self]
        }
        set {
            guard #available(iOS 17, *) else { return }
            self[MeeshyPreservedMotionKey.self] = newValue
        }
    }
}

/// `full` hors réduction ; sous réduction, `reduced`, marqué pour traverser
/// la racine (`View.meeshyMotionRoot()`).
public func meeshyWithAnimation<Result>(
    _ full: Animation?,
    reduced: Animation?,
    reduceMotion: Bool,
    _ body: () throws -> Result
) rethrows -> Result {
    guard reduceMotion else { return try withAnimation(full, body) }
    var transaction = Transaction(animation: reduced)
    transaction.meeshyPreservesMotion = true
    return try withTransaction(transaction, body)
}

/// App-level Reduce Motion override, injected at the root from
/// `MeeshyAccessibilityPreferences`. Defaults to `false` so SDK views behave
/// exactly like system-only Reduce Motion when the app never sets it.
private struct MeeshyForceReduceMotionKey: EnvironmentKey {
    static let defaultValue = false
}

public extension EnvironmentValues {
    var meeshyForceReduceMotion: Bool {
        get { self[MeeshyForceReduceMotionKey.self] }
        set { self[MeeshyForceReduceMotionKey.self] = newValue }
    }
}

// MARK: - Motion-aware animation

private struct MeeshyAnimationModifier<V: Equatable>: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var systemReduce
    @Environment(\.meeshyForceReduceMotion) private var userForced
    let animation: Animation?
    let value: V

    func body(content: Content) -> some View {
        let reduce = MeeshyMotion.shouldReduce(system: systemReduce, userForced: userForced)
        return content.animation(MeeshyMotion.animation(animation, reduce: reduce), value: value)
    }
}

private struct MeeshyMotionRootModifier: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var systemReduce
    @Environment(\.meeshyForceReduceMotion) private var userForced

    func body(content: Content) -> some View {
        let reduce = MeeshyMotion.shouldReduce(system: systemReduce, userForced: userForced)
        return content.transaction { transaction in
            // Hors réduction, la racine n'écrit RIEN, pas même l'animation inchangée : un écran défilant d'une pile de
            // navigation reçoit ce qu'elle écrit à la place de sa propre animation, et n'en jouait plus aucune.
            guard reduce else { return }
            transaction.animation = MeeshyMotion.rootAnimation(
                transaction.animation,
                reduce: reduce,
                preserved: transaction.meeshyPreservesMotion
            )
        }
    }
}

private struct MeeshyReducedAnimationModifier<V: Equatable>: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var systemReduce
    @Environment(\.meeshyForceReduceMotion) private var userForced
    let full: Animation?
    let reduced: Animation?
    let value: V

    func body(content: Content) -> some View {
        let reduce = MeeshyMotion.shouldReduce(system: systemReduce, userForced: userForced)
        return content.animation(reduce ? reduced : full, value: value)
    }
}

private struct MeeshyTransitionModifier: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var systemReduce
    @Environment(\.meeshyForceReduceMotion) private var userForced
    let full: AnyTransition
    let reduced: AnyTransition

    func body(content: Content) -> some View {
        let reduce = MeeshyMotion.shouldReduce(system: systemReduce, userForced: userForced)
        return content.transition(MeeshyMotion.transition(full, reduced: reduced, reduce: reduce))
    }
}

public extension View {
    /// La racine du mouvement d'une fenêtre ou d'une surface présentée : sous
    /// « Réduire les animations » (système OU préférence de l'app), toute
    /// animation explicite qui la traverse devient un changement immédiat,
    /// sauf la variante réduite marquée par
    /// `meeshyWithAnimation(_:reduced:reduceMotion:_:)`. Elle ne touche jamais
    /// `disablesAnimations`. À poser AVANT l'injection de
    /// `meeshyForceReduceMotion`, pour la lire.
    func meeshyMotionRoot() -> some View {
        modifier(MeeshyMotionRootModifier())
    }

    /// `.animation(_:value:)` à deux variantes : `full` hors réduction,
    /// `reduced` (un fondu court, ou `nil`) sous réduction.
    func meeshyAnimation<V: Equatable>(_ full: Animation?, reduced: Animation?, value: V) -> some View {
        modifier(MeeshyReducedAnimationModifier(full: full, reduced: reduced, value: value))
    }

    /// `.transition(_:)` à deux variantes, qui lit les deux moitiés de la
    /// préférence.
    func meeshyTransition(_ full: AnyTransition, reduced: AnyTransition = .opacity) -> some View {
        modifier(MeeshyTransitionModifier(full: full, reduced: reduced))
    }
}

public extension View {
    /// Drop-in replacement for `.animation(_:value:)` that suppresses the
    /// animation when Reduce Motion is active (system **or** the in-app
    /// override). Use everywhere instead of raw `.animation(_:value:)` for any
    /// non-essential motion.
    func meeshyAnimation<V: Equatable>(_ animation: Animation?, value: V) -> some View {
        modifier(MeeshyAnimationModifier(animation: animation, value: value))
    }

    /// Hide a purely decorative element from the accessibility tree. Clearer at
    /// the call site than a bare `.accessibilityHidden(true)`.
    func accessibilityDecorative() -> some View {
        accessibilityHidden(true)
    }

    /// Guarantee a ≥ `minSize` square hit region (Apple HIG minimum is 44pt)
    /// while keeping the visible glyph at its design size.
    func meeshyTapTarget(_ minSize: CGFloat = MeeshyControlSize.tapTarget) -> some View {
        frame(minWidth: minSize, minHeight: minSize)
            .contentShape(Rectangle())
    }
}

// MARK: - Tap target geometry

public nonisolated enum MeeshyTapTarget {
    public static func inset(forVisualSide side: CGFloat) -> CGFloat {
        max(0, (MeeshyControlSize.tapTarget - side) / 2)
    }

    public static func overlaps(visualA: CGFloat, visualB: CGFloat, gap: CGFloat) -> Bool {
        gap < inset(forVisualSide: visualA) + inset(forVisualSide: visualB)
    }

    /// La marge invisible qui porte un côté dessiné vers 44 pt, bornée par la
    /// place libre (`room`, en général la moitié de l'écart au voisin) : la zone
    /// de toucher s'étend sans jamais mordre sur un autre contrôle (#21692).
    public static func margin(forVisualSide side: CGFloat, room: CGFloat = .infinity) -> CGFloat {
        min(inset(forVisualSide: side), max(0, room))
    }
}

public extension View {
    /// Étend la zone de toucher de `horizontal` et `vertical` de chaque côté,
    /// sans déplacer un point : le retrait est annulé par un retrait négatif de
    /// même valeur (leçon 428). Les marges se calculent par
    /// `MeeshyTapTarget.margin(forVisualSide:room:)`.
    func meeshyTouchMargin(horizontal: CGFloat = 0, vertical: CGFloat = 0) -> some View {
        padding(.horizontal, horizontal)
            .padding(.vertical, vertical)
            .contentShape(Rectangle())
            .padding(.horizontal, -horizontal)
            .padding(.vertical, -vertical)
    }
}

// MARK: - Dynamic Type typography

public extension MeeshyFont {
    /// The relative text style whose default point size is closest to `size`.
    /// Used to migrate fixed `.font(.system(size:))` call sites to scaling fonts.
    nonisolated static func textStyle(for size: CGFloat) -> Font.TextStyle {
        switch size {
        case ..<11.5: return .caption2     // ~10, 11
        case ..<12.5: return .caption      // 12
        case ..<13.5: return .footnote     // 13
        case ..<15.5: return .subheadline  // 14, 15
        case ..<16.5: return .callout      // 16
        case ..<18.5: return .body         // 17, 18 (headline weight passed separately)
        case ..<20.5: return .title3       // 19, 20
        case ..<24.5: return .title2       // 21–24
        case ..<31:   return .title        // 25–30
        default:      return .largeTitle   // 31+
        }
    }

    /// Dynamic-Type-aware replacement for `.system(size:weight:design:)`.
    ///
    /// Maps the legacy point size to the nearest relative text style so the font
    /// scales with the user's Dynamic Type setting, while preserving the caller's
    /// weight and design. Migration is a mechanical swap:
    /// `.font(.system(size: 15, weight: .medium))` → `.font(MeeshyFont.relative(15, weight: .medium))`.
    ///
    /// For a custom size that must scale with absolute precision, prefer
    /// `@ScaledMetric` in the view instead.
    nonisolated static func relative(
        _ size: CGFloat,
        weight: Font.Weight = .regular,
        design: Font.Design = .default
    ) -> Font {
        Font.system(textStyle(for: size), design: design).weight(weight)
    }
}

public extension MeeshyFont {
    /// **Un emoji seul, à la taille EXACTE demandée** (#9054).
    ///
    /// `relative(_:)` range toute taille ≥ 31 pt sous `.largeTitle` (34 pt) :
    /// les 90 / 60 / 45 d'un message d'emojis sortaient donc tous à 34, et
    /// leurs multiples aussi. L'emoji seul est déjà un affichage géant ; il ne
    /// suit pas Dynamic Type au-delà de ce que sa taille porte.
    nonisolated static func emoji(_ size: CGFloat) -> Font {
        Font.system(size: size)
    }
}

// MARK: - Accessibility identifiers (UI / E2E test hooks)

/// Stable accessibility identifiers shared by the app and UI tests — the single
/// source of truth so a renamed control updates both sides at once. Apply with
/// `.accessibilityIdentifier(MeeshyA11yID.composerSend)`.
public enum MeeshyA11yID {
    // Auth
    public static let loginSubmit = "login.submit"

    // Conversation / composer
    /// L'envoi visible : le verbe « Envoyer (n) » du panneau d'ajout ouvert
    /// (la barre n'a plus de bouton d'envoi, la touche Retour envoie).
    public static let composerSend = "composer.send"
    /// La pastille du cadre à mots, qui prend la place du bouton d'envoi quand
    /// il n'y a que du texte (#5326).
    public static let composerTextSticker = "composer.textSticker"
    /// Les cadres à mots, en tête de la feuille de l'appui long sur le sticker de la barre (#24574).
    public static let composerTextStickerSheet = "composer.textSticker.sheet"
    public static let composerTextField = "composer.textField"
    public static let conversationMessageList = "conversation.messageList"
    public static let conversationScrollToBottom = "conversation.scrollToBottom"
    public static let conversationRow = "conversation.row"

    // Transient feedback
    public static let toastContainer = "toast.container"

    // Calls (safety-critical)
    public static let callControlEnd = "call.control.end"
    public static let callControlAnswer = "call.control.answer"
    public static let callControlDecline = "call.control.decline"
    public static let callControlMute = "call.control.mute"
    public static let callControlSpeaker = "call.control.speaker"

    // Join / community
    public static let joinSubmit = "join.submit"
    public static let communityCreateSubmit = "community.create.submit"
}
