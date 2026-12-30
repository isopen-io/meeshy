import SwiftUI
import MeeshySDK

// MARK: - UserProfileSheet — l'en-tête (#19410)
//
// Planches `Autre-Vitrine`, `Autre-Publications`, `Autre-Commun`, `Autre-Actions`, `Etat-HorsLigne` : l'en-tête est
// fait du kit (loi 12). K28 `MeeshyCollapsingHero` replie bannière, avatar et nom dans sa barre de verre — mini-avatar,
// nom, pilule de relation — ; sans photo ni décor, la bannière est K27 `MeeshyLivingBanner`. Les valeurs vivent dans
// `ProfileHeroPlan`.

extension UserProfileSheet {

    // MARK: - Le défilement sous le héros

    /// Ce qui défile, sous le héros épinglé : il vit DANS le défilement (le doigt posé sur la bannière fait défiler)
    /// et se contre-décale pour rester en haut, pendant que K28 se replie. La voix est lue une fois, pour le héros et
    /// pour le haut de ce qui défile, qui descend avec le nom tant que sa légende se pose.
    func heroScrollView<Content: View>(_ content: Content) -> some View {
        ProfileHeroVoiceReader(voice: heroVoice, userId: heroVoiceUserId) { voiceState in
            heroScrollView(content, voiceState: voiceState)
        }
    }

    private func heroScrollView<Content: View>(_ content: Content, voiceState: ProfileHeroVoiceState) -> some View {
        ScrollView(showsIndicators: false) {
            LazyVStack(spacing: 0, pinnedViews: [.sectionHeaders]) {
                Color.clear.frame(height: CGFloat(ProfileHeroPlan.contentTop(voiceState: voiceState)))
                heroDetails
                content
            }
            // Le haut de ce qui défile, lu dans l'espace du défilement : son minY vaut −contentOffset (iOS 16–17 ;
            // iOS 18 passe par `trackScrollContentOffset`). Tiré vers le bas, il est positif : seule la bannière s'étire.
            .background(alignment: .top) {
                GeometryReader { geo in
                    Color.clear.preference(
                        key: ScrollOffsetPreferenceKey.self,
                        value: geo.frame(in: .named("profileScroll")).minY
                    )
                }
            }
            .overlay(alignment: .top) {
                ScrollOffsetReader(relay: scrollRelay) { offset in
                    profileHero(progress: ProfileHeroPlan.progress(scrollOffset: Double(offset), topInset: heroTopInset),
                                voiceState: voiceState)
                        .offset(y: -offset)
                }
            }
        }
        .coordinateSpace(name: "profileScroll")
        .onPreferenceChange(ScrollOffsetPreferenceKey.self) { scrollRelay.offset = $0 }
        .trackScrollContentOffset { scrollRelay.offset = -$0 }
        .background(theme.backgroundPrimary)
        .ignoresSafeArea(edges: .top)
        .background { statusBarReader }
    }

    /// Le haut des commandes du héros (#19854) : en plein écran, sous la barre système ; en feuille, `topInset`.
    var heroTopInset: Double {
        ProfileHeroPlan.topInset(statusBar: presentationStyle == .cover ? heroStatusBar : 0)
    }

    /// Lit la barre système sous la fiche, hors du défilement qui l'ignore.
    private var statusBarReader: some View {
        GeometryReader { proxy in
            Color.clear.adaptiveOnChange(of: Double(proxy.safeAreaInsets.top), initial: true) { _, top in
                heroStatusBar = top
            }
        }
    }

    // MARK: - Le héros (K28)

    /// La personne dont la voix vit autour de l'avatar : un autre que moi, connu, quand l'app fournit la voix.
    var heroVoiceUserId: String? {
        guard heroVoice != nil, !isCurrentUser, let userId = resolvedUserId, !userId.isEmpty else { return nil }
        return userId
    }

    private func profileHero(progress: Double, voiceState: ProfileHeroVoiceState) -> some View {
        MeeshyCollapsingHero(
            progress: progress,
            title: displayUser.resolvedDisplayName,
            subtitle: ProfileHandleLine.text(
                username: displayUser.username, memberSince: displayUser.createdAt,
                locale: Locale(identifier: Bundle.main.preferredLocalizations.first ?? "fr"),
                inBar: ProfileHeroPlan.barShowsRelation(progress: progress, topInset: heroTopInset)),
            alignment: .leading,
            expandedHeight: ProfileHeroPlan.expandedHeight,
            collapsedHeight: ProfileHeroPlan.collapsedHeight(topInset: heroTopInset),
            topInset: heroTopInset,
            isLoading: phase == .skeleton,
            keepsBannerInBar: true,
            avatarSpill: Double(AvatarBadgeLayout.decoratedSpill(
                shownAvatarRing, footprint: CGFloat(MeeshyCollapsingHeroRecipe.avatarExpanded))),
            avatarCaption: ProfileHeroPlan.voiceTitleDrop(voiceState),
            banner: { heroBanner(progress: progress) },
            leading: { heroCloseButton },
            trailing: { heroTrailing(progress: progress) },
            avatar: { size in heroAvatar(size: size, voiceState: voiceState) }
        )
        .environment(\.avatarListeningSuppressed, voiceState.isActive)
    }

    /// « Retour » (‹) en plein écran, « Fermer » (⌄) en feuille : un bouton de verre du kit (K02) ; la feuille joue son
    /// propre retour haptique.
    var heroCloseButton: some View {
        MeeshyGlassButton(
            systemImage: presentationStyle.leadingSymbol,
            label: presentationStyle == .cover
                ? String(localized: "common.back", defaultValue: "Retour", bundle: .module)
                : String(localized: "common.close", defaultValue: "Fermer", bundle: .module),
            hint: String(localized: "profile.close.a11y", defaultValue: "Ferme le profil", bundle: .module),
            haptic: .none,
            action: { closeSheet() }
        )
    }

    /// La pilule de relation rejoint la barre repliée, une fois la barre maîtresse de l'identité. Je l'ai bloqué : la
    /// barre dit « Bloqué » (planche `Etat-Bloque`), une pastille du kit (K41) en sens erreur.
    @ViewBuilder
    func heroTrailing(progress: Double) -> some View {
        if phase == .blockedByMe {
            MeeshyBadge(.label(ProfileStatesCopy.blockedChip), leading: .systemImage("nosign"), surface: .glass,
                        kind: .err, size: .s28)
                .accessibilityIdentifier("profile.header.blocked")
        } else if ProfileHeroPlan.barShowsRelation(progress: progress, topInset: heroTopInset) {
            relationPillSlot
        }
    }

    /// Bloqué dans un sens ou l'autre : l'identité se grise (planche `Etat-Bloque`).
    var isIdentityMuted: Bool {
        ProfileHeroPlan.isIdentityMuted(isBlocked: isBlocked, isBlockedByTarget: isBlockedByTarget)
    }

    // MARK: - Banner

    func heroBanner(progress: Double) -> some View {
        heroBannerPaint(progress: progress)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .overlay {
                // #10935 — le cadre équipé se pose PAR-DESSUS la photo ou le fond, centre transparent ; il ne reçoit pas le doigt.
                if let frame = shownBannerFrame {
                    BannerFrameView(design: frame)
                        .equatable()
                        .allowsHitTesting(false)
                }
            }
    }

    @ViewBuilder
    func heroBannerPaint(progress: Double) -> some View {
        switch ProfileHeroPlan.banner(shownBannerPaint, isMuted: isIdentityMuted) {
        case .design(let design):
            // #10632, #10933 — la bannière de design ne se peint qu'en l'absence de photo ; décorative, rien ne s'ouvre.
            BannerDesignView(design: design, isDark: theme.mode.isDark, accentHex: profileAccent)
                .frame(height: CGFloat(ProfileHeroPlan.bannerHeight(progress: progress)))
                .allowsHitTesting(false)
        case .photo(let bannerURL):
            // CachedAsyncImage (DiskCacheStore persistant) : téléchargée une fois par installation. Échec silencieux
            // (D2, no-retry-on-avatars) : la bannière vivante prend sa place, sans bouton « Réessayer ».
            CachedAsyncImage(url: bannerURL, showsStatusOverlays: false) {
                livingBanner(isMuted: false, progress: progress)
            }
            .scaledToFill()
            .frame(height: CGFloat(ProfileHeroPlan.bannerHeight(progress: progress)))
            .frame(maxWidth: .infinity)
            .clipped()
            .contentShape(Rectangle())
            .onTapGesture {
                openFullscreenImage(url: bannerURL, fallback: displayUser.resolvedDisplayName)
            }
        case .living(let isMuted):
            livingBanner(isMuted: isMuted, progress: progress)
        }
    }

    /// Sans photo ni décor : la bannière vivante du kit (K27), éteinte quand il m'a bloqué ; décorative.
    func livingBanner(isMuted: Bool, progress: Double) -> some View {
        MeeshyLivingBanner(tint: Color(hex: isMuted ? MeeshyColors.blockedNeutralHex : resolvedAccent),
                           height: ProfileHeroPlan.bannerHeight(progress: progress),
                           isMuted: isMuted)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }

    /// L'adresse de la photo de bannière, quand il y en a une à ouvrir : K28 tait sa bannière au lecteur d'écran,
    /// l'avatar offre donc l'action.
    var bannerPhotoURL: String? {
        if case .photo(let url) = ProfileHeroPlan.banner(shownBannerPaint, isMuted: isIdentityMuted) {
            return url
        }
        return nil
    }

    /// Ce que la bannière peint (#10933) : la photo gagne toujours, le design équipé ne vient qu'à son défaut.
    var shownBannerPaint: ProfileBannerPaint {
        ProfileDecorResolver.bannerPaint(photo: displayUser.bannerURL, decor: isIdentityMuted ? nil : displayUser.profileDecor?.banner)
    }

    /// Le cadre de bannière équipé (#10935) ; `nil` ⇒ la bannière d'avant. Masqué comme le reste du décor.
    var shownBannerFrame: BannerFrameDesign? {
        isIdentityMuted ? nil : ProfileDecorResolver.bannerFrame(displayUser.profileDecor?.bannerFrame)
    }

    /// Le contour d'avatar équipé ; `nil` ⇒ avatar nu, comme avant.
    var shownAvatarRing: AvatarRingDesign? {
        isIdentityMuted ? nil : ProfileDecorResolver.ring(displayUser.profileDecor?.avatarRing)
    }

    // MARK: - Identity

    /// Sous la ligne du pseudo : l'heure qu'il est chez la personne puis sa ville déclarée (#24850), puis sa bio et ses
    /// puces (planche `Autre-Vitrine`). Le cercle commun n'y est pas : l'avatar le porte et la barre repliée le reprend.
    /// Rien de servi ⇒ la ligne s'en passe ; grisée (bloqué), l'identité ne dit rien de plus.
    var heroDetails: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            if !isIdentityMuted {
                heroStatusLine
                ProfileIdentityChips(user: displayUser)
                    .padding(.top, MeeshySpacing.xs)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, MeeshySpacing.xl)
    }

    /// « Vu il y a 5 min », le même état que le point de l'avatar (#19853), posé après l'heure chez la personne.
    var heroSeenText: String? {
        ProfileHeroPlan.presenceLine(state: ProfileHeroPlan.presence(resolvedPresence, isMuted: isIdentityMuted),
                                     lastActiveAt: displayUser.lastActiveAt)
            .map { ProfileHeroPlan.seenText($0, now: Date()) }
    }

    /// L'heure chez la personne, juste sous la ligne du pseudo, puis depuis quand on l'a vue, puis sa ville déclarée.
    @ViewBuilder
    var heroStatusLine: some View {
        let seen = heroSeenText
        if displayUser.timezone != nil || seen != nil || displayUser.city != nil {
            HStack(spacing: MeeshySpacing.xs) {
                if let timezone = displayUser.timezone {
                    TimelineView(.everyMinute) { context in
                        Label(ProfileVitrineCopy.localTime(timezone: timezone, name: displayUser.resolvedDisplayName,
                                                           now: context.date), systemImage: "clock")
                            .lineLimit(1)
                            .accessibilityIdentifier("profile.header.localTime")
                    }
                }
                if let seen {
                    if displayUser.timezone != nil {
                        Text(verbatim: "·").accessibilityHidden(true)
                    }
                    Text(verbatim: seen)
                        .lineLimit(1)
                        .accessibilityIdentifier("profile.header.seen")
                }
                if let city = displayUser.city {
                    if displayUser.timezone != nil || seen != nil {
                        Text(verbatim: "·").accessibilityHidden(true)
                    }
                    Image(meeshySymbol: MeeshySymbol.pin)
                        .accessibilityHidden(true)
                    Text(verbatim: city)
                        .lineLimit(1)
                        .accessibilityIdentifier("profile.header.city")
                }
            }
            .foregroundStyle(theme.textSecondary)
            .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
            .accessibilityElement(children: .combine)
        }
    }

    /// La pilule de relation de l'app (loi 3) : le cercle commun, DIT. « Notre cercle » s'ouvre à la pastille de cercle
    /// de l'avatar : la pilule ne double plus ce geste.
    @ViewBuilder
    var relationPillSlot: some View {
        if RelationFace.showsRelationPill(isCurrentUser: isCurrentUser, isBlocked: isBlocked || isBlockedByTarget),
           let relationPill, let userId = resolvedUserId, !userId.isEmpty {
            relationPill.build(userId, displayUser.resolvedDisplayName, $relationStanding)
        }
    }

    /// Une photo à ouvrir en plein écran — sans elle, toucher l'avatar à initiales n'ouvre rien (#10093).
    var hasAvatarPhoto: Bool {
        ProfileFullscreenImage.opening(shownAvatarURL, fallbackText: "") != nil
    }

    /// Grisée (bloqué), l'identité garde ses initiales : aucune photo ne se peint ni ne s'ouvre.
    var shownAvatarURL: String? {
        isIdentityMuted ? nil : displayUser.avatarURL
    }

    /// L'avatar du héros, à la taille que K28 lui donne : grand sous la bannière, mini dans la barre repliée. L'anneau
    /// de story ne tient que sur le grand. Toucher ouvre ses stories non vues, sinon sa photo ; l'appui long offre les
    /// deux (#24679, `ProfileHeroAvatarGestures`). Une voix en cours vit derrière lui (#20531), sa légende sous le grand.
    func heroAvatar(size: CGFloat, voiceState: ProfileHeroVoiceState) -> some View {
        AvatarPersonSceneReader { scene in heroAvatar(size: size, voiceState: voiceState, scene: scene) }
    }

    /// Écrire s'offre sur la fiche d'un autre qu'aucun de nous n'a bloqué, comme la rangée d'actions.
    private var heroOffersWrite: Bool {
        !isCurrentUser && !isInteractionDisabled && resolvedUserId?.isEmpty == false
    }

    private func heroAvatar(size: CGFloat, voiceState: ProfileHeroVoiceState, scene: AvatarPersonScene) -> some View {
        let avatarName = displayUser.resolvedDisplayName
        let showRing = !isIdentityMuted
        // App câblée → état réel (pas d'anneau sans story active) ; legacy (nil) → anneau décoratif historique.
        let ringState = ProfileHeroPlan.storyRing(showRing ? (storyRingState ?? .read) : .none, avatarSize: Double(size))
        let context = AvatarContext.custom(size)
        let storyRingSize: CGFloat? = ringState == .none ? nil : context.ringSize
        let gestures = ProfileHeroAvatarGestures.resolve(hasPhoto: hasAvatarPhoto, ring: ringState,
                                                         hasStoryAction: onViewStory != nil, isMuted: isIdentityMuted,
                                                         canWrite: heroOffersWrite, scene: scene, userId: resolvedUserId)

        // Le cadre équipé se peint DANS l'avatar (#22622), à sa taille normalisée (#19988) ; ses badges se posent hors
        // de lui, à leur taille (#20532) ; le nom descend de ce que l'ensemble peint sous l'avatar (#19925).
        return MeeshyLivePresence { MeeshyAvatar(
            name: avatarName,
            context: context,
            accentColor: isIdentityMuted ? MeeshyColors.blockedNeutralHex : profileAccent,
            avatarURL: shownAvatarURL,
            storyState: ringState,
            moodEmoji: shownMoodEmoji,
            presenceState: ProfileHeroPlan.presence(resolvedPresence, isMuted: isIdentityMuted),
            ring: isIdentityMuted ? nil : displayUser.profileDecor?.avatarRing,
            circleUserId: isIdentityMuted || isCurrentUser ? nil : resolvedUserId,
            onTap: gestures.tap.map { gesture in { performHeroAvatarGesture(gesture, name: avatarName) } },
            onMoodTap: shownMoodEmoji == nil ? nil : onMoodTap,
            contextMenuItems: heroAvatarMenu(gestures.menu, name: avatarName)
        ) }
        .background { heroVoiceHalo(size: size, storyRingSize: storyRingSize, voiceState: voiceState) }
        .overlay(alignment: .bottom) { heroVoiceCaption(size: size, voiceState: voiceState) }
        .overlay(alignment: .bottomLeading) {
            ProfileHeroSignals(userId: isIdentityMuted || isCurrentUser ? nil : resolvedUserId, avatarSize: size,
                               tint: accentTint)
        }
        // La batterie se pose dans le coin haut, côté début, de l'EMPREINTE (`avatarBadge(in: .topLeading`).
        .overlay {
            ProfileHeroBatteryBadge(userId: isIdentityMuted || isCurrentUser ? nil : resolvedUserId, avatarSize: size,
                                    ring: shownAvatarRing)
        }
        .bounceOnAppear()
        // Le toucher est celui de l'avatar (action par défaut de VoiceOver) ; chaque entrée de l'appui long reste une
        // action nommée.
        .accessibilityHint(gestures.tap?.hint ?? "")
        .accessibilityActions {
            ForEach(gestures.menu, id: \.self) { gesture in
                Button(gesture.label) { performHeroAvatarGesture(gesture, name: avatarName) }
            }
            if let bannerURL = bannerPhotoURL {
                Button(String(localized: "profile.banner.label", defaultValue: "Bannière de profil", bundle: .module)) {
                    openFullscreenImage(url: bannerURL, fallback: avatarName)
                }
            }
        }
    }

    /// Ouvre ce que le geste désigne : ses stories (l'app choisit laquelle), sa photo en plein écran, ou la
    /// conversation avec elle.
    private func performHeroAvatarGesture(_ gesture: ProfileHeroAvatarGesture, name: String) {
        switch gesture {
        case .story: onViewStory?()
        case .photo: openFullscreenImage(url: shownAvatarURL, fallback: name)
        case .write: openConversation()
        }
    }

    /// L'appui long de l'avatar : les entrées de la règle, sans « Voir le profil » ; aucune entrée ⇒ aucun menu.
    private func heroAvatarMenu(_ menu: [ProfileHeroAvatarGesture], name: String) -> [AvatarContextMenuItem]? {
        guard !menu.isEmpty else { return nil }
        return menu.map { gesture in
            AvatarContextMenuItem(label: gesture.label, icon: gesture.systemImage) {
                performHeroAvatarGesture(gesture, name: name)
            }
        }
    }

    /// La voix derrière l'avatar ET son cadre, du bord de ce qu'il peint jusqu'à 35 % de son rayon au-delà.
    @ViewBuilder
    private func heroVoiceHalo(size: CGFloat, storyRingSize: CGFloat?, voiceState: ProfileHeroVoiceState) -> some View {
        if let heroVoice, let userId = heroVoiceUserId {
            let halo = ProfileHeroPlan.voiceHalo(avatarSize: size, ring: shownAvatarRing, storyRingSize: storyRingSize)
            ProfileHeroVoiceHalo(voice: heroVoice, userId: userId, isActive: voiceState.isActive,
                                 baseRadius: halo.baseRadius, maxAmplitude: halo.maxAmplitude)
        }
    }

    @ViewBuilder
    private func heroVoiceCaption(size: CGFloat, voiceState: ProfileHeroVoiceState) -> some View {
        if let heroVoice, let userId = heroVoiceUserId {
            ProfileHeroVoiceCaption(voice: heroVoice, userId: userId, isShown: voiceState.showsCaption,
                                    avatarSize: size, avatarSpill: AvatarBadgeLayout.decoratedSpill(shownAvatarRing, footprint: size))
        }
    }

    /// L'humeur peinte sur l'avatar — le grand en-tête ET la barre compacte
    /// (#10529) : celle que l'app remet, sauf si la cible m'a bloqué. Une
    /// chaîne vide n'est pas une humeur.
    public nonisolated static func shownMood(_ emoji: String?, isBlockedByTarget: Bool) -> String? {
        guard !isBlockedByTarget, let emoji, !emoji.isEmpty else { return nil }
        return emoji
    }

    var shownMoodEmoji: String? {
        Self.shownMood(moodEmoji, isBlockedByTarget: isIdentityMuted)
    }

    /// Présence affichée sur l'avatar (grand header + barre compacte).
    /// Priorité au `presenceProvider` injecté par l'app — même source temps
    /// réel que la liste de conversations — puis fallback sur le snapshot
    /// REST `isOnline` + `lastActiveAt` du profil chargé quand l'utilisateur
    /// n'est pas suivi (provider absent ou retour `nil`).
    var resolvedPresence: PresenceState {
        if let presenceProvider,
           let userId = resolvedUserId, !userId.isEmpty,
           let live = presenceProvider(userId) {
            return live
        }
        return UserPresence(
            isOnline: displayUser.isOnline ?? false,
            lastActiveAt: displayUser.lastActiveAt
        ).state
    }
}
