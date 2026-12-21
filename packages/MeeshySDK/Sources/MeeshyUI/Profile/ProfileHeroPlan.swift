import Foundation
import MeeshySDK

/// Ce que peint la bannière du héros de la fiche d'un autre (#19410) : sa photo, son design équipé, ou la bannière
/// vivante du kit (K27), éteinte quand il m'a bloqué.
public nonisolated enum ProfileHeroBanner: Equatable, Sendable {
    case photo(String)
    case design(AppearanceDesign)
    case living(isMuted: Bool)
}

/// **Le héros de la fiche d'un autre en VALEURS** (#19410, planches `Autre-Vitrine`, `Autre-Publications`,
/// `Autre-Commun`, `Autre-Actions`, `Etat-HorsLigne`) : l'en-tête est K28 `MeeshyCollapsingHero`, et un seul nombre,
/// l'avancée du doigt, mène son repli. Une feuille n'a pas de barre d'état au-dessus d'elle : ses commandes se posent
/// à `topInset`, et la barre repliée les tient.
public nonisolated enum ProfileHeroPlan {
    public static let topInset: Double = 12
    /// Le héros déplié : la hauteur que la loi des bannières donne à la surface `hero`, fixe — celle de K28 (#22624).
    public static let expandedHeight: Double = Double(EntityBannerLayout.maxHeight(.hero))
    public static let collapsedHeight: Double = topInset + MeeshyCollapsingHeroRecipe.controlTarget + 12
    /// Où commence ce qui défile : sous l'identité du héros déplié, qui déborde de la bannière.
    public static let contentTop: Double = expandedHeight + MeeshyCollapsingHeroRecipe.identityOverflow
    /// En deçà, l'avatar est celui de la barre : l'anneau de story n'y tient plus.
    public static let storyRingMinimumAvatar: Double = 56

    /// L'avancée du repli : le décalage signé du défilement (négatif quand on descend) ramené à K28. Tirée vers le
    /// bas, elle est négative et seule la bannière s'étire.
    public static func progress(scrollOffset: Double) -> Double {
        progress(scrollOffset: scrollOffset, topInset: topInset)
    }

    /// Le même repli, la barre repliée mesurée depuis `topInset` (#19854).
    public static func progress(scrollOffset: Double, topInset: Double) -> Double {
        guard scrollOffset.isFinite else { return 0 }
        return MeeshyCollapsingHeroRecipe.progress(offset: -scrollOffset, expandedHeight: expandedHeight,
                                                   collapsedHeight: collapsedHeight(topInset: topInset))
    }

    /// Le haut des commandes (#19854) : une feuille n'a pas de barre d'état au-dessus d'elle (`topInset`) ; en plein
    /// écran, la barre système l'est — les commandes se posent sous elle, jamais dedans.
    public static func topInset(statusBar: Double) -> Double {
        statusBar.isFinite && statusBar > 0 ? statusBar + 4 : topInset
    }

    /// La barre repliée tient les commandes posées à `topInset`, et une marge dessous.
    public static func collapsedHeight(topInset: Double) -> Double {
        topInset + MeeshyCollapsingHeroRecipe.controlTarget + 12
    }

    /// La pilule de relation rejoint la barre quand la barre porte l'identité, jamais avant (une seule identité).
    public static func barShowsRelation(progress: Double, topInset: Double = topInset) -> Bool {
        MeeshyCollapsingHeroRecipe.resolve(progress: progress, expandedHeight: expandedHeight,
                                           collapsedHeight: collapsedHeight(topInset: topInset)).barOwnsIdentity
    }

    public static func banner(_ paint: ProfileBannerPaint, isBlockedByTarget: Bool) -> ProfileHeroBanner {
        switch paint {
        case .photo(let url): return .photo(url)
        case .design(let design): return .design(design)
        case .plain: return .living(isMuted: isBlockedByTarget)
        }
    }

    /// Bloqué dans un sens ou l'autre (planche `Etat-Bloque`, loi 9) : l'identité se grise — bannière éteinte, avatar
    /// aux initiales grises, ni contour, ni humeur, ni présence, ni ligne de statut.
    public static func isIdentityMuted(isBlocked: Bool, isBlockedByTarget: Bool) -> Bool {
        isBlocked || isBlockedByTarget
    }

    /// La bannière d'une identité grisée est la bannière vivante éteinte : ni photo, ni décor.
    public static func banner(_ paint: ProfileBannerPaint, isMuted: Bool) -> ProfileHeroBanner {
        isMuted ? .living(isMuted: true) : banner(paint, isBlockedByTarget: false)
    }

    /// La présence peinte sur l'avatar : aucune sur une identité grisée.
    public static func presence(_ state: PresenceState, isMuted: Bool) -> PresenceState? {
        isMuted ? nil : state
    }

    /// Ce que dit le texte de présence de la fiche (#19853) : le même état que le point de l'avatar. Vert ⇒ « En ligne »,
    /// quelle que soit la date d'activité servie ; sinon la date, teintée de cet état ; rien sans état ni date.
    public enum PresenceLine: Equatable, Sendable {
        case online
        case seen(Date, PresenceState)
    }

    public static func presenceLine(state: PresenceState?, lastActiveAt: Date?) -> PresenceLine? {
        guard let state else { return nil }
        if state == .online { return .online }
        return lastActiveAt.map { .seen($0, state) }
    }

    /// Le texte de cette présence, posé après l'ancienneté sur la ligne du pseudo (#24850).
    public static func seenText(_ line: PresenceLine, now: Date) -> String {
        switch line {
        case .online: return RelativeTimeFormatter.lastSeenString(for: now, now: now)
        case let .seen(date, _): return RelativeTimeFormatter.lastSeenString(for: date, now: now)
        }
    }

    public static func storyRing(_ state: StoryRingState, avatarSize: Double) -> StoryRingState {
        avatarSize >= storyRingMinimumAvatar ? state : .none
    }

    /// La hauteur à donner à la bannière peinte : celle du héros déplié, plus ce que le doigt tire vers le bas, pour
    /// que l'étirement de K28 ne découvre jamais le fond.
    public static func bannerHeight(progress: Double) -> Double {
        expandedHeight + MeeshyCollapsingHeroRecipe.resolve(progress: progress, expandedHeight: expandedHeight,
                                                            collapsedHeight: collapsedHeight).bannerStretch
    }

    /// Ce que l'app pose au bas de la bannière (niveau, rang) s'élève au-dessus de l'avatar de K28, qui la chevauche.
    public static let bannerBottomInset: Double = 94
}
