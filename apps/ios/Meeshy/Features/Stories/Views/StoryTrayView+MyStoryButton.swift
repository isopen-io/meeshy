import SwiftUI
import Combine
import os
import MeeshySDK
import MeeshyUI

// MARK: - My Story Button (extracted struct to avoid PAC issues with @ViewBuilder + @EnvironmentObject)

struct MyStoryButton: View {
    let viewModel: StoryViewModel
    let onViewMyStory: () -> Void
    var onAddStatus: (() -> Void)?
    var onManageStories: (() -> Void)?
    var onShowProfile: (() -> Void)?

    private static let plusHitMargin = (MeeshyControlSize.tapTarget - MeeshyControlSize.compact) / 2

    // Lecture directe sans @ObservedObject — leaf view rendue dans le tray,
    // évite que chaque changement de thème force un re-render du bouton.
    var theme: ThemeManager { ThemeManager.shared }
    /// Humeur du compte courant, passée par le parent (P1-3a — même règle que
    /// `StoryRingCell` : pas d'abonnement StatusViewModel par cellule).
    var myMoodEmoji: String? = nil

    var body: some View {
        let currentUser = AuthManager.shared.currentUser
        let userId = currentUser?.id ?? ""
        // Un groupe entièrement expiré est traité comme « pas de story » : on
        // affiche le bouton d'ajout, jamais un anneau dont le viewer se fermerait
        // aussitôt (`skipUnplayableStoriesIfNeeded`). Cohérent avec le filtre du tray.
        let myGroup = viewModel.storyGroupForUser(userId: userId).flatMap { $0.isFullyExpired() ? nil : $0 }
        let hasMyStory = myGroup != nil
        let hasAnyStory = viewModel.hasStories(forUserId: userId)
        let userName = currentUser?.displayName ?? currentUser?.username ?? String(localized: "story.tray.me", defaultValue: "Moi", bundle: .main)
        let accentColor = DynamicColorGenerator.colorForName(currentUser?.username ?? "")
        let decorReserve = StoryEntryMetrics.decorReserve(ProfileDecorResolver.ring(currentUser?.profileDecor?.avatarRing))
        let storyState: StoryRingState = myGroup.map { $0.hasUnviewed ? .unread : .read } ?? .none

        VStack(spacing: StoryEntryMetrics.labelSpacing) {
            ZStack {
                MeeshyAvatar(
                    name: userName,
                    context: StoryEntryMetrics.avatarContext,
                    accentColor: accentColor,
                    avatarURL: myGroup.flatMap { latestStoryThumbnailURL($0) } ?? currentUser?.avatar,
                    storyState: storyState,
                    moodEmoji: myMoodEmoji,
                    ring: currentUser?.profileDecor?.avatarRing,
                    onTap: {
                        // Une seule règle, testable, pour le routage ET pour
                        // l'annonce VoiceOver (cf. `StoryTrayActionResolver`).
                        // Supersession 2026-08-02 : le tap ouvre la LISTE —
                        // les onglets Publiées / Brouillons vivent là.
                        switch StoryTrayActionResolver.avatarTap(hasMyStory: hasMyStory, hasAnyStory: hasAnyStory) {
                        case .manageStories: onManageStories?()
                        case .createStory:   viewModel.showStoryComposer = true
                        }
                        HapticFeedback.medium()
                    },
                    onMoodTap: { _ in
                        onAddStatus?()
                        HapticFeedback.medium()
                    },
                    contextMenuItems: {
                        // Supersession 2026-08-02 : le TAP ouvre la liste de
                        // gestion (onglets Publiées / Brouillons) — la lecture
                        // DIRECTE, elle, retrouve sa porte ici.
                        var items: [AvatarContextMenuItem] = []
                        if hasMyStory {
                            items.append(AvatarContextMenuItem(label: StoryTrayCopy.viewMyStory, icon: "play.circle.fill") {
                                onViewMyStory()
                                HapticFeedback.medium()
                            })
                        }
                        // Découplé de `hasMyStory` : un envoi en cours, une
                        // publication échouée, ou un historique entièrement
                        // expiré (`hasAnyStory`) n'a produit AUCUNE story
                        // ACTIVE, et c'est précisément ce travail-là qu'on
                        // vient gérer.
                        if !hasMyStory,
                           hasAnyStory
                            || !viewModel.activeUploads.isEmpty
                            || !StoryPublishService.shared.failedItems.isEmpty {
                            items.append(AvatarContextMenuItem(label: StoryTrayCopy.manageStories, icon: "rectangle.stack.fill") {
                                onManageStories?()
                                HapticFeedback.medium()
                            })
                        }
                        items.append(contentsOf: StoryCameraFirstRule.createItems { viewModel.showStoryComposer = true })
                        items.append(AvatarContextMenuItem(label: StoryTrayCopy.changeMood, icon: "face.smiling.inverse") {
                            onAddStatus?()
                            HapticFeedback.medium()
                        })
                        // Parité avec `StoryRingCell` (les AUTRES utilisateurs) :
                        // accès à sa PROPRE feuille de profil (posts, bio…)
                        // depuis le même avatar, sans passer par les
                        // paramètres. Directive user 2026-08-11.
                        items.append(AvatarContextMenuItem(label: StoryTrayCopy.viewProfile, icon: "person.fill") {
                            onShowProfile?()
                            HapticFeedback.medium()
                        })
                        return items
                    }()
                )
                // Le libellé porte sur la cible RÉELLEMENT tapée — l'avatar — et
                // sur elle seule. `MeeshyAvatar` s'annonce avec le nom de la
                // personne (« Moi »), ce qui ne dit rien de la destination ;
                // `.combine` refait ici un élément unique dont le libellé est
                // ensuite remplacé. Posé plus haut, sur le `VStack` racine, il
                // aurait avalé les trois autres cibles du sous-arbre (bouton
                // mood, badge « + », contrôles d'upload) : sous VoiceOver le
                // badge « + » aurait cessé d'être un bouton nommé, alors que
                // c'est justement l'affordance « composer TOUJOURS ».
                .accessibilityElement(children: .combine)
                .accessibilityLabel(StoryTrayActionResolver.avatarAccessibilityLabel(hasMyStory: hasMyStory, hasAnyStory: hasAnyStory))
                // Fusionné, l'élément héritait du type de ses enfants (une
                // image) : VoiceOver annonçait une destination sans dire que
                // c'était actionnable.
                .accessibilityAddTraits(.isButton)
                .overlay(alignment: .bottomTrailing) {
                    if myMoodEmoji == nil {
                        moodPlaceholderButton
                    }
                }
                .overlay {
                    if let surfaced = StoryUploadPresentation.surfaced(in: viewModel.activeUploads) {
                        StoryUploadOverlay(
                            upload: surfaced.upload,
                            progress: viewModel.uploadProgress,
                            stackedCount: surfaced.stackedCount
                        )
                    }
                }
                // C5 — le badge « + » est appliqué APRÈS l'anneau d'upload,
                // donc AU-DESSUS : composer une 2e story pendant qu'une monte
                // n'est plus interdit, et l'anneau en état `.failed`
                // (`allowsHitTesting(isFailed)`) ne doit pas lui voler le tap.
                .overlay(alignment: .topLeading) {
                    // Composer entry badge — discoverable affordance for adding
                    // a new story without going through long-press menu. Visible
                    // et tapable EN PERMANENCE, y compris pendant un upload. The
                    // plus sign uses brand gradient matching the published
                    // `MeeshyColors.brandGradient`.
                    Button {
                        viewModel.showStoryComposer = true
                        HapticFeedback.medium()
                    } label: {
                        // User request: le (+) était COUPÉ en
                        // haut du tray — l'offset négatif (-4,-4) le
                        // faisait déborder du cadre de la cellule, et le
                        // conteneur scrollable rognait tout dépassement.
                        // Le badge est désormais ENTIÈREMENT contenu dans
                        // les bounds de l'avatar (topLeading sans offset,
                        // 34pt au lieu de 40) : plus rien ne peut être
                        // rogné, quel que soit le clipping parent.
                        // Glyphe dans un cercle de dimension FIXE : figé
                        // (déborderait s'il scalait, doctrine 86i) ; le
                        // bouton porte le libellé.
                        Image(systemName: "plus")
                            .font(MeeshyFont.fixedGlyph(MeeshyIconSize.lg, weight: .bold))
                            .foregroundStyle(Color.white)
                            .frame(width: MeeshyControlSize.compact, height: MeeshyControlSize.compact)
                            .background(
                                Circle()
                                    .fill(MeeshyColors.brandGradient)
                                    .overlay(Circle().stroke(theme.backgroundPrimary, lineWidth: MeeshyBorder.strong))
                            )
                            // Cible de 44 pt autour du disque de 32 (#9363),
                            // dessin inchangé : la marge du tray l'accueille.
                            .padding(Self.plusHitMargin)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .offset(x: -Self.plusHitMargin, y: -Self.plusHitMargin)
                    .accessibilityLabel(String(localized: "story.tray.addStory",
                                               defaultValue: "Ajouter une story"))
                }

                // Story count dots (si plusieurs stories)
                if let group = myGroup, group.stories.count > 1 {
                    storyCountDots(group)
                }
            }
            .padding(EdgeInsets(top: decorReserve.top, leading: decorReserve.side, bottom: decorReserve.bottom, trailing: decorReserve.side))

            Text(String(localized: "story.tray.me", defaultValue: "Moi", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                .foregroundStyle(theme.textSecondary)
        }
    }

    private var moodPlaceholderButton: some View {
        Button {
            onAddStatus?()
            HapticFeedback.medium()
        } label: {
            // user request — placeholder = x0.8 du
            // bouton (+) (40pt) → 32pt frame, glyph à 0.65×
            // pour garder la parité avec l'emoji mood animé
            // (cf. MeeshyAvatar.badgeSize .storyTray).
            // Emoji dans un cercle de dimension fixe 32×32 : figé (déborderait s'il scalait, doctrine 86i)
            Text("\u{1F4AD}")
                .font(MeeshyFont.emoji(MeeshyFont.title3Size))
                .frame(width: MeeshyControlSize.compact, height: MeeshyControlSize.compact)
                .background(Circle().fill(theme.backgroundPrimary))
                .meeshyTapTarget()
                .padding(-MeeshyTapTarget.inset(forVisualSide: MeeshyControlSize.compact))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "story.tray.a11y.changeMood", defaultValue: "Changer mon mood", bundle: .main))
    }

    private func storyCountDots(_ group: StoryGroup) -> some View {
        HStack(spacing: MeeshySpacing.xxs) {
            ForEach(0..<min(group.stories.count, 5), id: \.self) { _ in
                Circle()
                    .fill(group.hasUnviewed ? Color.white.opacity(MeeshyOpacity.intense) : Color.white.opacity(MeeshyOpacity.medium))
                    .frame(width: 4, height: 4)
            }
            if group.stories.count > 5 {
                Text("+")
                    .font(MeeshyFont.relative(MeeshyFont.microSize, weight: .bold))
                    .foregroundStyle(Color.white.opacity(MeeshyOpacity.strong))
            }
        }
        .offset(y: 28)
        .accessibilityHidden(true)
    }
}
