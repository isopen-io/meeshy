import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

// MARK: - StoryViewerView header
//
// Extrait de `StoryViewerView+Sidebar.swift` (#4084, vue `2f`) : ce fichier
// portait DEUX vues entières — le rail d'actions et l'en-tête — pour
// 1 368 lignes, bien au-delà du budget de 800–1100. La loi 4 de `BOUCLE.md`
// est nette : « un fichier hors budget se découpe par responsabilité AVANT
// qu'une vue lui ajoute quoi que ce soit ». L'en-tête est une responsabilité
// entière : l'identité de l'auteur, l'heure de publication, l'attribution de
// republication, le crédit du son de fond et le menu d'options.
//
// Ce que la vue `2f` établit, et que cet en-tête porte :
//
// > « Le crédit du son est dans l'en-tête, le muet dans le rail. Le muet reste
// > local à la surface : le couper ici ne coupe rien dans le fil, et l'annonce
// > ne disparaît jamais parce qu'on a coupé le son. »

// MARK: - Le menu « … » de la story, en quelques entrées (#9953)

/// **Une story se quitte par le glissement vers le bas ; « Fermer » est la
/// DERNIÈRE entrée du menu « … »** (porteur, 2026-10-10). Le (X) de l'en-tête
/// a quitté l'écran : le geste ferme déjà, et le menu offre la sortie quand le
/// geste n'est pas disponible (VoiceOver, Switch Control).
///
/// Le même menu pour TOUT lecteur, sa story ou celle d'un autre : la lecture
/// (plein écran, transcription ▸ langue), « Composer », « Enregistrer »,
/// l'action sur la story (signaler, ou supprimer la sienne), puis « Fermer ».
///
/// **Le menu ne double pas le rail** (porteur, #12644). « Envoyer » ouvre la
/// feuille de partage MEESHY, qui porte l'envoi à des personnes, la
/// republication (story, post, réel), le studio et le partage hors de Meeshy ;
/// « Republier » republie en story d'un tap. « Composer » est la republication
/// qui passe par le composer — le type s'y choisit à l'envoi, statut compris.
///
/// **« Envoyer » n'y figure que si le rail ne l'offre pas** (#25565). Depuis
/// #21306, l'entrée du menu ouvrait la même vue d'envoi Meeshy que l'avion en
/// papier du rail : deux chemins visibles vers une même action. Quand le rail
/// porte « Envoyer » (`StoryActionRailPlan.offersSend`), le menu se tait ;
/// « Partager hors de Meeshy » vit dans la vue d'envoi.
nonisolated enum StoryOptionsMenuEntry: Hashable {
    case fullscreen
    case transcript
    /// « Traduire » (#26316) : la feuille de traduction de la story.
    case translate
    /// « Envoyer » (#21306) : la vue d'envoi Meeshy, d'où « Partager » mène
    /// hors de Meeshy.
    case share
    case compose
    /// « Enregistrer » (#22722) : la story rendue avec son
    /// prélude et son générique de fin, puis la feuille du SYSTÈME aussitôt —
    /// Enregistrer la vidéo, Messages, AirDrop… Aucune feuille intermédiaire.
    case save
    /// « Imager » (#13871) : la même vidéo, rangée dans Photos, à la longueur
    /// choisie au-delà d'une minute.
    case imager
    /// « Ajouter au Kernel » (#26059) : le lien de la story, juste après
    /// « Enregistrer » — absent sans Kernel disponible ou avant l'envoi.
    case keepInKernel
    case report
    /// « Vues » (#26973) — la modération lit qui a vu la story d'un autre.
    case viewers
    /// « Visibilité… » (#26974) — la modération resserre l'audience de la story d'un autre.
    case audience
    /// #11151 — la modération retire la story d'un autre, avec un motif.
    case remove
    /// #16541 — l'auteur ou la modération ferme / rouvre les commentaires.
    case commentSettings
    /// #22821 — l'auteur permet, ou non, de garder le rendu de sa story.
    case keepingPermission
    case delete
    /// #15198 — « Supprimer » une story en attente : annuler son envoi par la file.
    case cancelSend
    case close
}

nonisolated struct StoryOptionsMenuPlan: Equatable {
    let sections: [[StoryOptionsMenuEntry]]

    var entries: [StoryOptionsMenuEntry] { sections.flatMap { $0 } }

    /// « Enregistrer » est offert sur toute story (#8823, #22722) : le fichier ne
    /// quitte l'appareil que par le geste de celui qui l'enregistre, et la
    /// feuille Meeshy garde la loi d'audience du lien.
    static func resolve(
        hasStory: Bool,
        isOwnStory: Bool,
        hasAudioTranscript: Bool,
        canCompose: Bool,
        canRemove: Bool = false,
        isPending: Bool = false,
        canToggleComments: Bool = false,
        setsKeeping: Bool = false,
        offersKernel: Bool = false,
        railOffersSend: Bool = false,
        canTranslate: Bool = false,
        offersViewers: Bool = false,
        offersAudience: Bool = false
    ) -> StoryOptionsMenuPlan {
        let reading: [StoryOptionsMenuEntry] = [.fullscreen] + (hasAudioTranscript ? [.transcript] : [])
            + (canTranslate && !isPending ? [.translate] : [])
        guard hasStory else {
            return StoryOptionsMenuPlan(sections: [reading, [.close]])
        }
        guard !isPending else {
            return StoryOptionsMenuPlan(sections: [reading, [.cancelSend], [.close]])
        }
        let saving: [StoryOptionsMenuEntry] = offersKernel ? [.save, .keepInKernel, .imager] : [.save, .imager]
        let sending: [StoryOptionsMenuEntry] = railOffersSend ? [] : [.share]
        let making: [StoryOptionsMenuEntry] = sending + (canCompose ? [.compose] : []) + saving
        let moderation: [StoryOptionsMenuEntry] = isOwnStory ? [.delete]
            : [.report] + (offersViewers ? [.viewers] : []) + (canRemove && offersAudience ? [.audience] : []) + (canRemove ? [.remove] : [])
        let acting = (canToggleComments ? [StoryOptionsMenuEntry.commentSettings] : []) + (setsKeeping ? [.keepingPermission] : []) + moderation
        return StoryOptionsMenuPlan(sections: [reading, making, acting, [.close]])
    }
}

/// **L'heure d'une story en attente est une horloge** (#15198) — celle d'un
/// message en envoi, à la place de l'heure (#14879) : elle n'a pas d'heure
/// de publication, et aucun libellé ne le dit.
nonisolated enum StoryHeaderTime {
    static func subtitle(of story: StoryItem?) -> String? {
        guard !showsPendingClock(for: story) else { return nil }
        return story?.timeAgo
    }

    static func showsPendingClock(for story: StoryItem?) -> Bool {
        story.map { PendingStoryMarker.isPending(storyId: $0.id) } ?? false
    }
}

/// **Ce que le sous-menu « Transcription » offre** (#12646) : les langues où
/// la transcription se LIT, celle que le lecteur sert (la coche), et le choix —
/// la même version que celle de la story, jamais un second état.
struct StoryTranscriptMenu {
    let languages: [TranslationLanguage]
    let servedLanguage: String?
    let select: (String?) -> Void

    func serves(_ language: TranslationLanguage) -> Bool {
        servedLanguage.map { MeeshyUser.isSameLanguage(language.id, $0) } ?? false
    }
}

// MARK: - Story Header

/// Top header bar of the story viewer: author avatar + name + timestamp and
/// the kebab options menu — no close button: the swipe down closes, and
/// « Fermer » is the last entry of the menu (#9953). Extracted from
/// `StoryViewerView.storyHeader` (formerly an `AnyView`).
struct StoryHeaderView: View {
    let currentGroup: StoryGroup?
    let currentStory: StoryItem?
    let isOwnStory: Bool
    /// Annonce du fond (B3.3-5), résolue par le parent — primitive
    /// Equatable descendue en `let` (règle « Zero Unnecessary Re-render »).
    /// Remplace `hasBackgroundAudio` + `headerAudioDisplay` (E1) : un seul
    /// résolveur partagé avec la carte de post et le plein écran réel,
    /// `BackgroundSoundBadge.announcement(for:)`.
    let backgroundSoundAnnouncement: BackgroundAudioAnnouncement
    /// Le muet du lecteur — le MÊME état que le rail (#9677) : la note du crédit
    /// le bascule, le baffle du rail ne reste que pour un autre son.
    @Binding var isGlobalMuted: Bool
    /// La story porte-t-elle une transcription affichable ? Primitive, même
    /// règle : le header ne consulte pas les `StoryEffects` lui-même.
    let hasAudioTranscript: Bool
    /// Bascule d'affichage de la transcription, pilotée depuis le menu « … ».
    @Binding var showAudioTranscript: Bool
    /// Le sous-menu « Transcription » (#12646), résolu par le parent.
    let transcriptMenu: StoryTranscriptMenu
    /// « Traduire » (#26316) ouvre la feuille ; `nil` : la story ne dit rien qui se traduise.
    let openTranslation: (() -> Void)?

    @Binding var selectedProfileUser: ProfileSheetUser?
    @Binding var showReportSheet: Bool

    /// « Envoyer » vit au rail ; le menu n'y pose que « Partager » hors de
    /// Meeshy (#14311), la feuille du système portée par `outgoing`.
    @Binding var sharedContentWrapper: SharedContentWrapper?

    /// « Enregistrer » (#22722) : l'en-tête DEMANDE, le conteneur rend la story
    /// sous l'anneau du rail puis présente la feuille du système.
    @Binding var storySaveRequested: Bool

    /// `nil` : l'auteur supprime ; un motif : la modération retire (#11151).
    let deleteStory: (_ story: StoryItem?, _ reason: String?) -> Void
    /// #26974 — la modération change la visibilité de la story d'un autre.
    let changeStoryAudience: (_ story: StoryItem, _ change: PublicationAudienceChange) -> Void
    let showViewers: () -> Void
    /// #16541 — « Désactiver / Réactiver les commentaires », `nil` = absente.
    var toggleComments: (() -> Void)? = nil
    let pauseTimer: () -> Void
    let dismissViewer: () -> Void
    let reportStory: @MainActor (_ storyId: String, _ reportType: String, _ reason: String?) async throws -> Void
    /// Toggle mode plein écran (session-scoped) exposé dans le menu hamburger.
    /// Quand `true`, le chrome est masqué pour la session entière jusqu'au
    /// prochain toggle. Reseté par le parent quand le viewer se ferme — pas de
    /// persistance cross-session voulue. L'en-tête ne pose PAS le chrome : le
    /// lecteur le dérive de cet état (`StoryReaderChromeLaw`, #21966).
    @Binding var isFullscreenStorySession: Bool

    /// **L'en-tête DEMANDE, il ne présente pas** (#6085).
    ///
    /// Il est reconstruit à chaque tick de la barre de progression : un `@State`
    /// de cible y meurt entre le tap du menu et la passe de rendu suivante —
    /// mesuré au simulateur, l'entrée s'affichait et rien ne s'ouvrait. La
    /// présentation vit donc chez `StoryViewerContainer`, la racine STABLE du
    /// cover, et cette fermeture est le seul lien.
    ///
    /// `nil` ⇒ aucune entrée (loi 4 : un contrôle existe s'il a un effet). C'est
    /// aussi ce qui tient l'aperçu du composer hors du menu : il monte le
    /// lecteur SANS conteneur, donc sans hôte de présentation.
    @Environment(\.meeshyComposeSeedRequest) private var demanderComposer: ((ComposerSeedTarget) -> Void)?
    /// L'humeur de la personne dont on ouvre le profil, et son toucher (#10529) —
    /// les résolveurs de la racine, hérités par la visionneuse et sa feuille.
    @Environment(\.meeshyMoodEmojiResolver) private var moodEmojiResolver
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    @Environment(\.meeshyMoodTapResolver) private var moodTapResolver
    /// Le menu « … » ouvert fait BOUCLER la story (#9821) : l'en-tête le dit au
    /// lecteur, qui seul survit aux ticks de la barre.
    @Environment(\.storyOptionsMenuPresenceChange) private var optionsMenuPresenceChange: ((Bool) -> Void)?
    /// « Ajouter au Kernel » (#22451) : l'en-tête DEMANDE, `StoryViewerSheets`
    /// garde — c'est lui qui tient le flux d'enregistrement.
    @Environment(\.storyKernelKeep) private var storyKernelKeep: ((KernelPublicationMark) -> Void)?

    /// La cible résolue pour la slide COURANTE. Cachée : l'en-tête est reconstruit à chaque
    /// tick de la barre de progression, et le contenu d'un `Menu` est construit
    /// avec lui — résoudre la règle d'offre en ligne la rejouerait des dizaines
    /// de fois par seconde, en re-bridant les médias à chaque passe.
    @State private var composableSlide: ComposerSeedTarget?

    @State private var avatarLongPressGlow = false
    /// Cache du label VoiceOver du bouton profil auteur — recalculé
    /// UNIQUEMENT au changement de slide (`.onChange(of: currentStory?.id)`),
    /// jamais inline dans `body`. `StoryHeaderView` est reconstruit à chaque
    /// tick de la barre de progression (jusqu'à 60 Hz, cf.
    /// `StoryViewerView.storyCard(geometry:)`) — sans ce cache, `String
    /// (format:)` + plusieurs `String(localized:)` s'exécutaient des
    /// dizaines de fois par seconde pour un contenu inchangé (angle optimisation).
    @State private var cachedProfileLabel: String = ""

    /// Label VoiceOver du bouton profil auteur — inclut l'attribution de
    /// republication (icône + @handle visuels que ce label unique remplace).
    private func computeProfileLabel(for group: StoryGroup) -> String {
        let label = authorLabel(for: group)
        let waiting = StoryHeaderTime.showsPendingClock(for: currentStory) ? UnsentPublicationsCopy.waiting : nil
        return ([label, waiting, audiencePlan?.spoken].compactMap { $0 }).joined(separator: ", ")
    }

    /// L'audience servie de la story affichée (#20179) ; le détail n'est préparé que pour l'auteur.
    private var audiencePlan: StoryAudiencePlan? {
        StoryAudiencePlan.make(visibility: currentStory?.visibility, userIds: currentStory?.visibilityUserIds,
                               isAuthor: isOwnStory)
    }

    private func authorLabel(for group: StoryGroup) -> String {
        guard let story = currentStory, story.repostOfId != nil,
              let handle = story.repostAuthorUsername ?? story.repostAuthorName else {
            return String(localized: "story.viewer.a11y.profileOf", defaultValue: "Profil de \(group.username)", bundle: .main)
        }
        return String(
            format: String(localized: "story.viewer.a11y.profileOf.repost", defaultValue: "Profil de %@, republication de @%@", bundle: .main),
            group.username, handle
        )
    }

    var body: some View {
        HStack(spacing: FullscreenChromeMetrics.barSpacing) {
            if let group = currentGroup {
                Button {
                    selectedProfileUser = .from(storyGroup: group)
                } label: {
                    // Vue `2f` — l'heure appartient à la ligne du NOM : elle qualifie
                    // l'AUTEUR, le crédit du son (sa propre ligne, dessous) qualifie le
                    // CONTENU. Nom borné à 16 caractères comme dans les bulles de
                    // conversation. Republication: icône +
                    // "@handle", sans « via ».
                    FullscreenIdentityRow(
                        name: DisplayName.truncated(group.username),
                        subtitle: StoryHeaderTime.subtitle(of: currentStory),
                        avatar: {
                            ZStack {
                                if avatarLongPressGlow { avatarGlow(colorHex: group.avatarColor) }

                                // Pas de bordure gradient autour de l'avatar dans la
                                // slide : on est déjà dans la story de l'utilisateur,
                                // l'anneau « story dispo » serait redondant. Le contexte `.storyViewer` suffit
                                // déjà à masquer l'anneau via `showsStoryRing == false`.
                                LivePresence { MeeshyAvatar(
                                    name: group.username,
                                    context: .storyViewer,
                                    accentColor: group.avatarColor,
                                    avatarURL: group.avatarURL,
                                    presenceState: PresenceManager.shared.presenceState(for: group.id, served: group.authorPresence),
                                    ring: group.authorRing, circleUserId: group.id,
                                    onViewProfile: { selectedProfileUser = .from(storyGroup: group) },
                                    contextMenuItems: [
                                        AvatarContextMenuItem(
                                            label: String(localized: "story.viewer.viewProfile", defaultValue: "Voir le profil", bundle: .main),
                                            icon: "person.fill"
                                        ) {
                                            selectedProfileUser = .from(storyGroup: group)
                                        }
                                    ]
                                ) }
                                .scaleEffect(avatarLongPressGlow ? 1.05 : 1.0)
                            }
                            .onLongPressGesture(minimumDuration: 0.4) {
                                HapticFeedback.medium()
                                withAnimation(MeeshyMotion.animation(.morph, reduce: reduceMotion)) {
                                    avatarLongPressGlow = false
                                }
                                selectedProfileUser = .from(storyGroup: group)
                            } onPressingChanged: { pressing in
                                withAnimation(MeeshyMotion.animation(.morph, reduce: reduceMotion)) {
                                    avatarLongPressGlow = pressing
                                }
                            }
                        },
                        nameBadge: { nameBadges },
                        accessory: {
                            if let story = currentStory, story.repostOfId != nil {
                                HStack(spacing: MeeshySpacing.xsPlus) {
                                    Image(systemName: FullscreenChromeSymbol.repost)
                                        .font(MeeshyFont.relative(MeeshyIconSize.xxs, weight: .semibold))
                                        .accessibilityHidden(true)
                                    if let handle = story.repostAuthorUsername ?? story.repostAuthorName {
                                        Text("@\(handle)")
                                            .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .regular))
                                            .lineLimit(1)
                                    }
                                }
                                .foregroundStyle(MeeshyColors.mediaChromeTertiary)
                            }

                            // Vue `2f` — le crédit du son occupe sa PROPRE ligne, sous la
                            // ligne du nom : qui a republié et à qui appartient la musique
                            // sont deux attributions distinctes, une ligne chacune retire la
                            // concurrence au lieu d'arbitrer entre deux troncatures.
                            // `BackgroundSoundBadge` rend `EmptyView` sans piste (B3.5) ; elle
                            // ne dépend JAMAIS du muet. Accent FIXE (pas `group.avatarColor`) :
                            // l'en-tête se pose sur un média arbitraire.
                            //
                            // (#9677): la NOTE coupe le son
                            // de fond et se barre — plus de baffle pour ce son. Le crédit
                            // vit dans le bouton du profil : le toucher passe par un geste
                            // PRIORITAIRE (comme le rail), VoiceOver par l'action nommée
                            // du bouton parent.
                            BackgroundSoundBadge(
                                announcement: backgroundSoundAnnouncement,
                                accentHex: BackgroundSoundBadge.overMediaAccentHex,
                                isMuted: isGlobalMuted
                            )
                            .equatable()
                            .padding(.vertical, MeeshySpacing.md)
                            .contentShape(Rectangle())
                            .padding(.vertical, -MeeshySpacing.md)
                            .highPriorityGesture(TapGesture().onEnded {
                                StoryGlobalMute.toggle($isGlobalMuted)
                            })
                        }
                    )
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .frame(minHeight: MeeshyControlSize.tapTarget)
                // Le bouton porte un SEUL accessibilityLabel qui remplace tout
                // le contenu de son label closure (icône repost + @handle
                // inclus) — VoiceOver ne lirait jamais la republication sans
                // l'inclure explicitement ici.
                .accessibilityLabel(cachedProfileLabel)
                .accessibilityAction(named: Text(BackgroundSoundMuteControl.accessibilityLabel(isMuted: isGlobalMuted))) {
                    guard BackgroundSoundBadge.showsMuteButton(for: backgroundSoundAnnouncement) else { return }
                    StoryGlobalMute.toggle($isGlobalMuted)
                }
                .accessibilityHint(String(localized: "story.viewer.a11y.profileOf.hint", defaultValue: "Ouvre le profil de \(group.username)", bundle: .main))
                .onAppear { cachedProfileLabel = computeProfileLabel(for: group) }
                .adaptiveOnChange(of: currentStory?.id) { _, _ in
                    cachedProfileLabel = computeProfileLabel(for: group)
                }
            }

            Spacer(minLength: 0)

            // Le menu « … » rend le plan, section par section (#9953) : sa
            // composition se décide dans `StoryOptionsMenuPlan`, jamais ici.
            FullscreenMoreMenu(onPresentationChange: optionsMenuPresenceChange) {
                let plan = optionsMenuPlan
                ForEach(plan.sections, id: \.self) { section in
                    Section {
                        ForEach(section, id: \.self) { entry in
                            optionsMenuItem(entry)
                        }
                    }
                }
            }
        }
        .padding(.horizontal, FullscreenTopBarLayout.horizontalPadding)
        .adaptiveOnChange(of: currentStory?.id, initial: true) { _, _ in
            composableSlide = resolveComposableSlide()
        }
        .profileCover(item: $selectedProfileUser) { user in
            UserProfileSheet(
                user: user,
                moodEmoji: moodEmojiResolver?(user.userId ?? ""),
                onMoodTap: moodTapResolver?(user.userId ?? ""),
                presenceProvider: { PresenceManager.shared.knownPresenceState(for: $0) },
                postsContent: ProfilePostsOpener.postsContent { selectedProfileUser = nil }, dependencies: .live
            )
        }
        .sheet(isPresented: $showReportSheet) {
            ReportMessageSheet(accentColor: currentGroup?.avatarColor ?? "FF2D55") { type, reason in
                guard let storyId = currentStory?.id else { return }
                Task {
                    do {
                        try await reportStory(storyId, type, reason)
                        DispatchQueue.main.async {
                            HapticFeedback.success()
                            showReportSheet = false
                        }
                    } catch {
                        DispatchQueue.main.async {
                            HapticFeedback.error()
                            showReportSheet = false
                        }
                    }
                }
            }
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
    }

    private var nameBadges: some View {
        HStack(spacing: MeeshySpacing.xsPlus) {
            pendingClock
            if let audiencePlan { StoryAudienceBadge(plan: audiencePlan).equatable() }
        }
    }

    @ViewBuilder
    private var pendingClock: some View {
        if StoryHeaderTime.showsPendingClock(for: currentStory) {
            PendingSendClock(color: MeeshyColors.mediaChromeTertiary)
        }
    }

    /// Glow radial au long press de l'avatar.
    private func avatarGlow(colorHex: String) -> some View {
        Circle()
            .fill(
                RadialGradient(
                    colors: [Color(hex: colorHex).opacity(0.4), MeeshyColors.indigo500.opacity(0.2), .clear],
                    center: .center,
                    startRadius: 15,
                    endRadius: 35
                )
            )
            .frame(width: 70, height: 70)
            .blur(radius: 8)
            .meeshyPopTransition(scale: 0.8)
            .allowsHitTesting(false)
    }

    private var optionsMenuPlan: StoryOptionsMenuPlan {
        StoryOptionsMenuPlan.resolve(
            hasStory: currentStory != nil && currentGroup != nil,
            isOwnStory: isOwnStory,
            hasAudioTranscript: hasAudioTranscript,
            canCompose: composableSlide != nil && demanderComposer != nil,
            canRemove: ContentRemovalPolicy.mayRemovePublication(authoredByViewer: isOwnStory, platformRole: AuthManager.shared.currentUser?.role),
            isPending: StoryHeaderTime.showsPendingClock(for: currentStory),
            canToggleComments: toggleComments != nil,
            setsKeeping: KeepingPermission.isOffered(for: currentStory, isOwnStory: isOwnStory),
            offersKernel: storyKernelKeep != nil && storyKernelMark != nil
                && KernelKeptAvailability.shared.verdict() == .served
                && KernelEntryAvailability.offersKeep(kernelAvailable: KernelEntryAvailability.isAvailable(),
                                                      isRegistered: KernelEntryAvailability.accountIsRegistered),
            railOffersSend: StoryActionRailPlan.offersSend(isPending: StoryHeaderTime.showsPendingClock(for: currentStory)),
            canTranslate: openTranslation != nil,
            offersViewers: PublicationViewersAccess.readsEveryList(role: AuthManager.shared.currentUser?.role),
            offersAudience: !moderationLevels.isEmpty
        )
    }

    private var moderationLevels: [PostVisibility] {
        PostVisibility.moderationLevels(servedAs: currentStory?.visibility)
    }

    private var storyKernelMark: KernelPublicationMark? {
        currentStory.flatMap { KernelPublicationMark($0, in: currentGroup) }
    }

    /// « Envoyer » (#21306) : le ⋯ ouvre la vue d'envoi Meeshy, présentée par
    /// le LECTEUR ; « Partager » hors de Meeshy vit dans cette vue.
    private func sendButton(story: StoryItem, group: StoryGroup) -> some View {
        Button {
            HapticFeedback.light()
            pauseTimer()
            sharedContentWrapper = SharedContentWrapper(subject: .story(id: story.id, authorName: group.username,
                                                                        authorId: group.id, isPublic: story.isPublic))
        } label: {
            Label(String(localized: "feed.post.send", defaultValue: "Envoyer", bundle: .main), systemImage: "paperplane")
        }
    }

    @ViewBuilder
    private func optionsMenuItem(_ entry: StoryOptionsMenuEntry) -> some View {
        switch entry {
        case .fullscreen:
            // Plein écran (session) : le lecteur masque le chrome tant qu'il
            // est actif (`StoryReaderChromeLaw`) ; aucun geste ne le révèle.
            Button {
                isFullscreenStorySession.toggle()
            } label: {
                Label(
                    isFullscreenStorySession
                        ? String(localized: "story.viewer.fullscreen.exit", defaultValue: "Quitter le plein écran", bundle: .main)
                        : String(localized: "story.viewer.fullscreen.enter", defaultValue: "Plein écran", bundle: .main),
                    systemImage: isFullscreenStorySession
                        ? "arrow.down.right.and.arrow.up.left"
                        : "arrow.up.left.and.arrow.down.right"
                )
            }
        case .transcript:
            // Item 7a : la transcription vit dans les options, jamais en
            // bandeau permanent. Son sous-menu choisit AUSSI la langue
            // (#12646).
            Menu {
                transcriptMenuContent
                    .onAppear { optionsMenuPresenceChange?(true) }
            } label: {
                Label(String(localized: "story.viewer.transcript.title", defaultValue: "Transcription", bundle: .main),
                      systemImage: showAudioTranscript ? "captions.bubble.fill" : "captions.bubble")
            }
        case .translate:
            if let openTranslation {
                Button(action: openTranslation) {
                    Label(String(localized: "action.translate", defaultValue: "Traduire", bundle: .main), systemImage: "translate")
                }
            }
        case .compose:
            // « Composer » (#6085) : même libellé et même glyphe que dans la
            // conversation ; l'éventail du meuble offre story, réel ou post.
            // L'en-tête DEMANDE, le conteneur présente.
            if let cible = composableSlide, let demanderComposer {
                Button {
                    pauseTimer()
                    demanderComposer(cible)
                } label: {
                    Label(String(localized: "message.compose.title", defaultValue: "Composer", bundle: .main),
                          systemImage: FullscreenChromeSymbol.compose)
                }
            }
        case .share:
            if let story = currentStory, let group = currentGroup {
                sendButton(story: story, group: group)
            }
        case .save, .keepInKernel, .imager:
            savingMenuItem(entry)
        case .report, .viewers, .audience, .remove, .delete, .cancelSend, .commentSettings, .keepingPermission:
            actingMenuItem(entry)
        case .close:
            Button {
                dismissViewer()
            } label: {
                Label(String(localized: "common.close", defaultValue: "Fermer", bundle: .main),
                      systemImage: FullscreenChromeSymbol.close)
            }
        }
    }

    /// Ce que le lecteur GARDE de la story : l'enregistrer, la garder dans le
    /// Kernel (#22451), l'imager.
    @ViewBuilder
    private func savingMenuItem(_ entry: StoryOptionsMenuEntry) -> some View {
        switch entry {
        case .save:
            // L'en-tête DEMANDE (#6085) ; `StoryViewerSheets` rend la story
            // habillée — prélude, générique de fin —, puis présente la feuille
            // du système. La story boucle jusque-là (#9821).
            Button {
                storySaveRequested = true
            } label: {
                Label(String(localized: "story.viewer.action.save", defaultValue: "Enregistrer", bundle: .main),
                      systemImage: "square.and.arrow.down")
            }
        case .imager:
            if let story = currentStory {
                Button {
                    MessageCardExportPresenter.present(ImagerCardRequest.story(story, author: currentGroup.map { StoryExportAuthor.served(from: $0) }, accentColor: currentGroup?.avatarColor ?? MeeshyColors.brandPrimaryHex))
                } label: {
                    Label(MessageCardExportMenu.imageLabel, systemImage: MessageCardExportMenu.imageSymbol)
                }
            }
        case .keepInKernel:
            if let storyKernelKeep, let mark = storyKernelMark {
                Button {
                    pauseTimer()
                    storyKernelKeep(mark)
                } label: {
                    Label(MessageActionVerb.keepInKernel.label, systemImage: MessageActionVerb.keepInKernel.symbol)
                }
            }
        case .fullscreen, .transcript, .translate, .share, .compose, .report, .viewers, .audience, .remove,
             .commentSettings, .keepingPermission, .delete, .cancelSend, .close:
            EmptyView()
        }
    }

    /// Ce que le lecteur FAIT de la story : la signaler, la retirer (modération,
    /// #11151) ou la supprimer (l'auteur).
    @ViewBuilder
    private func actingMenuItem(_ entry: StoryOptionsMenuEntry) -> some View {
        switch entry {
        case .commentSettings:
            if let toggleComments {
                CommentSettingsMenuItem(commentsDisabled: currentStory?.commentsDisabled ?? false, onToggle: toggleComments)
            }
        case .keepingPermission:
            if let currentStory {
                KeepingPermissionMenuItem(postId: currentStory.id, served: currentStory.allowKeeping ?? false,
                                          permission: .shared)
            }
        case .viewers:
            PublicationViewersMenuButton(action: showViewers)
        case .audience:
            if let story = currentStory {
                ModerationAudienceMenu(levels: moderationLevels, onOpen: { optionsMenuPresenceChange?(true) }) { level in
                    ContentRemovalPresenter.presentAudience(level, of: .story) { changeStoryAudience(story, $0) }
                }
            }
        case .remove:
            Button(role: .destructive) {
                let story = currentStory
                ContentRemovalPresenter.present(.story) { deleteStory(story, $0) }
            } label: {
                Label(String(localized: "moderation.removal.action", defaultValue: "Retirer", bundle: .main), systemImage: ContentRemovalKind.symbol)
            }
        case .delete:
            Button(role: .destructive) {
                deleteStory(currentStory, nil)
            } label: {
                Label(String(localized: "story.viewer.delete", defaultValue: "Supprimer", bundle: .main), systemImage: "trash")
            }
        case .cancelSend:
            Button(role: .destructive) {
                deleteStory(currentStory, nil)
            } label: {
                Label(WaitingStoryCopy.cancel, systemImage: "xmark.circle")
            }
        case .report:
            Button(role: .destructive) {
                showReportSheet = true
            } label: {
                Label(String(localized: "story.viewer.report", defaultValue: "Signaler", bundle: .main), systemImage: "exclamationmark.triangle")
            }
        // Exhaustif, sans `default:` : une entrée nouvelle (#11535) ne disparaît plus du menu en silence (#11151).
        case .fullscreen, .transcript, .translate, .share, .compose, .save, .keepInKernel, .imager, .close:
            EmptyView()
        }
    }

    /// « Masquer » quand elle est affichée, puis une entrée par langue où elle
    /// se lit ; la langue servie porte la coche. Sans langue connue, une seule
    /// entrée l'affiche dans la langue que le Prisme sert.
    @ViewBuilder
    private var transcriptMenuContent: some View {
        if showAudioTranscript {
            Button {
                withAnimation(MeeshyMotion.animation(.rise, reduce: reduceMotion)) { showAudioTranscript = false }
            } label: {
                Label(String(localized: "story.viewer.transcript.hide", defaultValue: "Masquer la transcription", bundle: .main),
                      systemImage: "captions.bubble.fill")
            }
        }
        if transcriptMenu.languages.isEmpty {
            if !showAudioTranscript {
                Button {
                    withAnimation(MeeshyMotion.animation(.rise, reduce: reduceMotion)) { showAudioTranscript = true }
                } label: {
                    Label(String(localized: "story.viewer.transcript.show", defaultValue: "Afficher la transcription", bundle: .main),
                          systemImage: "captions.bubble")
                }
            }
        } else {
            ForEach(transcriptMenu.languages) { language in
                Button {
                    // La langue déjà servie s'affiche sans rien changer d'autre :
                    // seule une AUTRE langue fait basculer toute la story.
                    if !transcriptMenu.serves(language) {
                        transcriptMenu.select(language.id)
                    }
                    withAnimation(MeeshyMotion.animation(.rise, reduce: reduceMotion)) { showAudioTranscript = true }
                } label: {
                    if showAudioTranscript && transcriptMenu.serves(language) {
                        Label("\(language.flag) \(language.name)", systemImage: "checkmark")
                    } else {
                        Text("\(language.flag) \(language.name)")
                    }
                }
            }
        }
    }

    /// **La règle d'offre décide, pas le menu** (critère 2 de #6085). Depuis
    /// #9994 elle reprend la SCÈNE entière — plusieurs médias, textes posés,
    /// stickers, effets ; seule une slide qui ne porte rien, ou qu'on ne saurait
    /// recréer à l'identique, n'a pas de cible, donc pas d'entrée. Le Prisme du
    /// lecteur descend sur le texte qui pré-remplira la description — la graine
    /// d'un composer est du CONTENU, et le Prisme s'applique à tout le contenu.
    private func resolveComposableSlide() -> ComposerSeedTarget? {
        guard demanderComposer != nil, let story = currentStory else { return nil }
        return ComposerSeedTarget(
            story: story,
            // Le composer reprend le texte que la story montre (#26318).
            preferredLanguages: ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .story)
        )
    }
}

/// **Le muet du lecteur de story, une seule bascule** (#9677) — le rail (baffle)
/// et la note du crédit l'appellent tous deux : basculer l'état ET prévenir le
/// canvas, jamais l'un sans l'autre.
enum StoryGlobalMute {
    static func toggle(_ isMuted: Binding<Bool>) {
        isMuted.wrappedValue.toggle()
        NotificationCenter.default.post(
            name: isMuted.wrappedValue ? .storyComposerMuteCanvas : .storyComposerUnmuteCanvas,
            object: nil
        )
    }
}
