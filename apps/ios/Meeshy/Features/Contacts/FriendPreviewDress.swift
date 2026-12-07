import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - L'en-tête et le bloc Jeu de l'aperçu d'une personne (vue Amis v3, K2–K3, #22739)
//
// K2 : l'en-tête de la carte est la bannière de la personne, avec son cadre, quand elle est servie (une photo, ou un
// décor de bannière que l'appareil sait dessiner) ; sans elle, l'en-tête reste celui de la v2.
// K3 : le bloc Jeu dit le niveau et son palier, la jauge du niveau, le rang et sa division, la Gloire si elle est
// servie. Il se lit comme la bannière d'une fiche : le cache d'abord, la lecture servie ensuite, à l'ouverture de la
// carte seulement — jamais une requête par ligne de liste. « Jeu masqué » le retire ; rien de servi : pas de bloc.
// La Flamme du jeu de la personne ne s'y peint pas : aucun réglage ne permet à sa propriétaire de la montrer (#10093).
// La flamme de la carte reste celle de NOTRE série, sa pastille de la v2.

/// La loi de l'en-tête de la carte.
enum FriendPreviewBanner {
    /// La hauteur de la bannière sur la carte.
    static let height: CGFloat = 92

    /// La bannière est servie : une photo, ou un décor de bannière que l'appareil sait dessiner.
    static func isServed(photo: String?, decor: ServedProfileDecor?) -> Bool {
        ProfileDecorResolver.bannerPaint(photo: photo, decor: decor?.banner) != .plain
    }
}

/// Ce que le bloc Jeu dit, en valeurs.
struct FriendPreviewGameFacts: Equatable {
    /// « Niveau 14 ».
    let level: String
    /// Le palier du niveau, et son médaillon.
    let tier: String
    let tierKey: LevelTierKey
    /// La jauge du niveau, de 0 à 1.
    let progress: Double
    /// « Voix II », « Mythe n° 42 ».
    let rank: String
    /// « ♛ 11 000 » ; `nil` : la Gloire n'est pas servie à ce lecteur.
    let glory: String?
    /// Ce que VoiceOver lit du bloc, d'une traite : ce qu'il montre, rien de plus.
    let spoken: String

    /// `nil` : rien n'est servi du jeu de cette personne, ou le lecteur a masqué le jeu.
    static func make(_ model: GameBannerBadgeModel?, isHidden: Bool) -> FriendPreviewGameFacts? {
        guard !isHidden, let model else { return nil }
        let level = GameText.bannerLevel(level: GameCopy.formatCount(model.level))
        let said: [String?] = [
            level,
            model.levelName,
            model.rankName,
            model.glory.map { GameCopy.gloryAmount(GameCopy.formatCount($0)) }
        ]
        return FriendPreviewGameFacts(
            level: level,
            tier: model.levelName,
            tierKey: model.tier,
            progress: model.levelProgress,
            rank: model.rankName,
            glory: model.gloryText,
            spoken: said.compactMap { $0 }.joined(separator: GameText.bannerSeparator)
        )
    }
}

/// Lit le jeu de la personne — le cache d'abord, la lecture servie ensuite — et pose le bloc sur la carte.
struct FriendPreviewGameBlock: View {
    let userId: String
    /// `nil` : le lecteur de production, créé à l'ouverture de la carte seulement.
    var loader: GameUserGameLoader?

    @ObservedObject private var prefs = GameDevicePrefsStore.current()
    /// Ce qui a été lu, et POUR QUI : le jeu d'une personne ne se peint jamais sous le nom d'une autre.
    @State private var read: Reading?

    private struct Reading: Equatable {
        let userId: String
        let content: GameStandingContent?
    }

    var body: some View {
        let content = read?.userId == userId ? read?.content : nil
        let model = GameBannerBadgeModel.of(content, userId: userId)
        let facts = FriendPreviewGameFacts.make(model, isHidden: prefs.prefs.hidden)
        // Un `ZStack` et son ancre, jamais un `Group` vide : sans enfant, la tâche qui lit ne démarrerait pas (#10093).
        ZStack(alignment: .leading) {
            GameLoadAnchor()
            if let facts, let model {
                FriendPreviewGameView(facts: facts, model: model)
                    .padding(.top, MeeshySpacing.md)
            }
        }
        .task(id: userId) {
            guard !prefs.prefs.hidden else { return }
            let reader = loader ?? GameUserGameLoader()
            let target = userId
            if read?.userId != target {
                let cached = await reader.cached(userId: target)
                guard !Task.isCancelled else { return }
                read = Reading(userId: target, content: cached)
            }
            let fresh = await reader.load(userId: target)
            guard !Task.isCancelled else { return }
            read = Reading(userId: target, content: fresh)
        }
    }
}

/// Le bloc Jeu : à gauche le médaillon du palier, « Niveau N », le palier et la jauge du niveau ; à droite le blason du
/// rang, son nom avec sa division, et la Gloire quand elle est servie. Lu comme une seule phrase.
struct FriendPreviewGameView: View {
    let facts: FriendPreviewGameFacts
    let model: GameBannerBadgeModel

    @ScaledMetric(relativeTo: .subheadline) private var emblemSize: CGFloat = 36

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        HStack(alignment: .top, spacing: MeeshySpacing.md) {
            level
                .frame(maxWidth: .infinity, alignment: .leading)
            rank
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(facts.spoken)
        .accessibilityIdentifier("friends.preview.game")
    }

    private var level: some View {
        HStack(alignment: .top, spacing: MeeshySpacing.sm) {
            TierEmblemView(tier: facts.tierKey, knockout: theme.backgroundPrimary)
                .frame(width: emblemSize, height: emblemSize)
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                title(facts.level)
                caption(facts.tier)
                MeeshyMeter(value: facts.progress, label: facts.level, size: .s5, animatesOnAppear: false)
                    .accessibilityHidden(true)
            }
        }
    }

    private var rank: some View {
        HStack(alignment: .top, spacing: MeeshySpacing.sm) {
            RankBlasonView(rank: model.rank, division5: model.division, level: model.level,
                           mythic: model.mythic, title: nil, figures: nil)
                .frame(width: emblemSize * 1.1, height: emblemSize * 1.1 * 0.93)
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                title(facts.rank)
                if let glory = facts.glory {
                    caption(glory)
                        .monospacedDigit()
                }
            }
        }
    }

    private func title(_ text: String) -> some View {
        Text(verbatim: text)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(theme.textPrimary)
            .lineLimit(2)
            .minimumScaleFactor(0.8)
    }

    private func caption(_ text: String) -> some View {
        Text(verbatim: text)
            .font(.caption.weight(.medium))
            .foregroundStyle(theme.textSecondary)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
    }
}
