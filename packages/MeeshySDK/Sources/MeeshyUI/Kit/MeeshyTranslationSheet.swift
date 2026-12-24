import SwiftUI
import MeeshySDK

/// Ce que l'hôte sait faire d'un geste de la feuille. Un geste absent retire sa rangée.
public struct MeeshyTranslationSheetActions {
    /// Montrer une version déjà là ; `nil` = l'original.
    public let display: (String?) -> Void
    /// Demander une langue qui manque, ou redemander celle qui a échoué.
    public let request: (String) -> Void
    public let transcribe: (() -> Void)?
    public let correctSpokenLanguage: (() -> Void)?
    public let report: (() -> Void)?
    /// Donner l'accord de traiter sa voix, quand c'est lui qui manque.
    public let configureVoice: (() -> Void)?

    public init(display: @escaping (String?) -> Void,
                request: @escaping (String) -> Void,
                transcribe: (() -> Void)? = nil,
                correctSpokenLanguage: (() -> Void)? = nil,
                report: (() -> Void)? = nil,
                configureVoice: (() -> Void)? = nil) {
        self.display = display
        self.request = request
        self.transcribe = transcribe
        self.correctSpokenLanguage = correctSpokenLanguage
        self.report = report
        self.configureVoice = configureVoice
    }
}

/// La feuille s'ouvre à mi-hauteur et monte jusqu'à la liste entière.
public nonisolated enum MeeshyTranslationSheetMetrics {
    public static let height = MeeshyAnchoredSheetHeight.detents([0.55, 0.9], initial: 0)
    public static let maximumFraction: CGFloat = 0.9
    public static let maximumWidth: CGFloat = 560
    public static let ringDiameter: CGFloat = 24

    /// La recherche ignore la casse et les accents : « francais » trouve « Français ».
    public static func matches(_ row: TranslationSheetLaw.Row, search: String, name: String) -> Bool {
        let needle = folded(search)
        return needle.isEmpty || folded(name).contains(needle) || row.language.lowercased() == needle
    }

    private static func folded(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
            .folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: nil)
    }
}

public extension View {
    /// **La feuille de traduction (K58)**, la même pour un message, un vocal, un post, un
    /// commentaire et une story, ancrée au bas de cette vue. `law` à `nil` : ses langues arrivent.
    func meeshyTranslationSheet(isPresented: Binding<Bool>,
                                law: TranslationSheetLaw?,
                                surface: MeeshyAnchoredSheetSurface = .theme,
                                actions: MeeshyTranslationSheetActions) -> some View {
        meeshyAnchoredSheet(
            isPresented: isPresented,
            title: MeeshyTranslationSheetWords().title,
            height: MeeshyTranslationSheetMetrics.height,
            maximumFraction: MeeshyTranslationSheetMetrics.maximumFraction,
            surface: surface,
            maxWidth: MeeshyTranslationSheetMetrics.maximumWidth
        ) {
            MeeshyTranslationSheetContent(law: law, usesMediaInk: surface != .theme, actions: actions)
        }
    }
}

public extension View {
    /// La même feuille pour une RANGÉE d'une liste : elle s'ancre au bas de l'écran entier, jamais au bas de la rangée,
    /// et l'écran reste visible derrière elle. Avant iOS 16.4, elle paraît dans une feuille du système.
    func meeshyTranslationSheetCover(isPresented: Binding<Bool>,
                                     law: TranslationSheetLaw?,
                                     surface: MeeshyAnchoredSheetSurface = .theme,
                                     actions: MeeshyTranslationSheetActions) -> some View {
        modifier(MeeshyTranslationSheetCover(isPresented: isPresented, law: law, surface: surface, actions: actions))
    }
}

private struct MeeshyTranslationSheetCover: ViewModifier {
    @Binding var isPresented: Bool
    let law: TranslationSheetLaw?
    let surface: MeeshyAnchoredSheetSurface
    let actions: MeeshyTranslationSheetActions
    @State private var isShown = false

    func body(content: Content) -> some View {
        if #available(iOS 16.4, *) {
            content
                .fullScreenCover(isPresented: relay) {
                    MeeshyTranslationSheetPage(law: law, surface: surface, actions: actions, onFinish: { quietly { relay.wrappedValue = false } })
                        .presentationBackground(.clear)
                }
                .adaptiveOnChange(of: isPresented, initial: true) { _, value in
                    guard value != isShown else { return }
                    quietly { isShown = value }
                }
        } else {
            content.sheet(isPresented: $isPresented) {
                MeeshyTranslationSheetContent(law: law, usesMediaInk: false, actions: actions)
                    .presentationDetents([.medium, .large])
                    .presentationDragIndicator(.visible)
            }
        }
    }

    private var relay: Binding<Bool> {
        Binding(get: { isShown }, set: { value in
            isShown = value
            if !value { isPresented = false }
        })
    }

    /// La feuille a sa propre entrée : la page qui la porte paraît et se retire sans la sienne.
    private func quietly(_ change: () -> Void) {
        var transaction = Transaction()
        transaction.disablesAnimations = true
        withTransaction(transaction, change)
    }
}

/// La page transparente qui ancre la feuille : elle la lève en paraissant, et se retire quand elle est redescendue.
private struct MeeshyTranslationSheetPage: View {
    let law: TranslationSheetLaw?
    let surface: MeeshyAnchoredSheetSurface
    let actions: MeeshyTranslationSheetActions
    let onFinish: () -> Void
    @State private var isRaised = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Color.clear
            .meeshyTranslationSheet(isPresented: Binding(get: { isRaised }, set: { if !$0 { lower() } }),
                                    law: law, surface: surface, actions: actions)
            .onAppear { isRaised = true }
            .accessibilityAction(.escape) { lower() }
    }

    private func lower() {
        guard isRaised else { return }
        isRaised = false
        let exit = MeeshyAnchoredSheetMetrics.motion(reduceMotion: reduceMotion).durationMilliseconds
        Task {
            do { try await Task.sleep(for: .milliseconds(exit)) } catch { return }
            onFinish()
        }
    }
}

/// Le contenu de la feuille, sans sa fenêtre. Il ne décide rien : `TranslationSheetLaw` dit les
/// rangées et leurs gestes. Un bloc vide n'existe pas, rien n'est grisé.
public struct MeeshyTranslationSheetContent: View {
    private let law: TranslationSheetLaw?
    private let usesMediaInk: Bool
    private let actions: MeeshyTranslationSheetActions

    @Environment(\.locale) private var locale
    @Environment(\.colorScheme) private var colorScheme
    @State private var search = ""

    public init(law: TranslationSheetLaw?, usesMediaInk: Bool = false, actions: MeeshyTranslationSheetActions) {
        self.law = law
        self.usesMediaInk = usesMediaInk
        self.actions = actions
    }

    private var words: MeeshyTranslationSheetWords { MeeshyTranslationSheetWords(locale: locale) }
    private var tone: MeeshyGlassTone { usesMediaInk ? .deep : .theme }
    private var accent: Color {
        usesMediaInk ? MeeshyColors.onMedia : MeeshyColors.textSecondary(isDark: colorScheme == .dark)
    }

    public var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                if let law {
                    sections(law)
                } else {
                    loading
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, MeeshySpacing.lg)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private var loading: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            MeeshySkeleton(shape: .line(widthRatio: 0.35))
            MeeshySkeleton(shape: .line(widthRatio: 0.7))
            MeeshySkeleton(shape: .line(widthRatio: 0.55))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: words.loading))
    }

    @ViewBuilder
    private func sections(_ law: TranslationSheetLaw) -> some View {
        if let original = law.original {
            section(words.original) {
                row(original)
                if law.canTranscribe, let transcribe = actions.transcribe { verb(words.transcribe, action: transcribe) }
                if let correct = actions.correctSpokenLanguage { verb(words.spokenLanguage, action: correct) }
            }
        }
        rows(words.available, law.available)
        rows(words.running, law.running)
        rows(words.others, law.suggested)
        if let refusal = law.refusal {
            MeeshyNote(words.refusal(refusal), kind: refusal == .offline ? .neutral : .security)
        }
        if let privacy = law.privacy {
            MeeshyNote(words.privacy(privacy), kind: .security)
        }
        if law.canReport, let report = actions.report { verb(words.report, action: report) }
        if !law.others.isEmpty { directory(law.others) }
    }

    @ViewBuilder
    private func directory(_ others: [TranslationSheetLaw.Row]) -> some View {
        let found = others.filter { MeeshyTranslationSheetMetrics.matches($0, search: search, name: words.languageName($0.language)) }
        MeeshyField(words.search, text: search, input: .search, prompt: words.search, tone: tone, onChange: { search = $0 })
        rows(words.allLanguages, found)
        if found.isEmpty {
            Text(verbatim: words.noResult)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .foregroundStyle(accent)
        }
    }

    @ViewBuilder
    private func rows(_ title: String, _ rows: [TranslationSheetLaw.Row]) -> some View {
        if !rows.isEmpty {
            section(title) { ForEach(rows) { row($0) } }
        }
    }

    private func section<Rows: View>(_ title: String, @ViewBuilder rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: title)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                .foregroundStyle(accent)
                .accessibilityAddTraits(.isHeader)
            rows()
        }
    }

    private func row(_ row: TranslationSheetLaw.Row) -> some View {
        MeeshyTranslationSheetRow(row: row, words: words, usesMediaInk: usesMediaInk, accent: accent, actions: actions)
    }

    private func verb(_ title: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(verbatim: title)
                .font(MeeshyFont.relative(MeeshyFont.calloutSize, weight: .semibold))
                .foregroundStyle(accent)
                .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// Une langue, une rangée : son nom, ce qui lui arrive, et le seul geste qui a un effet.
struct MeeshyTranslationSheetRow: View {
    let row: TranslationSheetLaw.Row
    let words: MeeshyTranslationSheetWords
    let usesMediaInk: Bool
    let accent: Color
    let actions: MeeshyTranslationSheetActions

    @Environment(\.colorScheme) private var colorScheme

    private var name: String { words.languageName(row.language) }
    private var isDark: Bool { usesMediaInk || colorScheme == .dark }
    private var ink: Color { usesMediaInk ? MeeshyColors.onMedia : MeeshyColors.textPrimary(isDark: isDark) }

    var body: some View {
        HStack(spacing: MeeshySpacing.md) {
            switch row.state {
            case .running: running
            case .failed: texts(detail: words.failure(row.failure), detailColor: isDark ? MeeshyColors.error : MeeshyColors.errorInk)
            case .original, .available, .offered: choice
            }
            if row.failure == .consentRequired, let configureVoice = actions.configureVoice {
                remedy(words.configureVoice, spoken: words.configureVoice, action: configureVoice)
            } else if row.canRetry {
                remedy(words.retry, spoken: words.retry(in: name)) { actions.request(row.language) }
            }
        }
        .frame(minHeight: MeeshyControlSize.tapTarget)
    }

    private var running: some View {
        let stage = words.stage(row.stage)
        let detail = row.progress.map { "\(stage) · \(words.percent($0))" } ?? stage
        return HStack(spacing: MeeshySpacing.md) {
            texts(detail: detail, detailColor: accent)
            MeeshyProgressRing(progress: row.progress, label: nil, diameter: MeeshyTranslationSheetMetrics.ringDiameter,
                               showsPercent: false, tone: usesMediaInk ? .deep : .theme)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.updatesFrequently)
    }

    private var choice: some View {
        Button(action: choose) {
            HStack(spacing: MeeshySpacing.md) {
                texts(detail: row.failure == nil ? nil : words.partial, detailColor: accent)
                if row.isDisplayed {
                    Image(meeshySymbol: "checkmark")
                        .font(MeeshyFont.relative(MeeshyFont.calloutSize, weight: .semibold))
                        .foregroundStyle(accent)
                        .accessibilityHidden(true)
                }
            }
            .frame(minHeight: MeeshyControlSize.tapTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: row.state == .offered ? words.translate(into: name) : name))
        .accessibilityValue(Text(verbatim: row.failure == nil ? "" : words.partial))
        .accessibilityAddTraits(row.isDisplayed ? .isSelected : [])
    }

    private func choose() {
        switch row.state {
        case .offered: actions.request(row.language)
        case .original: actions.display(nil)
        case .available: actions.display(row.language)
        case .running, .failed: break
        }
    }

    private func remedy(_ title: String, spoken: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(verbatim: title)
                .font(MeeshyFont.relative(MeeshyFont.calloutSize, weight: .semibold))
                .foregroundStyle(accent)
                .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: spoken))
    }

    private func texts(detail: String?, detailColor: Color) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
            Text(verbatim: name)
                .font(MeeshyFont.relative(MeeshyFont.calloutSize, weight: row.isDisplayed ? .bold : .regular))
                .foregroundStyle(ink)
            if let detail {
                Text(verbatim: detail)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                    .foregroundStyle(detailColor)
            }
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, MeeshySpacing.xs)
    }
}
