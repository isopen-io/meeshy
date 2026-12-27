import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce que rend la cascade du journal d'un appel (A1.13) : le journal servi, rien de gardé, ou un serveur
/// injoignable — ce dernier se réessaie, il ne se lit jamais « Aucune transcription ».
enum CallTranscriptReplay: Equatable {
    case served(CallTranscript)
    case nothingKept
    case unreachable

    var transcript: CallTranscript? {
        guard case .served(let transcript) = self else { return nil }
        return transcript
    }

    /// Un refus (je n'étais pas de l'appel) ou un appel inconnu disent que rien n'est à lire, comme Android
    /// (`CallTranscriptState.forFailure`) ; tout autre échec — réseau coupé, serveur en panne — se réessaie.
    /// La cause se lit par la loi unique `ContentFetchFailure`.
    static func failing(_ error: Error) -> CallTranscriptReplay {
        ContentFetchFailure.classify(error).isAbsence ? .nothingKept : .unreachable
    }
}

/// Loads a call's transcript: the encrypted local cache first, the server
/// replay as fallback, re-seeding the cache.
/// App-side cascade (SDK Purity). Shared by both call detail sheets (#8698).
enum CallTranscriptLoader {
    static func load(callId: String) async -> CallTranscript? {
        await replay(callId: callId).transcript
    }

    static func replay(callId: String) async -> CallTranscriptReplay {
        if let local = await CallTranscriptStore.shared.transcript(for: callId) { return .served(local) }
        return await fetchRemote(callId: callId)
    }

    /// Fallback distant du replay : mappe le DTO wire vers le domaine `CallTranscript`, chaque phrase servie
    /// au Prisme du lecteur (`replayedSegment`). Le transcript récupéré en entier est ré-ensemencé dans le
    /// cache local chiffré.
    private static func fetchRemote(callId: String) async -> CallTranscriptReplay {
        let remote: APICallTranscript
        do {
            remote = try await CallTranscriptRemoteService.shared.transcript(callId: callId)
        } catch {
            return .failing(error)
        }
        guard !remote.segments.isEmpty || !(remote.captures ?? []).isEmpty else { return .nothingKept }
        let localUser = AuthManager.shared.currentUser
        let localUserId = localUser?.id ?? ""
        let localName = CallJournalAfterCall.youLabel
        let readerPrism = ReaderPrism.resolve(for: localUser)
        let fetched = CallTranscript(
            callId: remote.callId,
            conversationId: remote.conversationId,
            callStartedAt: remote.callStartedAt,
            segments: remote.segments.map {
                replayedSegment($0, localUserId: localUserId, localName: localName, readerPrism: readerPrism)
            },
            captures: CallTranscriptCaptureMapping.captures(remote.captures ?? [], localUserId: localUserId, localName: localName)
        )
        if cachesReplay(hasMore: remote.hasMore) {
            await CallTranscriptStore.shared.saveMerging(fetched)
        }
        return .served(fetched)
    }

    /// A1.7 — une phrase relue du serveur. La traduction servie descend le Prisme STRICT du lecteur
    /// (`ReaderPrism.resolve`, rangs 1 → 4) par la descente unique `PrismTranslationResolver` : la première
    /// langue du lecteur servie gagne, la langue d'origine concourant à son rang ; aucune correspondance ⇒
    /// l'original (`nil`), jamais `translations.first` ni la seule langue de rang 1. Ma phrase dit « Vous »
    /// et n'est jamais traduite pour moi.
    static func replayedSegment(
        _ segment: APICallTranscriptSegment,
        localUserId: String,
        localName: String,
        readerPrism: [String]
    ) -> CallTranscriptSegment {
        let isLocal = CallJournalAfterCall.isMine(userId: segment.speakerId, localUserId: localUserId)
        let translation = isLocal ? nil : PrismTranslationResolver.resolve(
            originalLanguage: segment.language,
            candidates: segment.translations.map { PrismCandidate(language: $0.targetLanguage, value: $0.translatedText) },
            preferredLanguages: readerPrism
        )
        return CallTranscriptSegment(
            speakerId: segment.speakerId,
            speakerName: isLocal
                ? localName
                : (segment.speakerDisplayName
                    ?? String(localized: "call.transcript.participant", defaultValue: "Participant", bundle: .main)),
            isLocal: isLocal,
            text: segment.text,
            translatedText: translation?.text,
            translatedLanguage: translation?.language,
            language: segment.language,
            capturedAt: Date(timeIntervalSince1970: Double(segment.capturedAtMs) / 1000)
        )
    }

    /// A1.6 — un replay lu jusqu'au bout se range au cache, en une écriture ; celui que la borne de pages
    /// a coupé s'affiche sans s'y ranger, pour que la prochaine ouverture relise la suite.
    static func cachesReplay(hasMore: Bool?) -> Bool {
        hasMore != true
    }
}

/// Les décisions pures du journal d'après l'appel (A1.8 · A1.11 · A1.15 · A2.3, #17864) : l'original
/// sous chaque traduction, la bascule seulement quand une phrase est traduite, mes lignes sous « Vous »,
/// et la mention de conservation qui dit vrai selon le régime de la conversation.
enum CallJournalAfterCall {
    static var youLabel: String {
        String(localized: "call.transcript.you", defaultValue: "Vous", bundle: .main)
    }

    /// Mes lignes disent « Vous », quel que soit le nom gravé à la fin de l'appel ou au replay ; celles des
    /// autres gardent le leur.
    static func authorName(speakerName: String, isMine: Bool, you: String) -> String {
        isMine ? you : speakerName
    }

    static func isMine(userId: String, localUserId: String) -> Bool {
        !localUserId.isEmpty && userId == localUserId
    }

    /// Les deux lignes d'une phrase après l'appel (loi 7, #17862). Par défaut la traduction en tête et
    /// « Original · … » dessous (#17340) ; « Voir l'original » INVERSE : l'original en tête, « Traduit · … »
    /// dessous. Rien ne disparaît. Ma phrase et une phrase sans traduction restent seules dans les deux états.
    static func lines(for segment: CallTranscriptSegment, showsOriginal: Bool) -> CallJournalLines {
        guard servesTranslation(segment), let translated = segment.translatedText else {
            return CallJournalLines(primary: segment.text, primaryIsTranslation: false, below: nil)
        }
        return showsOriginal
            ? CallJournalLines(primary: segment.text, primaryIsTranslation: false, below: CallJournalLines.Below(kind: .translated, text: translated))
            : CallJournalLines(primary: translated, primaryIsTranslation: true, below: CallJournalLines.Below(kind: .original, text: segment.text))
    }

    /// A1.18 — les deux états d'une phrase traduite se SUPERPOSENT : la phrase garde la hauteur du plus haut,
    /// « Voir l'original » ne fait que fondre leurs opacités, et aucune phrase ne glisse. Une phrase sans
    /// traduction n'a qu'un état, toujours montré.
    static func layers(for segment: CallTranscriptSegment, showsOriginal: Bool) -> [CallJournalLayer] {
        guard servesTranslation(segment) else {
            return [CallJournalLayer(lines: lines(for: segment, showsOriginal: showsOriginal), isShown: true)]
        }
        return [false, true].map { state in
            CallJournalLayer(lines: lines(for: segment, showsOriginal: state), isShown: state == showsOriginal)
        }
    }

    /// Le pied du journal : « Voir l'original », puis « Voir la traduction » une fois la bascule posée.
    static func toggleLabel(showsOriginal: Bool) -> String {
        showsOriginal
            ? String(localized: "call.transcript.toggle.showTranslation", defaultValue: "Voir la traduction", bundle: .main)
            : String(localized: "call.transcript.toggle.showOriginal", defaultValue: "Voir l'original", bundle: .main)
    }

    /// Le lecteur d'écran lit la ligne principale, puis « Traduit : … » ou « Original : … ».
    static func spokenLabel(name: String, elapsed: String, lines: CallJournalLines) -> String {
        let spoken = "\(name), \(elapsed) : \(lines.primary)"
        guard let below = lines.below else { return spoken }
        return "\(spoken). \(below.kind.label) : \(below.text)"
    }

    /// La bascule « Voir l'original » n'a de sens que si au moins une phrase sert une traduction.
    static func offersOriginalToggle(_ segments: [CallTranscriptSegment]) -> Bool {
        segments.contains(where: servesTranslation)
    }

    static func servesTranslation(_ segment: CallTranscriptSegment) -> Bool {
        guard !segment.isLocal, let translated = segment.translatedText else { return false }
        return !translated.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Ce que l'appareil et le serveur gardent d'un appel : chiffré de bout en bout, rien ne quitte
    /// l'appareil ; en clair, le serveur garde les phrases finales pour le journal ; régime inconnu,
    /// la mention n'affirme rien.
    static func retentionNotice(for gate: CallCaptionsGate) -> CallTranscriptRetentionNotice {
        switch gate {
        case .endToEnd: return .deviceOnly
        case .open: return .serverKeepsFinalSentences
        case .unresolved: return .hidden
        }
    }
}

/// Ce que la ligne dessous d'une phrase contient : son original ou sa traduction.
enum CallJournalLineKind: Equatable {
    case original
    case translated

    var label: String {
        switch self {
        case .original: return CallCaptionsCopy.original
        case .translated: return CallCaptionsCopy.translated
        }
    }
}

/// La ligne principale d'une phrase et, quand elle en a une, la ligne dessous.
struct CallJournalLines: Equatable {
    struct Below: Equatable {
        let kind: CallJournalLineKind
        let text: String
    }

    let primary: String
    let primaryIsTranslation: Bool
    let below: Below?
}

/// Un état d'une phrase, posé dans sa pile : montré, ou gardé invisible pour tenir la hauteur (A1.18).
struct CallJournalLayer: Equatable {
    let lines: CallJournalLines
    let isShown: Bool
}

enum CallTranscriptRetentionNotice: Equatable {
    case deviceOnly
    case serverKeepsFinalSentences
    case hidden

    var text: String? {
        switch self {
        case .deviceOnly:
            return String(localized: "call.transcript.disclaimer.endToEnd", defaultValue: "Transcription gardée sur cet appareil seulement : rien ne quitte une conversation chiffrée de bout en bout.", bundle: .main)
        case .serverKeepsFinalSentences:
            return String(localized: "call.transcript.disclaimer.server", defaultValue: "Transcription gardée sur cet appareil et, pour les phrases finales, sur le serveur Meeshy.", bundle: .main)
        case .hidden:
            return nil
        }
    }

    /// Le détail secondaire derrière le (i) : où d'autre la transcription se retrouve. La phrase de
    /// conservation reste visible au repos (règle 7) ; la note ne porte que le cas limite.
    var infoNote: MeeshyInfoNote? {
        guard self != .hidden else { return nil }
        return MeeshyInfoNote(
            question: String(localized: "call.transcript.disclaimer.question", defaultValue: "Où se retrouve cette transcription ?", bundle: .main),
            text: String(localized: "call.transcript.disclaimer.note", defaultValue: "Elle peut figurer dans une sauvegarde iCloud ou Finder de cet appareil. Elle inclut les paroles de votre interlocuteur, telles que reçues pendant l'appel.", bundle: .main)
        )
    }
}

/// « Transcription » of a call — shared by the call-log detail
/// (`CallDetailSheet`) and the in-chat call notice detail
/// (`CallSummaryDetailSheet`), so the two never drift (#8698).
struct CallTranscriptSection: View {
    let transcript: CallTranscript
    let accentHex: String
    let tint: Color
    let onDeleted: () -> Void
    /// #19687 — sous la carte du fil, la liste tient dans cette hauteur et défile seule ; `nil` (feuilles,
    /// qui défilent déjà) ⇒ hauteur naturelle.
    var listMaxHeight: CGFloat? = nil

    @State private var naturalListHeight: CGFloat = 0
    /// Le journal s'ouvre sur la version que le réglage du lecteur dit ; l'autre reste à un toucher (#26318).
    @State private var showOriginalText = ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .transcript).isEmpty
    @State private var showDeleteConfirmation = false
    @State private var retentionNotice: CallTranscriptRetentionNotice = .hidden
    @State private var openNoteID: String?
    private let localUserId = AuthManager.shared.currentUser?.id ?? ""
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @ResolvedThemePalette private var theme

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            Text(String(localized: "calls.detail.transcript", defaultValue: "Transcription", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                .foregroundStyle(theme.textPrimary)

            journalList
            .adaptiveGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous), tint: tint.opacity(MeeshyOpacity.subtle))

            if CallJournalAfterCall.offersOriginalToggle(transcript.segments) {
                originalToggle
            }

            if let notice = retentionNotice.text {
                MeeshyInfoNoted(note: retentionNotice.infoNote, openNoteID: $openNoteID, tint: theme.textMuted) {
                    Text(notice)
                        .font(.caption2)
                        .foregroundStyle(theme.textMuted)
                }
                .transition(.opacity)
            }

            Button(role: .destructive) {
                showDeleteConfirmation = true
            } label: {
                Text(String(localized: "call.transcript.delete", defaultValue: "Supprimer ce transcript", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
            }
            .alert(String(localized: "call.transcript.delete.confirm.title", defaultValue: "Supprimer ce transcript ?", bundle: .main), isPresented: $showDeleteConfirmation) {
                Button(String(localized: "call.transcript.delete", defaultValue: "Supprimer ce transcript", bundle: .main), role: .destructive) {
                    Task {
                        await CallTranscriptStore.shared.invalidate(for: transcript.callId)
                        onDeleted()
                    }
                }
                Button(String(localized: "story.composer.cancelAction", defaultValue: "Annuler", bundle: .main), role: .cancel) {}
            } message: {
                Text(String(localized: "call.transcript.delete.confirm.message", defaultValue: "Cette action est définitive.", bundle: .main))
            }
        }
        .animation(MeeshyMotion.animation(.rise, reduce: reduceMotion), value: retentionNotice)
        .task(id: transcript.conversationId) {
            let gate = await CallCaptionsGateResolver().gate(conversationId: transcript.conversationId)
            retentionNotice = CallJournalAfterCall.retentionNotice(for: gate)
        }
    }

    /// « Voir l'original » au pied du journal : une bascule pour tout l'appel qui inverse les deux lignes de
    /// chaque phrase traduite, en fondu (#17862, #17895). « Voir la traduction » rend l'état par défaut. Aucune
    /// transaction autour de la bascule : seules les opacités s'animent, la mise en page ne bouge pas (A1.18).
    private var originalToggle: some View {
        Button {
            showOriginalText.toggle()
        } label: {
            Text(CallJournalAfterCall.toggleLabel(showsOriginal: showOriginalText))
                .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                .foregroundStyle(Color(hex: accentHex))
                .contentTransition(.opacity)
                .animation(MeeshyMotion.animation(.rise, reduce: reduceMotion), value: showOriginalText)
                .meeshyTapTarget()
                .padding(.vertical, -MeeshyTapTarget.inset(forVisualSide: 17))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(showOriginalText ? .isSelected : [])
    }

    /// #19687 — bornée sous la carte du fil, la liste ENTIÈRE défile seule ; ailleurs, elle garde sa hauteur.
    @ViewBuilder private var journalList: some View {
        if let limit = listMaxHeight {
            ScrollView(.vertical) {
                journalRows
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { naturalListHeight = $0 }
            }
            .frame(height: CallJournalUnderCardSizing.listHeight(natural: naturalListHeight, limit: limit))
        } else {
            journalRows
        }
    }

    private var journalRows: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.smPlus) {
            // id: \.offset, not \.capturedAt (recommended, plan review) — saveMerging's dedup
            // key deliberately allows two segments to share a capturedAt (different
            // speaker/text at the same instant), which would collide as a ForEach id.
            ForEach(Array(journal.enumerated()), id: \.offset) { _, item in
                switch item {
                case .speech(let segment):
                    transcriptRow(segment, callStartedAt: transcript.callStartedAt)
                case .capture(let capture):
                    captureRow(capture, callStartedAt: transcript.callStartedAt)
                }
            }
        }
        .padding(MeeshySpacing.md)
    }

    /// #16665 — les captures à leur heure parmi les phrases, comme pendant l'appel.
    private var journal: [CallJournalItem<CallTranscriptSegment>] {
        CallJournalTimeline.merged(transcript.segments, time: \.capturedAt, captures: transcript.captures)
    }

    /// « Awa · a capturé l'écran » : le pseudo à sa couleur, la phrase en encre
    /// secondaire, jamais colorée ; une borne d'enregistrement ne nomme personne.
    private func captureRow(_ capture: CallTranscriptCapture, callStartedAt: Date) -> some View {
        let elapsedLabel = CallManager.formatDuration(max(0, capture.capturedAt.timeIntervalSince(callStartedAt)))
        let capturer = CallJournalAfterCall.authorName(
            speakerName: capture.displayName,
            isMine: CallJournalAfterCall.isMine(userId: capture.userId, localUserId: localUserId),
            you: CallJournalAfterCall.youLabel
        )
        let name = capture.kind.namesCapturer ? CallCaptureJournalCopy.who(capturer) : ""
        let phrase = CallCaptureJournalCopy.phrase(capture.kind)
        return HStack(alignment: .firstTextBaseline, spacing: MeeshySpacing.xsPlus) {
            CallJournalLineIcon(symbol: CallCaptureJournalCopy.symbol(capture.kind), color: theme.textSecondary)
            CallCaptureSentence.text(name: name, nameColor: authorColor(capture.userId), tail: phrase, tailColor: theme.textSecondary)
            Spacer()
            Text(elapsedLabel)
                .font(.caption2.monospacedDigit())
                .foregroundStyle(theme.textMuted)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([name, phrase, elapsedLabel].filter { !$0.isEmpty }.joined(separator: ", "))
    }

    private func transcriptRow(_ segment: CallTranscriptSegment, callStartedAt: Date) -> some View {
        let elapsed = segment.capturedAt.timeIntervalSince(callStartedAt)
        let elapsedLabel = CallManager.formatDuration(max(0, elapsed))
        let speakerColor = authorColor(segment.speakerId)
        let lines = CallJournalAfterCall.lines(for: segment, showsOriginal: showOriginalText)
        let name = CallJournalAfterCall.authorName(speakerName: segment.speakerName, isMine: segment.isLocal, you: CallJournalAfterCall.youLabel)
        return VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
            HStack(spacing: MeeshySpacing.xsPlus) {
                Text(name)
                    .font(.caption.weight(.semibold))
                    .foregroundColor(speakerColor)
                Spacer()
                Text(elapsedLabel)
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(theme.textMuted)
            }
            ZStack(alignment: .topLeading) {
                ForEach(Array(CallJournalAfterCall.layers(for: segment, showsOriginal: showOriginalText).enumerated()), id: \.offset) { _, layer in
                    sentenceLines(layer.lines, speakerColor: speakerColor)
                        .opacity(layer.isShown ? 1 : 0)
                        .accessibilityHidden(!layer.isShown)
                        .animation(MeeshyMotion.animation(.rise, reduce: reduceMotion), value: showOriginalText)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(CallJournalAfterCall.spokenLabel(name: name, elapsed: elapsedLabel, lines: lines))
    }

    /// La ligne principale d'une phrase et, quand elle en a une, la ligne dessous (« Original · » / « Traduit · »).
    private func sentenceLines(_ lines: CallJournalLines, speakerColor: Color) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
            Text(lines.primary)
                .font(.callout)
                .foregroundStyle(lines.primaryIsTranslation ? speakerColor : theme.textPrimary)
                .contentTransition(.opacity)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let below = lines.below {
                CallOriginalBelowText(text: below.text, kind: below.kind, ink: theme.textSecondary)
            }
        }
    }

    /// La couleur d'une personne, la même avant et après la fin de l'appel,
    /// adaptée au schéma du fil (loi 4).
    private func authorColor(_ userId: String) -> Color {
        Color(hex: CallSpeakerColor.hex(for: userId, mode: theme.mode))
    }
}
