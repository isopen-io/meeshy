import SwiftUI
import MeeshySDK
import MeeshyUI

/// Explorateur de langues du Prisme Linguistique pour une STORY, ouvert par le
/// « + » de la barre rapide (`StoryLanguageQuickBar`). Reprend le visuel de la
/// liste extraite de la vue de conversation (`MessageLanguageDetailView`) —
/// contenu de la langue courante en tête, liste de langues avec aperçu +
/// retraduire, action « Traduire » sur les langues absentes — mais câblé sur les
/// données story (`StoryItem.translations`) et le service story
/// (`StoryInteractionService.requestTranslation`). Remplace `LanguagePickerSheet`
/// dans le reader (mal intégré au liquid glass).
///
/// App-side : orchestration UX produit (câble les traductions prêtes de la story
/// + décide « tap = explorer / traduire »). Feuille en verre, dark + light via
/// `@Environment(\.colorScheme)`.
struct StoryLanguageDetailView: View {
    let story: StoryItem
    /// Langue effectivement affichée (override d'exploration ou tête de chaine).
    let activeLanguageCode: String?
    /// Sélection d'une langue à AFFICHER (le reader prépose l'override + trace).
    let onSelectLanguage: (String) -> Void
    /// Demande de (re)traduction on-demand (le reader appelle le service story).
    /// `force` distingue « Traduire » (première demande) de « Retraduire » : sans
    /// lui, les deux appelaient la même route, qui sortait aussitôt sur ses gardes
    /// de cache — le bouton « Retraduire » ne faisait strictement rien.
    let onTranslate: (String, Bool) -> Void
    let onDismiss: () -> Void

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    private var isDark: Bool { colorScheme == .dark }
    private var theme: ThemeManager { ThemeManager.shared }

    /// Langues pour lesquelles une traduction vient d'être demandée — l'anneau
    /// tourne tant qu'elle n'est pas arrivée dans `story.translations`.
    @State private var translatingLanguages: Set<String> = []

    /// Texte affiché au moment où « Retraduire » a été pressé, par langue.
    ///
    /// Une langue déjà traduite garde son aperçu : l'attente ne pouvait donc pas
    /// se déduire de « pas encore de traduction », et le bouton « Retraduire »
    /// ne donnait aucun signe de vie. On mémorise le texte de départ et on
    /// affiche l'anneau tant qu'il n'a pas changé — la nouvelle traduction
    /// arrive par socket (`post:translation-updated`), donc l'anneau s'éteint de
    /// lui-même à l'instant où le texte bascule. Aucun drapeau à éteindre à la
    /// main, aucun anneau orphelin si l'événement se perd (cf. le garde-fou de
    /// `retranslateExpiry`).
    @State private var retranslateBaseline: [String: String] = [:]

    /// Une retraduction peut rendre un texte IDENTIQUE — le modèle est
    /// déterministe. La comparaison seule laisserait alors l'anneau tourner sans
    /// fin. Ce garde-fou le coupe au bout d'un délai raisonnable.
    private static let retranslateTimeout: Duration = .seconds(20)

    /// Traductions prêtes, dérivées EN DIRECT de la story (le reader re-rend la
    /// feuille quand la story se met à jour par socket) : `code → contenu`.
    private var translations: [String: String] {
        Dictionary(
            (story.translations ?? []).map { ($0.language.lowercased(), $0.content) },
            uniquingKeysWith: { first, _ in first }
        )
    }

    /// Contenu de la LANGUE COURANTE : sa traduction si disponible, sinon le
    /// texte source de la story.
    private var currentContent: String? {
        if let code = activeLanguageCode?.lowercased(), let translated = translations[code] {
            return translated
        }
        return story.content
    }

    // MARK: - Feuille redimensionnable

    /// Hauteur choisie par l'utilisateur au grabber, comme la feuille des
    /// réactions (`EmojiFullPickerSheet`) : la liste des langues est longue et
    /// le contenu original peut l'être aussi, si bien qu'une hauteur figée
    /// obligeait à scroller dans une lucarne. Tirer vers le haut agrandit,
    /// vers le bas réduit puis ferme.
    @State private var sheetHeight: CGFloat = 460
    @State private var dragOffset: CGFloat = 0
    /// Dernière hauteur du conteneur : le geste et les bornes vivent hors du
    /// `GeometryReader`, ils ont besoin de cette valeur pour se cadrer.
    @State private var containerHeight: CGFloat = 460

    private let minHeight: CGFloat = 320

    private func maxHeight(for containerHeight: CGFloat) -> CGFloat {
        min(containerHeight * 0.85, 720)
    }

    private func currentHeight(for containerHeight: CGFloat) -> CGFloat {
        min(max(sheetHeight - dragOffset, minHeight), maxHeight(for: containerHeight))
    }

    /// Même loi que la feuille des réactions : un geste franc vers le bas
    /// replie d'abord à la hauteur minimale, puis ferme ; vers le haut, il
    /// déploie au maximum.
    private var sheetDragGesture: some Gesture {
        DragGesture()
            .onChanged { value in dragOffset = value.translation.height }
            .onEnded { value in
                let dy = value.translation.height
                let velocity = value.predictedEndTranslation.height
                withAnimation(MeeshyMotion.animation(.morph, reduce: reduceMotion)) {
                    if dy > 100 || velocity > 300 {
                        if sheetHeight > minHeight + 50 { sheetHeight = minHeight }
                        else { onDismiss(); return }
                    } else if dy < -80 || velocity < -300 {
                        sheetHeight = maxHeight(for: containerHeight)
                    }
                    dragOffset = 0
                }
            }
    }

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .bottom) {
                // Scrim discret — tap pour fermer (la story reste visible derrière).
                Color.black.opacity(MeeshyOpacity.medium)
                    .ignoresSafeArea()
                    .onTapGesture { onDismiss() }
                    .accessibilityAddTraits(.isButton)
                    .accessibilityLabel(String(localized: "common.close", defaultValue: "Fermer", bundle: .main))
                    .accessibilityAction { onDismiss() }

                panel
                    .frame(height: currentHeight(for: geo.size.height))
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            .onAppear { containerHeight = geo.size.height }
            .adaptiveOnChange(of: geo.size.height) { _, newValue in
                containerHeight = newValue
            }
        }
    }

    private var panel: some View {
        VStack(spacing: 0) {
            // Seule la POIGNÉE tire la feuille (#12646) : posé sur tout le
            // panneau, le glissé volait celui de la liste, qui ne défilait plus.
            handle
                .contentShape(Rectangle())
                .gesture(sheetDragGesture)
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                    currentContentCard
                    Rectangle()
                        .fill(Color.white.opacity(isDark ? 0.06 : 0.04))
                        .frame(height: 0.5)
                    originalRow
                    ForEach(LanguageDisplay.translationPickerLanguages, id: \.code) { lang in
                        languageRow(lang)
                    }
                }
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.bottom, MeeshySpacing.xxl)
            }
        }
        .frame(maxWidth: .infinity)
        .adaptiveGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous)
                .stroke(Color.white.opacity(isDark ? 0.1 : 0.06), lineWidth: MeeshyBorder.hairline)
        )
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous))
        .shadow(color: .black.opacity(MeeshyOpacity.medium), radius: 16, y: 6)
        .padding(.horizontal, MeeshySpacing.sm)
        .accessibilityElement(children: .contain)
    }

    private var handle: some View {
        VStack(spacing: MeeshySpacing.sm) {
            Capsule()
                .fill(theme.textMuted.opacity(0.4))
                .frame(width: 36, height: 4)
                .padding(.top, MeeshySpacing.smPlus)
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "character.book.closed.fill")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(MeeshyColors.indigo400)
                Text(String(localized: "story.language.detail.title",
                            defaultValue: "Langues", bundle: .main))
                    .font(.footnote.weight(.semibold))
                    .foregroundColor(theme.textPrimary)
                Spacer()
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.bottom, MeeshySpacing.xsPlus)
        }
    }

    /// En-tête : le contenu textuel de la langue COURANTE (demande explicite user).
    @ViewBuilder
    private var currentContentCard: some View {
        if let content = currentContent, !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let code = Self.displayCode(for: activeLanguageCode)
            let langColor = Color(hex: LanguageDisplay.colorHex(for: code))
            VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
                HStack(spacing: MeeshySpacing.xsPlus) {
                    Circle().fill(langColor).frame(width: 6, height: 6)
                    Text(StoryLanguageDetailView.languageName(for: code))
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(langColor)
                    Spacer()
                }
                Text(content)
                    .font(.subheadline)
                    .foregroundStyle(theme.textPrimary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(MeeshySpacing.md)
            .padding(.top, MeeshySpacing.xs)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                    .fill(langColor.opacity(isDark ? 0.08 : 0.05))
                    .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                        .stroke(langColor.opacity(MeeshyOpacity.light), lineWidth: MeeshyBorder.hairline))
            )
        }
    }

    /// Entrée « Original » — le seul choix qui n'est pas une langue.
    ///
    /// Directive user 2026-07-27 : plusieurs bouts d'une même story peuvent être
    /// écrits dans des langues différentes ; il faut pouvoir revenir à
    /// l'original QUOI QU'IL ARRIVE. Choisir la langue d'origine de la story ne
    /// le permet pas — un overlay français dans une story marquée `en` possède
    /// une traduction `en` qui serait servie à la place de son texte réel.
    /// Sélectionner « Original » vide la chaîne préférée : chaque overlay
    /// retombe sur son propre texte, dans sa propre langue.
    private var originalRow: some View {
        let isActive = activeLanguageCode == StoryViewerView.originalLanguageOverride
        let accent = theme.textMuted

        return Button {
            onSelectLanguage(StoryViewerView.originalLanguageOverride)
            onDismiss()
        } label: {
            HStack(spacing: MeeshySpacing.smPlus) {
                Image(systemName: "text.quote")
                    .font(.caption.weight(.semibold))
                    .foregroundColor(isActive ? MeeshyColors.indigo400 : accent)
                    .frame(width: 8 + 6)
                Text(String(localized: "story.language.detail.original",
                            defaultValue: "Original", bundle: .main))
                    .font(.footnote.weight(.medium))
                    .foregroundColor(isActive ? MeeshyColors.indigo400 : theme.textPrimary)
                Spacer()
                Text(String(localized: "story.language.detail.original.hint",
                            defaultValue: "Chaque texte dans sa langue", bundle: .main))
                    .font(.caption2)
                    .foregroundColor(theme.textMuted)
                    .lineLimit(1)
                if isActive {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(MeeshyColors.indigo400)
                }
            }
            .padding(.vertical, MeeshySpacing.sm)
            .padding(.horizontal, MeeshySpacing.sm)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                    .fill(isActive ? MeeshyColors.indigo400.opacity(isDark ? 0.08 : 0.05) : Color.clear)
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(String(localized: "story.language.detail.original",
                                        defaultValue: "Original", bundle: .main)))
        .accessibilityAddTraits(isActive ? [.isSelected] : [])
    }

    private func languageRow(_ lang: LanguageDisplay) -> some View {
        let langColor = Color(hex: LanguageDisplay.colorHex(for: lang.code))
        let translated = translations[lang.code.lowercased()]
        let hasTranslation = translated != nil
        let isTranslating = translatingLanguages.contains(lang.code) && !hasTranslation
        let isRetranslating = Self.isRetranslating(
            baseline: retranslateBaseline[lang.code],
            currentText: translated
        )
        let isActive = StoryLanguageQuickBar.isActive(lang.code, active: activeLanguageCode)

        return Button {
            onSelectLanguage(lang.code)
            if hasTranslation {
                onDismiss()
            } else {
                translatingLanguages.insert(lang.code)
                onTranslate(lang.code, false)
            }
        } label: {
            HStack(spacing: MeeshySpacing.smPlus) {
                Circle().fill(langColor).frame(width: 8, height: 8)
                Text(lang.flag).font(.callout)
                Text(lang.name)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(isActive ? langColor : theme.textPrimary)
                Spacer()
                if isTranslating {
                    ProgressView().scaleEffect(0.7).tint(langColor)
                } else if let translated {
                    Text(String(translated.prefix(50)) + (translated.count > 50 ? "…" : ""))
                        .font(.caption2)
                        .foregroundColor(theme.textMuted)
                        .lineLimit(1)
                        .frame(maxWidth: 150, alignment: .trailing)
                    retranslateButton(
                        lang: lang,
                        translated: translated,
                        langColor: langColor,
                        isRetranslating: isRetranslating
                    )
                    Image(systemName: isActive ? "checkmark.circle.fill" : "chevron.forward")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(isActive ? langColor : theme.textMuted.opacity(MeeshyOpacity.strong))
                } else {
                    Text(String(localized: "story.language.detail.translate",
                                defaultValue: "Traduire", bundle: .main))
                        .font(.caption2.weight(.medium))
                        .foregroundColor(langColor)
                        .padding(.horizontal, MeeshySpacing.sm).padding(.vertical, MeeshySpacing.xxs)
                        .background(Capsule().fill(langColor.opacity(MeeshyOpacity.light)))
                }
            }
            .padding(.vertical, MeeshySpacing.sm)
            .padding(.horizontal, MeeshySpacing.sm)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                    .fill(isActive ? langColor.opacity(isDark ? 0.08 : 0.05) : Color.clear)
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(lang.name))
        .accessibilityValue(Text(Self.rowState(hasTranslation: hasTranslation, isTranslating: isTranslating,
                                               isRetranslating: isRetranslating).spokenValue))
        .accessibilityAddTraits(isActive ? [.isSelected] : [])
        // « Retraduire » est un bouton DANS le bouton de la ligne : VoiceOver ne
        // l'atteignait pas. L'action nommée le rend joignable (#25565).
        .accessibilityActions {
            if let translated, !isRetranslating {
                Button(String(localized: "story.language.detail.retranslate", defaultValue: "Retraduire", bundle: .main)) {
                    retranslate(lang, from: translated)
                }
            }
        }
    }

    private func retranslate(_ lang: LanguageDisplay, from translated: String) {
        retranslateBaseline[lang.code] = translated
        onTranslate(lang.code, true)
        let code = lang.code
        Task {
            _ = await cancellableSleep(for: Self.retranslateTimeout)
            retranslateBaseline[code] = nil
        }
    }

    private func retranslateButton(
        lang: LanguageDisplay,
        translated: String,
        langColor: Color,
        isRetranslating: Bool
    ) -> some View {
        Button {
            retranslate(lang, from: translated)
        } label: {
            Group {
                if isRetranslating {
                    ProgressView().scaleEffect(0.6)
                } else {
                    Image(systemName: "arrow.clockwise")
                        .font(.caption2.weight(.medium))
                }
            }
            .foregroundColor(langColor.opacity(MeeshyOpacity.heavy))
            .tint(langColor)
            .frame(width: 26, height: 26)
            .contentShape(Circle())
            .meeshyTapTarget()
            .padding(-MeeshyTapTarget.inset(forVisualSide: 26))
        }
        .disabled(isRetranslating)
        .buttonStyle(.plain)
        .accessibilityLabel(Text(String(localized: "story.language.detail.retranslate",
                                        defaultValue: "Retraduire", bundle: .main)))
    }

    /// Code langue AFFICHABLE de la sélection courante.
    ///
    /// `activeLanguageCode` porte la sentinelle « Original » quand l'utilisateur
    /// a choisi ce mode. Passée telle quelle au résolveur de nom, elle retombe
    /// sur `code.uppercased()` — la feuille aurait affiché
    /// « __MEESHY.ORIGINAL__ » comme nom de langue et dans la pastille du code.
    /// La sentinelle se ramène au code vide, qui EST déjà le cas « Original »
    /// du résolveur.
    nonisolated static func displayCode(for active: String?) -> String {
        guard let active, active != StoryViewerView.originalLanguageOverride else { return "" }
        return active
    }

    /// **L'état d'une ligne se DIT** (#25565) : son nom ne disait que la langue,
    /// et VoiceOver ne savait pas si elle était traduite, à traduire ou en cours.
    nonisolated static func rowState(hasTranslation: Bool, isTranslating: Bool,
                                     isRetranslating: Bool) -> StoryLanguageRowState {
        if isTranslating || isRetranslating { return .translating }
        return hasTranslation ? .translated : .toTranslate
    }

    /// Une retraduction est en vol tant que le texte affiché n'a pas bougé
    /// depuis la demande. Pur, donc testable sans faire tourner la vue.
    nonisolated static func isRetranslating(baseline: String?, currentText: String?) -> Bool {
        guard let baseline else { return false }
        return baseline == currentText
    }

    /// Nom lisible d'une langue (repli sur le code brut si inconnu) — même
    /// résolution que `MessageLanguageDetailView.languageName`.
    static func languageName(for code: String) -> String {
        guard !code.isEmpty else {
            return String(localized: "story.language.detail.original", defaultValue: "Original", bundle: .main)
        }
        return LanguageDisplay.from(code: code)?.name ?? code.uppercased()
    }
}

/// L'état d'une ligne de langue, tel que VoiceOver le lit en valeur.
nonisolated enum StoryLanguageRowState: Equatable {
    case translated
    case toTranslate
    case translating

    var spokenValue: String {
        switch self {
        case .translated:
            return String(localized: "story.language.detail.a11y.state.translated", defaultValue: "Traduit", bundle: .main)
        case .toTranslate:
            return String(localized: "story.language.detail.a11y.state.toTranslate", defaultValue: "À traduire", bundle: .main)
        case .translating:
            return String(localized: "story.language.detail.a11y.state.translating", defaultValue: "Traduction en cours", bundle: .main)
        }
    }
}
