import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

struct NotificationSettingsView: View {
    @Environment(\.dismiss) private var dismiss
    private var theme: ThemeManager { ThemeManager.shared }
    @ObservedObject private var prefs: UserPreferencesManager
    /// Le (i) ouvert : sa note se déplie sous la phrase, une seule à la fois.
    @State private var openNoteID: String?
    @StateObject private var circleNotify: CircleNotifySettingsViewModel
    init(prefs: UserPreferencesManager = .shared) {
        self.prefs = prefs
        // L'écran compose ses dépendances : le modèle ne lit aucun singleton.
        _circleNotify = StateObject(wrappedValue: CircleNotifySettingsViewModel(
            service: CircleNotifyService.shared,
            networkMonitor: NetworkMonitor.shared,
            accountId: AuthManager.shared.currentUser?.id,
            onRefusal: { FeedbackToastManager.shared.showError($0) }
        ))
    }

    private let accentColor = MeeshyColors.brandPrimaryHex

    var body: some View {
        ZStack {
            theme.backgroundGradient.ignoresSafeArea()

            CollapsibleHeaderPage(
                title: String(localized: "settings.notifications.title", defaultValue: "Notifications", bundle: .main),
                onBack: { dismiss() },
                titleColor: theme.textPrimary,
                backArrowColor: Color(hex: accentColor),
                backgroundColor: theme.backgroundPrimary,
                content: { pageContent }
            )
        }
    }

    // MARK: - Content

    private var pageContent: some View {
        VStack(spacing: MeeshySpacing.xl) {
            generalSection
            messagesSection
            conversationsSection
            contactsSection
            feedSection
            circleNotifySection
            displaySection
            dndSection

            Spacer().frame(height: 40)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.sm)
    }

    // MARK: - General

    private var generalSection: some View {
        settingsSection(title: String(localized: "settings.notifications.general", defaultValue: "Général", bundle: .main), icon: "bell.fill", color: MeeshyColors.errorHex) {
            notifToggle(icon: "bell.badge.fill", title: String(localized: "settings.notifications.push", defaultValue: "Push", bundle: .main), color: MeeshyColors.errorHex,
                        keyPath: \.pushEnabled)

            notifToggle(icon: "envelope.fill", title: String(localized: "settings.notifications.email", defaultValue: "E-mail", bundle: .main), color: MeeshyColors.infoHex,
                        keyPath: \.emailEnabled)

            notifToggle(icon: "speaker.wave.2.fill", title: String(localized: "settings.notifications.sounds", defaultValue: "Sons", bundle: .main), color: MeeshyColors.brandPrimaryHex,
                        keyPath: \.soundEnabled)

            notifToggle(icon: "iphone.radiowaves.left.and.right", title: String(localized: "settings.notifications.vibrations", defaultValue: "Vibrations", bundle: .main), color: MeeshyColors.trackingAccentHex,
                        keyPath: \.vibrationEnabled)

            notifToggle(icon: "app.badge.fill", title: String(localized: "settings.notifications.badges", defaultValue: "Badges", bundle: .main), color: MeeshyColors.warningHex,
                        keyPath: \.notificationBadgeEnabled)
        }
    }

    // MARK: - Messages

    private var messagesSection: some View {
        settingsSection(title: String(localized: "settings.notifications.messages", defaultValue: "Messages", bundle: .main), icon: "message.fill", color: MeeshyColors.brandPrimaryHex) {
            notifToggle(icon: "bubble.left.fill", title: String(localized: "settings.notifications.new_messages", defaultValue: "Nouveaux messages", bundle: .main), color: MeeshyColors.brandPrimaryHex,
                        keyPath: \.newMessageEnabled)

            notifToggle(icon: "phone.fill", title: String(localized: "settings.notifications.incoming_calls", defaultValue: "Appels entrants", bundle: .main), color: MeeshyColors.successHex,
                        keyPath: \.callsEnabled)

            VStack(alignment: .leading, spacing: 0) {
                notifToggle(icon: "bell.and.waves.left.and.right.fill", title: String(localized: "settings.notifications.bring", defaultValue: "Bring", bundle: .main), color: MeeshyColors.warningHex,
                            keyPath: \.receivesBrings)
                MeeshyInfoNoted(note: SettingsInfoNotes.bringOff, openNoteID: $openNoteID, tint: theme.textSecondary) {
                    SettingsSentence(text: String(localized: "settings.notifications.bring.summary", defaultValue: "Un son forcé pour l’urgence extrême, même en silencieux.", bundle: .main))
                }
                    .padding(.horizontal, MeeshySpacing.sm)
                    .padding(.bottom, MeeshySpacing.sm + 2)
            }

            VStack(alignment: .leading, spacing: 0) {
                notifToggle(icon: "waveform.and.mic", title: String(localized: "settings.notifications.talkie", defaultValue: "Recevoir le talkie", bundle: .main), color: MeeshyColors.warningHex,
                            keyPath: \.receivesTalkie)
                SettingsSentence(text: String(localized: "settings.notifications.talkie.summary", defaultValue: "Coupé, vos Proches ne peuvent plus vous parler.", bundle: .main))
                    .padding(.horizontal, MeeshySpacing.sm)
                    .padding(.bottom, MeeshySpacing.sm + 2)
            }

            VStack(alignment: .leading, spacing: 0) {
                notifToggle(icon: "play.tv", title: String(localized: "settings.notifications.together", defaultValue: "Recevoir les invitations « ensemble »", bundle: .main), color: MeeshyColors.warningHex,
                            keyPath: \.receivesTogether)
                SettingsSentence(text: String(localized: "settings.notifications.together.summary", defaultValue: "Coupé, vos Proches ne peuvent plus vous inviter à regarder ou écouter ensemble.", bundle: .main))
                    .padding(.horizontal, MeeshySpacing.sm)
                    .padding(.bottom, MeeshySpacing.sm + 2)
            }

            notifToggle(icon: "phone.arrow.down.left", title: String(localized: "settings.notifications.missed_calls", defaultValue: "Appels manqués", bundle: .main), color: MeeshyColors.errorHex,
                        keyPath: \.missedCallEnabled)

            notifToggle(icon: "recordingtape", title: String(localized: "settings.notifications.voicemail", defaultValue: "Messagerie", bundle: .main), color: MeeshyColors.successHex,
                        keyPath: \.voicemailEnabled)

            notifToggle(icon: "gear", title: String(localized: "settings.notifications.system", defaultValue: "Système", bundle: .main), color: MeeshyColors.infoHex,
                        keyPath: \.systemEnabled)
        }
    }

    // MARK: - Conversations

    private var conversationsSection: some View {
        settingsSection(title: String(localized: "settings.notifications.conversations", defaultValue: "Conversations", bundle: .main), icon: "bubble.left.and.bubble.right.fill", color: MeeshyColors.trackingAccentHex) {
            notifToggle(icon: "text.bubble.fill", title: String(localized: "settings.notifications.conversations", defaultValue: "Conversations", bundle: .main), color: MeeshyColors.trackingAccentHex,
                        keyPath: \.conversationEnabled)

            notifToggle(icon: "arrowshape.turn.up.left.fill", title: String(localized: "settings.notifications.replies", defaultValue: "Réponses", bundle: .main), color: MeeshyColors.brandPrimaryHex,
                        keyPath: \.replyEnabled)

            notifToggle(icon: "at", title: String(localized: "settings.notifications.mentions", defaultValue: "Mentions", bundle: .main), color: MeeshyColors.warningHex,
                        keyPath: \.mentionEnabled)

            notifToggle(icon: "face.smiling.fill", title: String(localized: "settings.notifications.reactions", defaultValue: "Réactions", bundle: .main), color: MeeshyColors.errorHex,
                        keyPath: \.reactionEnabled)
        }
    }

    // MARK: - Contacts & Groups

    private var contactsSection: some View {
        settingsSection(title: String(localized: "settings.notifications.contacts_groups", defaultValue: "Contacts et groupes", bundle: .main), icon: "person.2.fill", color: MeeshyColors.brandPrimaryHex) {
            notifToggle(icon: "person.badge.plus", title: String(localized: "settings.notifications.contact_requests", defaultValue: "Demandes de contact", bundle: .main), color: MeeshyColors.brandPrimaryHex,
                        keyPath: \.contactRequestEnabled)

            VStack(alignment: .leading, spacing: 0) {
                notifToggle(icon: "person.crop.circle.badge.clock", title: String(localized: "settings.notifications.contact_activity", defaultValue: "Retour d’un contact", bundle: .main), color: MeeshyColors.successHex,
                            keyPath: \.contactActivityEnabled)
                SettingsSentence(text: String(localized: "settings.notifications.contact_activity.summary", defaultValue: "« X était sur Meeshy récemment », au plus toutes les 3 heures.", bundle: .main))
                    .padding(.horizontal, MeeshySpacing.sm)
                    .padding(.bottom, MeeshySpacing.sm + 2)
            }

            notifToggle(icon: "location.circle.fill", title: String(localized: "settings.notifications.blood_proximity", defaultValue: "Quand un Sang s’approche", bundle: .main), color: MeeshyColors.successHex,
                        keyPath: \.receivesBloodProximity)

            notifToggle(icon: "battery.25", title: String(localized: "settings.notifications.device_battery", defaultValue: "Batterie de mes proches", bundle: .main), color: MeeshyColors.successHex,
                        keyPath: \.receivesDeviceBattery)

            notifToggle(icon: "iphone.slash", title: String(localized: "settings.notifications.device_unreachable", defaultValue: "Téléphone injoignable de mes Proches", bundle: .main), color: MeeshyColors.successHex,
                        keyPath: \.receivesDeviceUnreachable)

            notifToggle(icon: "person.3.fill", title: String(localized: "settings.notifications.group_invites", defaultValue: "Invitations de groupe", bundle: .main), color: MeeshyColors.infoHex,
                        keyPath: \.groupInviteEnabled)

            notifToggle(icon: "person.badge.shield.checkmark", title: String(localized: "settings.notifications.member_joined", defaultValue: "Membre a rejoint", bundle: .main), color: MeeshyColors.successHex,
                        keyPath: \.memberJoinedEnabled)

            notifToggle(icon: "person.fill.xmark", title: String(localized: "settings.notifications.member_left", defaultValue: "Membre a quitté", bundle: .main), color: MeeshyColors.errorHex,
                        keyPath: \.memberLeftEnabled)
        }
    }

    // MARK: - Feed Social

    private var feedSection: some View {
        settingsSection(title: String(localized: "settings.notifications.feed_social", defaultValue: "Fil social", bundle: .main), icon: "square.stack.fill", color: MeeshyColors.warningHex) {
            notifToggle(icon: "heart.fill", title: String(localized: "settings.notifications.post_likes", defaultValue: "J'aime sur les publications", bundle: .main), color: MeeshyColors.errorHex,
                        keyPath: \.postLikeEnabled)

            notifToggle(icon: "text.bubble.fill", title: String(localized: "settings.notifications.post_comments", defaultValue: "Commentaires sur les publications", bundle: .main), color: MeeshyColors.brandPrimaryHex,
                        keyPath: \.postCommentEnabled)

            notifToggle(icon: "arrow.triangle.2.circlepath", title: String(localized: "settings.notifications.reposts", defaultValue: "Repartages", bundle: .main), color: MeeshyColors.infoHex,
                        keyPath: \.postRepostEnabled)

            notifToggle(icon: "sparkles", title: String(localized: "settings.notifications.story_reactions", defaultValue: "Réactions aux stories", bundle: .main), color: MeeshyColors.warningHex,
                        keyPath: \.storyReactionEnabled)

            notifToggle(icon: "arrowshape.turn.up.left.2.fill", title: String(localized: "settings.notifications.comment_replies", defaultValue: "Réponses aux commentaires", bundle: .main), color: MeeshyColors.brandDeepHex,
                        keyPath: \.commentReplyEnabled)

            notifToggle(icon: "hand.thumbsup.fill", title: String(localized: "settings.notifications.comment_likes", defaultValue: "J'aime sur les commentaires", bundle: .main), color: MeeshyColors.errorHex,
                        keyPath: \.commentLikeEnabled)

            notifToggle(icon: "person.2.fill", title: String(localized: "settings.notifications.friend_content", defaultValue: "Contenus des amis", bundle: .main), color: MeeshyColors.successHex,
                        keyPath: \.friendContentEnabled)

            notifToggle(icon: "trophy.fill", title: String(localized: "settings.notifications.game", defaultValue: "Jeu : duo, joute, voyage", bundle: .main), color: MeeshyColors.warningHex,
                        keyPath: \.gameEnabled)
        }
    }

    // MARK: - Qui est prévenu (#14062)

    private var circleNotifySection: some View {
        settingsSection(title: String(localized: "circleNotify.title", defaultValue: "Qui est prévenu", bundle: .main), icon: "person.3.fill", color: MeeshyColors.successHex) {
            CircleNotifySettingsContent(viewModel: circleNotify, accent: MeeshyColors.brandPrimary)
        }
        .task { await circleNotify.load() }
    }

    // MARK: - Display

    private var displaySection: some View {
        settingsSection(title: String(localized: "settings.notifications.display", defaultValue: "Affichage", bundle: .main), icon: "eye.fill", color: MeeshyColors.infoHex) {
            notifToggle(icon: "text.below.photo.fill", title: String(localized: "settings.notifications.preview", defaultValue: "Aperçu", bundle: .main), color: MeeshyColors.infoHex,
                        keyPath: \.showPreview)

            notifToggle(icon: "person.text.rectangle", title: String(localized: "settings.notifications.sender_name", defaultValue: "Nom de l'expéditeur", bundle: .main), color: MeeshyColors.trackingAccentHex,
                        keyPath: \.showSenderName)

            notifToggle(icon: "rectangle.stack.fill", title: String(localized: "settings.notifications.group_notifications", defaultValue: "Notifications de groupe", bundle: .main), color: MeeshyColors.brandPrimaryHex,
                        keyPath: \.groupNotifications)
        }
    }

    // MARK: - Do Not Disturb

    private var dndSection: some View {
        settingsSection(title: String(localized: "settings.notifications.dnd", defaultValue: "Ne pas déranger", bundle: .main), icon: "moon.fill", color: MeeshyColors.trackingAccentHex) {
            notifToggle(icon: "moon.zzz.fill", title: String(localized: "settings.notifications.dnd_enable", defaultValue: "Activer", bundle: .main), color: MeeshyColors.trackingAccentHex,
                        keyPath: \.dndEnabled)

            settingsRow(icon: "clock.fill", title: String(localized: "settings.notifications.dnd_start", defaultValue: "Début", bundle: .main), color: MeeshyColors.infoHex) {
                DatePicker("", selection: dndTimeBinding(\.dndStartTime), displayedComponents: .hourAndMinute)
                    .labelsHidden()
                    .tint(Color(hex: accentColor))
                    // The visible row title is a sibling element (row is not `.combine`d, so the
                    // Toggle rows stay tappable) → VoiceOver would announce only the field value
                    // ("22:00") with no context. Label mirrors the sibling toggles' pattern.
                    .accessibilityLabel(String(localized: "settings.notifications.dnd_start", defaultValue: "Début", bundle: .main))
            }

            settingsRow(icon: "clock.badge.checkmark", title: String(localized: "settings.notifications.dnd_end", defaultValue: "Fin", bundle: .main), color: MeeshyColors.brandPrimaryHex) {
                DatePicker("", selection: dndTimeBinding(\.dndEndTime), displayedComponents: .hourAndMinute)
                    .labelsHidden()
                    .tint(Color(hex: accentColor))
                    .accessibilityLabel(String(localized: "settings.notifications.dnd_end", defaultValue: "Fin", bundle: .main))
            }

            settingsRow(icon: "calendar", title: String(localized: "settings.notifications.dnd_days", defaultValue: "Jours", bundle: .main), color: MeeshyColors.warningHex) {
                dndDaysSelector
            }
        }
    }

    // MARK: - DnD Days Selector

    private var dndDaysSelector: some View {
        HStack(spacing: MeeshySpacing.xs) {
            ForEach(DndDay.allCases, id: \.self) { day in
                let isSelected = prefs.notification.dndDays.contains(day)
                Button {
                    HapticFeedback.light()
                    prefs.updateNotification { notif in
                        if isSelected {
                            notif.dndDays.removeAll { $0 == day }
                        } else {
                            notif.dndDays.append(day)
                        }
                    }
                } label: {
                    Text(dayLabel(day))
                        // Fixed size: single-letter label constrained inside a fixed
                        // 28×28 capsule — a scalable font would overflow the pill (doctrine 86i/93i).
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                        .foregroundStyle(isSelected ? Color.white : theme.textMuted)
                        .frame(width: 28, height: 28)
                        .background(
                            Capsule()
                                .fill(isSelected ? Color(hex: accentColor) : Color(hex: accentColor).opacity(0.15))
                        )
                }
                .accessibilityLabel(dayAccessibilityLabel(day))
                .accessibilityAddTraits(isSelected ? .isSelected : [])
            }
        }
    }

    // MARK: - DnD Time (DatePicker ↔ "HH:mm" persistence)

    /// Pilote un `DatePicker(.hourAndMinute)` sur un champ `String` "HH:mm"
    /// (`dndStartTime`/`dndEndTime`) — remplace l'ancien `TextField` libre
    /// dont toute saisie ≠ "HH:mm" désactivait silencieusement la fenêtre
    /// DnD (`UserNotificationPreferences+Filter.parseTime`, strict).
    private func dndTimeBinding(_ keyPath: WritableKeyPath<UserNotificationPreferences, String>) -> Binding<Date> {
        Binding(
            get: { Self.dndDate(from: prefs.notification[keyPath: keyPath]) },
            set: { newDate in
                prefs.updateNotification { $0[keyPath: keyPath] = Self.formattedDndTime(from: newDate) }
            }
        )
    }

    /// Parse "HH:mm" en `Date` ancrée sur `referenceDate`, pour piloter le
    /// DatePicker. Retombe sur minuit si la chaîne est invalide (migration
    /// depuis une valeur posée par l'ancien TextField libre).
    /// `nonisolated`: pure, no actor-isolated state.
    nonisolated static func dndDate(from hhmm: String, referenceDate: Date = Date(), calendar: Calendar = .current) -> Date {
        let components = hhmm.split(separator: ":")
        guard components.count == 2,
              let hour = Int(components[0]), (0...23).contains(hour),
              let minute = Int(components[1]), (0...59).contains(minute) else {
            return calendar.startOfDay(for: referenceDate)
        }
        return calendar.date(bySettingHour: hour, minute: minute, second: 0, of: referenceDate)
            ?? calendar.startOfDay(for: referenceDate)
    }

    /// Formate une `Date` en "HH:mm" (2 chiffres chacun) pour persistance —
    /// symétrique de `dndDate(from:)`, matche le format lu par
    /// `UserNotificationPreferences.isInDoNotDisturbWindow`.
    /// `nonisolated`: pure, no actor-isolated state.
    nonisolated static func formattedDndTime(from date: Date, calendar: Calendar = .current) -> String {
        let hour = calendar.component(.hour, from: date)
        let minute = calendar.component(.minute, from: date)
        return String(format: "%02d:%02d", hour, minute)
    }

    // MARK: - Helpers

    private func dayLabel(_ day: DndDay) -> String {
        switch day {
        case .mon: return String(localized: "common.day.mon.short", defaultValue: "L", bundle: .main)
        case .tue: return String(localized: "common.day.tue.short", defaultValue: "M", bundle: .main)
        case .wed: return String(localized: "common.day.wed.short", defaultValue: "M", bundle: .main)
        case .thu: return String(localized: "common.day.thu.short", defaultValue: "J", bundle: .main)
        case .fri: return String(localized: "common.day.fri.short", defaultValue: "V", bundle: .main)
        case .sat: return String(localized: "common.day.sat.short", defaultValue: "S", bundle: .main)
        case .sun: return String(localized: "common.day.sun.short", defaultValue: "D", bundle: .main)
        }
    }

    private func dayAccessibilityLabel(_ day: DndDay) -> String {
        switch day {
        case .mon: return String(localized: "common.day.mon", defaultValue: "Lundi", bundle: .main)
        case .tue: return String(localized: "common.day.tue", defaultValue: "Mardi", bundle: .main)
        case .wed: return String(localized: "common.day.wed", defaultValue: "Mercredi", bundle: .main)
        case .thu: return String(localized: "common.day.thu", defaultValue: "Jeudi", bundle: .main)
        case .fri: return String(localized: "common.day.fri", defaultValue: "Vendredi", bundle: .main)
        case .sat: return String(localized: "common.day.sat", defaultValue: "Samedi", bundle: .main)
        case .sun: return String(localized: "common.day.sun", defaultValue: "Dimanche", bundle: .main)
        }
    }

    private func notifToggle(
        icon: String,
        title: String,
        color: String,
        keyPath: WritableKeyPath<UserNotificationPreferences, Bool>
    ) -> some View {
        settingsRow(icon: icon, title: title, color: color) {
            Toggle("", isOn: Binding(
                get: { prefs.notification[keyPath: keyPath] },
                set: { val in prefs.updateNotification { $0[keyPath: keyPath] = val } }
            ))
            .labelsHidden()
            .tint(Color(hex: accentColor))
            .accessibilityLabel(title)
        }
    }

    // MARK: - Reusable Components

    private func settingsSection<Content: View>(
        title: String,
        icon: String,
        color: String,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.xsPlus) {
                Image(systemName: icon)
                    .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
                    .foregroundStyle(Color(hex: color))
                    .accessibilityHidden(true)
                Text(title.uppercased())
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .bold, design: .rounded))
                    .foregroundColor(Color(hex: color))
                    .tracking(1.2)
            }
            .padding(.leading, MeeshySpacing.xs)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)

            VStack(spacing: 0) {
                content()
            }
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                    .fill(theme.surfaceGradient(tint: color))
                    .overlay(
                        RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                            .stroke(theme.border(tint: color), lineWidth: 1)
                    )
            )
        }
    }

    private func settingsRow<Trailing: View>(
        icon: String,
        title: String,
        color: String,
        @ViewBuilder trailing: () -> Trailing
    ) -> some View {
        HStack(spacing: MeeshySpacing.md) {
            Image(systemName: icon)
                // Fixed size: decorative glyph constrained inside a fixed 28×28 badge —
                // a scalable font would overflow the tinted square (doctrine 74i/86i).
                .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .medium))
                .foregroundStyle(Color(hex: color))
                .frame(width: 28, height: 28)
                .background(
                    RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                        .fill(Color(hex: color).opacity(0.12))
                )
                .accessibilityHidden(true)

            Text(title)
                .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .medium))
                .foregroundStyle(theme.textPrimary)

            Spacer()

            trailing()
        }
        .padding(.horizontal, MeeshySpacing.mdPlus)
        .padding(.vertical, MeeshySpacing.smPlus)
    }
}
