import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Les pièces communes des pages de la vague 2 (#9481)
//
// Le cadre d'une page (l'en-tête qui se réduit de `GamePageScaffold`), l'hôte qui lit la progression CACHE-FIRST et distribue
// le bloc `game`, le choix « qui voit », la barre de progression et les petites lignes que les cartes
// partagent. Chaque écran de la vague 2 est une page POUSSÉE dans la pile (`Route.gamePage`) — jamais
// une feuille : le glissement depuis le bord et l'historique lui reviennent gratuitement.

// MARK: - Le cadre d'une page

struct GamePageShell<Content: View>: View {
    let title: String
    let identifier: String
    @ViewBuilder let content: () -> Content

    /// Le cadre porte le défilement, l'hôte porte le modèle : l'hôte inscrit ici sa relecture (#16425).
    @State private var refresh = GameRefreshRelay()

    var body: some View {
        // L'en-tête dynamique de toutes les pages de Progression (#9564) : grand titre, barre compacte au défilement.
        GamePageScaffold(title: title, identifier: identifier, onRefresh: { [refresh] in await refresh.run() }) {
            VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
                content()
            }
            .environment(\.gameRefreshRelay, refresh)
        }
    }
}

/// TIRER POUR RAFRAÎCHIR une page de la vague 2 (#16425). `.refreshable` se pose sur le défilement, que le cadre tient ;
/// la relecture appartient au modèle, que l'hôte tient PLUS BAS. Le cadre remet donc ce relais à l'hôte par
/// l'environnement, et l'hôte y inscrit sa relecture. Une référence stable, jamais observée : rien ne se re-rend.
@MainActor
final class GameRefreshRelay {
    nonisolated deinit {}

    var action: (@MainActor () async -> Void)?

    func run() async {
        await action?()
    }
}

private struct GameRefreshRelayKey: EnvironmentKey {
    static let defaultValue: GameRefreshRelay? = nil
}

extension EnvironmentValues {
    var gameRefreshRelay: GameRefreshRelay? {
        get { self[GameRefreshRelayKey.self] }
        set { self[GameRefreshRelayKey.self] = newValue }
    }
}

// MARK: - L'hôte : la progression cache-first, le modèle des gestes

/// Monte le modèle de la vague 2 et lit la progression comme l'écran Progression : le cache d'abord, le
/// réseau en silence ; un squelette sur cache VIDE seulement, jamais un spinner sur un cache non vide.
/// Devant un serveur qui ne sert pas le bloc `game`, la page dit que cette partie du jeu n'est pas
/// disponible plutôt que de se peindre à moitié.
struct GameWave2Host<Content: View>: View {
    @StateObject private var model = GameWave2Model()
    /// La place de la page dans le carnet des règles (#18426) : « Comment ça marche », après le contenu.
    private let rules: Route?
    private let content: (GameWave2Model, GameBlock) -> Content

    init(rules: Route? = nil, @ViewBuilder content: @escaping (GameWave2Model, GameBlock) -> Content) {
        self.rules = rules
        self.content = content
    }

    var body: some View {
        GameWave2Frame(model: model, progression: model.progression, rules: rules, content: content)
    }
}

private struct GameWave2Frame<Content: View>: View {
    @ObservedObject var model: GameWave2Model
    @ObservedObject var progression: ProgressionViewModel
    let rules: Route?
    let content: (GameWave2Model, GameBlock) -> Content

    @Environment(\.gameRefreshRelay) private var refresh
    @Environment(\.routerCommands) private var router
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
            if progression.isOffline {
                ProgressionNotice(kind: .offline(hasSnapshot: progression.progress != nil))
            }
            if let message = progression.errorMessage {
                ProgressionNotice(kind: .error(message)) {
                    Task { await progression.load(forceNetwork: true) }
                }
            }
            if let game = progression.game {
                content(model, game)
            } else if progression.showsSkeleton {
                ProgressionSkeleton()
            } else if progression.progress != nil {
                GameNote(text: GameText.unavailable)
                    .padding(MeeshySpacing.lg)
                    .background(RoundedRectangle(cornerRadius: MeeshyRadius.md).fill(theme.backgroundSecondary))
            }
            // Jamais sous un squelette : la porte suit un contenu, comme sur le web.
            if let rules, progression.progress != nil {
                GameRulesDoor(identifier: "game.page.rules", action: { router.push(rules) })
            }
        }
        .onAppear { [weak model] in refresh?.action = { await model?.refresh() } }
        .task { await progression.appear() }
        .task { await model.loadSettings() }
        // Le calendrier des saisons servi (#10232) : chargé à l'ouverture du Jeu, sans rien bloquer.
        .task { await model.loadSeasonSchedule() }
    }
}

// MARK: - Qui voit

/// LE CHOIX DE QUI VOIT (#5738, #9387, #9481) — trois niveaux résolus côté serveur : tout le monde, mes
/// amis, moi seul. PENDANT L'ENREGISTREMENT le choix est SUSPENDU sans être désactivé : la pastille que le
/// doigt vient de choisir garde le focus de VoiceOver. Hors ligne, il est désactivé pour de bon.
///
/// Il ne décide rien : il pose le niveau choisi, que le geste (optimiste, avec retour arrière) envoie. Le
/// serveur reste maître — il plafonne (« caché de la recherche » ne dépasse pas « amis ») et répond avec la
/// valeur EFFECTIVE, que l'écran relit.
struct GameVisibilityPickerView: View {
    let legend: String
    let value: ShowcaseVisibility
    let disabled: Bool
    var busy = false
    let onChange: (ShowcaseVisibility) -> Void

    private var theme: ThemeManager { ThemeManager.shared }
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
            Text(legend)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(theme.textPrimary)
            // Trois pastilles côte à côte ; aux grandes tailles de texte (au-delà de XL), elles passent l'une sous
            // l'autre plutôt que de tronquer leur nom. Le choix se fait sur la TAILLE DU TEXTE, pas par `ViewThatFits` :
            // sous iOS 26 il mesure ses candidats sur le rendu asynchrone, où la fermeture d'un `ForEach` trappe à
            // l'isolation du main actor (#9135, #9456).
            if typeSize > .xLarge {
                VStack(alignment: .leading, spacing: MeeshySpacing.sm) { pills }
            } else {
                HStack(spacing: MeeshySpacing.sm) { pills }
            }
        }
        .accessibilityElement(children: .contain)
    }

    private var pills: some View {
        ForEach(ShowcaseVisibility.allCases, id: \.self) { level in
            pill(level)
        }
    }

    private func pill(_ level: ShowcaseVisibility) -> some View {
        let selected = level == value
        return Button {
            guard !busy, !selected else { return }
            HapticFeedback.light()
            onChange(level)
        } label: {
            Text(GameText.visibilityLabel(level))
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(selected ? MeeshyColors.brandPrimary : theme.textPrimary)
                .padding(.horizontal, MeeshySpacing.md)
                .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
                .background(
                    Capsule().fill(selected ? MeeshyColors.brandPrimary.opacity(MeeshyOpacity.light) : theme.textMuted.opacity(MeeshyOpacity.subtle))
                )
                .overlay(Capsule().stroke(selected ? MeeshyColors.brandPrimary : Color.clear, lineWidth: MeeshyBorder.regular))
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .opacity(disabled ? 0.6 : 1)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

// MARK: - Barre, légendes, rangées

/// Une barre de progression ; l'information est dite par le TEXTE voisin, la barre est un renfort.
struct GameProgressBar: View {
    let value: Double
    let tint: Color
    let label: String

    var body: some View {
        ProgressionBar(progress: value, tint: tint, label: label)
    }
}

/// « Hors ligne : ce geste reprendra avec la connexion. » — dit sous un contrôle qui se tait hors ligne.
struct GameOfflineNote: View {
    let online: Bool

    var body: some View {
        if !online {
            GameNote(text: GameText.offlineAction)
        }
    }
}

/// Un bouton discret (texte seul), pour les gestes secondaires : quitter, annuler, rouvrir.
struct GameQuietButton: View {
    let title: String
    var destructive = false
    var disabled = false
    let identifier: String
    let action: () -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        Button {
            HapticFeedback.light()
            action()
        } label: {
            Text(title)
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                .foregroundStyle(destructive ? MeeshyColors.error : MeeshyColors.brandPrimary)
                .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget, alignment: .leading)
        }
        .buttonStyle(.plain)
        .disabled(disabled)
        .opacity(disabled ? 0.6 : 1)
        .accessibilityIdentifier(identifier)
    }
}

/// Un interrupteur nommé, d'au moins 44 pt de haut.
struct GameSwitchRow: View {
    let label: String
    let isOn: Bool
    var disabled = false
    /// Ce que lit le lecteur d'écran quand le libellé court ne se comprend pas hors de sa carte (« Me retirer »).
    var spokenLabel: String?
    let identifier: String
    let onChange: (Bool) -> Void

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        Toggle(isOn: Binding(get: { isOn }, set: { onChange($0) })) {
            Text(label)
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                .foregroundStyle(theme.textPrimary)
                .accessibilityLabel(spokenLabel ?? label)
        }
        .tint(MeeshyColors.brandPrimary)
        .frame(minHeight: MeeshyControlSize.tapTarget)
        .disabled(disabled)
        .accessibilityIdentifier(identifier)
    }
}

// MARK: - L'aiguilleur des pages

/// La page que `Route.gamePage` pousse.
struct GamePageView: View {
    let page: GamePage
    var focus: GamePageFocus? = nil

    var body: some View {
        switch page {
        case .league: GameLeaguePage(focus: focus)
        case .season: GameSeasonPage(focus: focus)
        case .showcase: GameShowcasePage()
        case .atlas: GameAtlasPage()
        case .prestige: GamePrestigePage()
        case .settings: GameSettingsPage()
        }
    }
}
