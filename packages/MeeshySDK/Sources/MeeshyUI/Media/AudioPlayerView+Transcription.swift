import SwiftUI
import MeeshySDK

// MARK: - AudioPlayerView — Transcription block
//
// Extrait de AudioPlayerView.swift (budget de taille, #4950 / D-AUDIO-03) :
// le bloc de transcription (shimmer, texte karaoké, bouton Transcrire — le
// seul, #21889), son pied (drapeaux et dépliant, #26780) et ses helpers purs. Tous les `@State` qu'il lit
// ou mute (`isTranscribing`, `unfoldedTranscriptId`)
// restent déclarés dans le struct principal
// (une extension ne peut pas porter de propriété stockée) et sont devenus
// `internal` là-bas pour rester lisibles/mutables ici — même règle pour
// `player`, `isDark`, `accent`, `chromePlan`. Aucun trait ne sépare l'onde du
// bloc de transcription (#21749).

extension AudioPlayerView {

    /// Habillage typographique de la transcription à plat — guillemets
    /// français, espaces insécables (maquette Focal « … »). Pur, testable.
    nonisolated public static func flatTranscriptionQuote(_ text: String) -> String {
        "\u{00AB}\u{00A0}\(text)\u{00A0}\u{00BB}"
    }

    var displaySegments: [TranscriptionDisplaySegment] {
        AudioPlayerView.resolveDisplaySegments(
            selectedLanguage: selectedAudioLanguage,
            transcription: transcription,
            translatedAudios: translatedAudios
        )
    }

    /// Pure resolution of the transcription strip segments. Falls back to a
    /// single synthesized segment from the full text when the per-segment
    /// list is empty — symmetrically for the original transcription AND for a
    /// selected translated audio (otherwise stub-segment translated audios
    /// would render a blank strip).
    nonisolated public static func resolveDisplaySegments(
        selectedLanguage: String,
        transcription: MessageTranscription?,
        translatedAudios: [MessageTranslatedAudio]
    ) -> [TranscriptionDisplaySegment] {
        if selectedLanguage != "orig",
           let translated = translatedAudios.first(where: {
               $0.targetLanguage.lowercased() == selectedLanguage.lowercased()
           }) {
            let builtTranslated = TranscriptionDisplaySegment.buildFrom(segments: translated.segments)
            if builtTranslated.isEmpty,
               !translated.transcription.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return [TranscriptionDisplaySegment(
                    text: translated.transcription,
                    startTime: 0,
                    endTime: Double(translated.durationMs) / 1000.0,
                    speakerId: nil,
                    speakerColor: TranscriptionDisplaySegment.speakerPalette[0]
                )]
            }
            return builtTranslated
        }
        guard let t = transcription else { return [] }
        let built = TranscriptionDisplaySegment.buildFrom(t)
        if built.isEmpty, !t.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return [TranscriptionDisplaySegment(
                text: t.text,
                startTime: 0,
                endTime: Double(t.durationMs ?? 0) / 1000.0,
                speakerId: nil,
                speakerColor: TranscriptionDisplaySegment.speakerPalette[0]
            )]
        }
        return built
    }

    /// Le texte — ou son attente, ou « Transcrire » —, puis son pied (#26780) : les drapeaux des langues du vocal, là que
    /// le texte soit affiché, replié ou masqué, et le dépliant d'une transcription longue.
    @ViewBuilder
    var transcriptSection: some View {
        let displaySegments = self.displaySegments
        let folded: VoiceTranscriptLaw.Folded? = chromePlan.foldsTranscription
            ? VoiceTranscriptLaw.fold(displaySegments.map(\.text))
            : nil
        if chromePlan.rendersFlatTranscription {
            flatTranscriptionBlock(displaySegments, folded: folded)
        } else {
            transcriptionBlock(displaySegments, folded: folded)
        }
        transcriptFoot(unfolds: folded?.isLong == true && showsTranscript(displaySegments))
    }

    /// Bloc de transcription : trois états mutuellement exclusifs (transition
    /// animée par `withAnimation` sur les state changes) :
    /// 1. `(isTranscribing || reserveTranscriptionHeight) && displaySegments.isEmpty`
    ///    → shimmer skeleton (3 lignes qui pulsent). `isTranscribing` couvre la
    ///    requête déclenchée localement (tap "Transcrire") ;
    ///    `reserveTranscriptionHeight` (D-AUDIO-03, #4950) couvre la fenêtre
    ///    PASSIVE d'un audio reçu récemment sans transcription encore posée —
    ///    sans elle, le bloc ne rendait RIEN tant que le serveur n'avait pas
    ///    répondu, et la hauteur de la bulle sautait à l'arrivée du texte.
    /// 2. `!displaySegments.isEmpty` → texte transcrit, sans aucun bouton
    ///    (#21889 : une transcription affichée n'offre pas « Retranscrire »).
    /// 3. `onRequestTranscription != nil` → bouton "Transcrire" initial.
    ///
    /// `isTranscribing` est reset automatiquement par `.onChange(of: transcription)`
    /// quand la transcription arrive du serveur, ce qui déclenche la transition
    /// fluide skeleton → texte sans flash intermédiaire ; `reserveTranscriptionHeight`
    /// se retire de son côté dès que `displaySegments` n'est plus vide (branche 1
    /// exige les deux conditions).
    /// **Ne rend jamais le `bottomSlot`** — il est ancré par `mainPlayer`.
    @ViewBuilder
    private func transcriptionBlock(
        _ displaySegments: [TranscriptionDisplaySegment],
        folded: VoiceTranscriptLaw.Folded?
    ) -> some View {
        if (isTranscribing || reserveTranscriptionHeight) && displaySegments.isEmpty {
            transcriptionShimmer
                .padding(.bottom, MeeshySpacing.xsPlus)
                .transition(.opacity)
        } else if AudioTranscriptionReveal.shouldShowRevealCTA(
            hasSegments: !displaySegments.isEmpty,
            autoReveal: autoRevealTranscription,
            manuallyRevealed: hasManuallyRevealedTranscription
        ) {
            // #4956 — la transcription existe déjà (le serveur l'a produite,
            // au besoin pour les traductions) mais l'utilisateur a désactivé
            // son affichage automatique sur les messages reçus. Même CTA que
            // l'absence de transcription (même mot, même icône — cohérence
            // de positionnement) ; le tap ne fait que révéler, aucune requête
            // n'est émise.
            transcriptionCTAButton(
                transcriptionDisplayed: false,
                horizontalPadding: MeeshySpacing.md
            ) {
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                    hasManuallyRevealedTranscription = true
                }
            }
            .transition(.opacity)
        } else if !displaySegments.isEmpty {
            inlineFlowTranscription(segments: readableSegments(displaySegments, folded: folded), of: displaySegments)
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.vertical, MeeshySpacing.sm)
                .padding(.bottom, MeeshySpacing.xsPlus)
                .transition(.opacity)
        } else if let onRequest = onRequestTranscription {
            // No transcription yet AND none in flight: the "Transcribe"
            // affordance, which disappears for good once a transcription
            // lands (#21889).
            transcriptionCTAButton(
                transcriptionDisplayed: false,
                horizontalPadding: MeeshySpacing.md
            ) {
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                    isTranscribing = true
                }
                onRequest()
            }
            .transition(.opacity)
        }
    }

    /// Transcription À PLAT des tenues `.flatMinimal` / `.flatFocused`
    /// (maquette Focal). Tenue minimale : texte statique en italique entre
    /// guillemets français, tronqué (`flatTranscriptionLineLimit`), aucune
    /// affordance. Tenue complète (`flatTranscriptionFollowsPlayback`) : le
    /// MÊME bloc karaoké que la carte (`inlineFlowTranscription`) — segments
    /// interactifs (tap = seek), surlignage synchronisé sur la lecture, et
    /// les segments suivent déjà la langue sélectionnée
    /// (`resolveDisplaySegments`) : basculer le drapeau bascule le texte ET
    /// la piste surlignée d'un même mouvement.
    ///
    /// N'honore PAS `reserveTranscriptionHeight` (D-AUDIO-03 est scopé aux
    /// bulles de conversation, tenue `.card` — voir `transcriptionBlock`) :
    /// aucun site d'appel de cette tenue (posts, reels, commentaires) ne le
    /// passe aujourd'hui.
    @ViewBuilder
    private func flatTranscriptionBlock(
        _ displaySegments: [TranscriptionDisplaySegment],
        folded: VoiceTranscriptLaw.Folded?
    ) -> some View {
        if isTranscribing && displaySegments.isEmpty {
            transcriptionShimmer
                .padding(.top, MeeshySpacing.xxs)
                .transition(.opacity)
        } else if !displaySegments.isEmpty {
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                if chromePlan.flatTranscriptionFollowsPlayback {
                    inlineFlowTranscription(segments: readableSegments(displaySegments, folded: folded), of: displaySegments)
                } else {
                    Text(Self.flatTranscriptionQuote(displaySegments.map(\.text).joined(separator: " ")))
                        .font(MeeshyFont.relative(MeeshyFont.smallSize))
                        .italic()
                        .foregroundColor(isDark ? .white.opacity(0.55) : .black.opacity(0.5))
                        .lineLimit(chromePlan.flatTranscriptionLineLimit)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.top, MeeshySpacing.xxs)
            .transition(.opacity)
        } else if chromePlan.showsTranscribeCTA, let onRequest = onRequestTranscription {
            transcriptionCTAButton(
                transcriptionDisplayed: false,
                horizontalPadding: 0
            ) {
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                    isTranscribing = true
                }
                onRequest()
            }
            .transition(.opacity)
        }
    }

    /// Shimmer placeholder displayed while a transcription request is in flight.
    /// Three rounded lines (the third truncated to ~120pt) swept by
    /// `LoadingSheen`, the SDK's unique loading sheen (#9869) — it stays
    /// static under Reduce Motion (system or in-app) and stops off screen.
    @ViewBuilder
    private var transcriptionShimmer: some View {
        let lineColor: Color = isDark ? Color.white.opacity(0.10) : Color.black.opacity(0.08)
        let sheenTint: Color = isDark ? Color.white.opacity(0.18) : Color.black.opacity(0.10)
        VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
            shimmerLine(color: lineColor, width: nil)
            shimmerLine(color: lineColor, width: nil)
            shimmerLine(color: lineColor, width: 120)
        }
        .modifier(LoadingSheen(style: LoadingSheenStyle(
            tint: sheenTint,
            band: .fraction(0.6),
            duration: 1.5,
            masksToContent: true
        )))
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.sm)
        .accessibilityLabel(Text(String(
            localized: "media.audio.transcribing",
            defaultValue: "Transcription en cours",
            bundle: .module
        )))
    }

    private func shimmerLine(color: Color, width: CGFloat?) -> some View {
        RoundedRectangle(cornerRadius: MeeshyRadius.xxs)
            .fill(color)
            .frame(width: width, height: 9)
            .frame(maxWidth: width == nil ? .infinity : nil, alignment: .leading)
    }

    // MARK: - Pied de la transcription (#26780)

    /// Le texte est à l'écran : ni son attente, ni le bouton « Transcrire ».
    private func showsTranscript(_ displaySegments: [TranscriptionDisplaySegment]) -> Bool {
        guard !displaySegments.isEmpty else { return false }
        return chromePlan.rendersFlatTranscription || !AudioTranscriptionReveal.shouldShowRevealCTA(
            hasSegments: true,
            autoReveal: autoRevealTranscription,
            manuallyRevealed: hasManuallyRevealedTranscription
        )
    }

    @ViewBuilder
    private func transcriptFoot(unfolds: Bool) -> some View {
        let languages = Self.offeredLanguages(origin: languageChoice?.origin, translatedAudios: translatedAudios)
        if unfolds || !languages.isEmpty {
            AudioTranscriptFoot(
                languages: languages,
                activeLanguage: Self.heardLanguage(
                    selected: selectedAudioLanguage, origin: languageChoice?.origin, translatedAudios: translatedAudios
                ),
                unfolding: unfolds
                    ? AudioTranscriptFoot.Unfolding(isExpanded: isTranscriptUnfolded, toggle: { toggleTranscript() })
                    : nil,
                accent: accent,
                isDark: isDark,
                onSelect: { languageChoice?.select($0) }
            )
            .padding(.horizontal, chromePlan.showsCardBackground ? MeeshySpacing.md : 0)
            .padding(.bottom, MeeshySpacing.xs)
        }
    }

    /// Changer de langue ne le change pas : seul le bouton du pied le bascule.
    private var isTranscriptUnfolded: Bool { unfoldedTranscriptId == attachment.id }

    /// La hauteur suit par la même animation que `body` : la cellule du fil se remesure d'un seul mouvement.
    private func toggleTranscript() {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            unfoldedTranscriptId = isTranscriptUnfolded ? nil : attachment.id
        }
    }

    /// Les langues qu'on peut entendre : une piste sans fichier n'en est pas une.
    nonisolated static func offeredLanguages(origin: String?, translatedAudios: [MessageTranslatedAudio]) -> [String] {
        VoiceTranscriptLaw.languages(
            origin: origin,
            tracks: translatedAudios.filter { !$0.url.isEmpty }.map { $0.targetLanguage }
        )
    }

    /// La langue écoutée : celle de la piste choisie, sinon la langue parlée, que le lecteur joue faute de piste.
    nonisolated static func heardLanguage(
        selected: String, origin: String?, translatedAudios: [MessageTranslatedAudio]
    ) -> String? {
        translatedAudios.first { $0.targetLanguage.lowercased() == selected.lowercased() }?.targetLanguage ?? origin
    }

    private func readableSegments(
        _ displaySegments: [TranscriptionDisplaySegment], folded: VoiceTranscriptLaw.Folded?
    ) -> [TranscriptionDisplaySegment] {
        guard let folded, folded.isLong, !isTranscriptUnfolded else { return displaySegments }
        return Self.excerpt(of: displaySegments, showing: folded.shown)
    }

    /// Le segment coupé garde ses bornes : le karaoké le surligne et le toucher s'y place comme s'il était entier.
    nonisolated static func excerpt(
        of segments: [TranscriptionDisplaySegment], showing shown: [String]
    ) -> [TranscriptionDisplaySegment] {
        zip(segments, shown).map { segment, text in
            segment.text == text ? segment : segment.replacingText(text)
        }
    }

    // MARK: - Bouton de transcription — en bas à droite, en gras, sans icône (#21749)

    /// Le SEUL rendu du bouton de transcription : libellé seul, en gras,
    /// aligné sur le bord droit du bloc. Il n'existe que si
    /// `AudioTranscriptionCTA.kind(transcriptionDisplayed:)` en rend un.
    @ViewBuilder
    private func transcriptionCTAButton(
        transcriptionDisplayed: Bool,
        horizontalPadding: CGFloat,
        action: @escaping () -> Void
    ) -> some View {
        if let cta = AudioTranscriptionCTA.kind(transcriptionDisplayed: transcriptionDisplayed) {
            Button(action: action) {
                Text(cta.localizedLabel)
                    .meeshyScaledFont(MeeshyFont.captionSize, weight: .bold)
                    .foregroundColor(isDark ? .white.opacity(0.45) : .black.opacity(0.35))
                    .padding(.vertical, MeeshySpacing.xsPlus)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.horizontal, horizontalPadding)
        }
    }

    /// Index du segment de transcription en cours de lecture (karaoké), résolu
    /// depuis l'état live du moteur. Délègue au helper pur testable ci-dessous.
    private func activeTranscriptionIndex(in segments: [TranscriptionDisplaySegment]) -> Int? {
        Self.activeSegmentIndex(
            segments: segments,
            currentTime: player.currentTime,
            progress: player.progress,
            isPlaying: player.isPlaying
        )
    }

    /// Index du segment actif à un instant donné — fonction PURE (testable).
    ///
    /// Utilise les timestamps réels dès qu'au moins un segment en porte un valide
    /// (`endTime > startTime`). Quand la transcription n'a AUCUNE découpe temporelle
    /// — segments à `startTime == endTime == 0`, fréquent sur les audios transcrits
    /// sans alignement mot-à-mot — le prédicat `currentTime < endTime` resterait
    /// toujours faux et plus AUCUN segment ne s'allumerait (tout gris, désynchronisé).
    /// On retombe alors sur une progression proportionnelle pilotée par `progress`
    /// pour que le surlignage avance quand même avec la lecture. `nil` à l'arrêt.
    nonisolated public static func activeSegmentIndex(
        segments: [TranscriptionDisplaySegment],
        currentTime: TimeInterval,
        progress: Double,
        isPlaying: Bool
    ) -> Int? {
        guard isPlaying, !segments.isEmpty else { return nil }
        if segments.contains(where: { $0.endTime > $0.startTime }) {
            return segments.firstIndex { currentTime >= $0.startTime && currentTime < $0.endTime }
        }
        let idx = Int(progress * Double(segments.count))
        return min(max(idx, 0), segments.count - 1)
    }

    /// `segments` : ce qui se lit, entier ou replié. `all` : la transcription entière, seule à dire quel mot se joue —
    /// repliée, elle ne doit pas rallumer son dernier mot pendant que la suite se dit.
    @ViewBuilder
    private func inlineFlowTranscription(
        segments: [TranscriptionDisplaySegment],
        of all: [TranscriptionDisplaySegment]
    ) -> some View {
        // Cas fallback synthesized : `resolveDisplaySegments` renvoie un
        // unique segment qui porte tout le texte quand la transcription n'a
        // pas de découpe par segment (audio sans segments structurés).
        // `FlowLayout` propose `.unspecified` à chaque subview, qui retourne
        // alors sa largeur native une-ligne — un seul Button énorme ne peut
        // donc plus être wrappé et le texte est tronqué visuellement.
        // On rend directement un Text qui wrap naturellement dans ce cas.
        // La couleur suit le même contrat que les segments multiples :
        // idle (avant), actif (pendant lecture), past (après) — pour qu'un
        // audio sans segments soit aussi lisible pendant la lecture.
        if segments.count == 1, let single = segments.first {
            // Activité résolue par le helper partagé : timing réel si disponible,
            // sinon proportionnel (un segment unique non-timé reste actif toute la
            // lecture au lieu de ne jamais s'allumer faute de `endTime`).
            let activeIdx = activeTranscriptionIndex(in: all)
            let isActive = activeIdx == 0
            let hasRealTiming = single.endTime > single.startTime
            let isPast = activeIdx.map { $0 > 0 } ?? (hasRealTiming
                ? player.currentTime >= single.endTime
                : (!player.isPlaying && player.progress >= 0.999))
            Button {
                playFromSegment(single.startTime)
            } label: {
                Text(single.text)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: isActive ? .bold : .regular))
                    .foregroundStyle(inlineSegmentColor(isActive: isActive, isPast: isPast))
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, isActive ? 2 : 0)
                    .padding(.vertical, isActive ? 1 : 0)
                    .background(
                        RoundedRectangle(cornerRadius: MeeshyRadius.xxs)
                            .fill(Color(hex: accentColor).opacity(isActive ? 0.12 : 0))
                    )
            }
            .buttonStyle(.plain)
            .meeshyMotion(.rise, value: isActive)
            .meeshyMotion(.rise, value: isPast)
        } else {
            // Activité résolue par le helper partagé : timing réel quand au moins un
            // segment en porte, sinon fallback proportionnel sur `player.progress`
            // (transcription sans découpe temporelle → karaoké quand même synchronisé).
            // Gate sur `isPlaying` conservé (BUG D : sur une page carousel idle,
            // `currentTime == 0` + segment 0 à `startTime == 0` faussait l'allumage).
            let activeIdx = activeTranscriptionIndex(in: all)
            FlowLayout(spacing: 0) {
                ForEach(Array(segments.enumerated()), id: \.offset) { index, segment in
                    let isActive = index == activeIdx
                    let isPast = activeIdx != nil && index < activeIdx!

                    Button {
                        playFromSegment(segment.startTime)
                    } label: {
                        Text(segment.text + " ")
                            .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: isActive ? .bold : .regular))
                            .foregroundStyle(inlineSegmentColor(isActive: isActive, isPast: isPast))
                            .padding(.horizontal, isActive ? 2 : 0)
                            .padding(.vertical, isActive ? 1 : 0)
                            .background(
                                RoundedRectangle(cornerRadius: MeeshyRadius.xxs)
                                    .fill(Color(hex: accentColor).opacity(isActive ? 0.12 : 0))
                            )
                    }
                    .buttonStyle(.plain)
                    .meeshyMotion(.rise, value: isActive)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func inlineSegmentColor(isActive: Bool, isPast: Bool) -> Color {
        if isActive { return Color(hex: accentColor) }
        if isPast { return isDark ? Color.white.opacity(0.7) : Color.black.opacity(0.6) }
        return isDark ? Color.white.opacity(0.35) : Color.black.opacity(0.25)
    }
}

// MARK: - AudioTranscriptionPending

/// **La règle pure de réservation de hauteur — D-AUDIO-03 (#4950).**
///
/// Sans elle, une bulle audio REÇUE sans transcription encore posée ne
/// rendait AUCUNE des trois branches de `transcriptionBlock` (`isTranscribing`
/// restait `false` côté récepteur — seul un tap "Transcrire" local le posait) :
/// hauteur nulle, puis saut quand Whisper répond quelques secondes plus tard.
///
/// `AudioBubbleRouter` (app) calcule `AudioPlayerView.reserveTranscriptionHeight`
/// UNE FOIS à la construction du router, avec cette règle, à partir de ce
/// qu'il connaît déjà — la date de la pièce jointe et la présence d'une
/// transcription — jamais en relisant `Date()` dans un `body` (Zero
/// Unnecessary Re-render).
public nonisolated enum AudioTranscriptionPending {

    /// Fenêtre nominale d'attente de la transcription serveur (Whisper).
    /// Passé ce délai sans transcription, on tient l'échec/le timeout pour
    /// acquis : un shimmer éternel serait pire que l'absence de réservation
    /// qu'il corrige.
    public static let nominalTimeout: TimeInterval = 90

    /// `true` quand la hauteur du bloc de transcription doit être réservée
    /// pour la fenêtre PASSIVE — celle que personne n'a demandée.
    ///
    /// La règle ne connaît PAS l'attente ACTIVE (`isTranscribing`, posé par le
    /// tap "Transcrire") : cet état vit dans
    /// `AudioPlayerView`, qui l'ajoute lui-même à ce booléen
    /// (`isTranscribing || reserveTranscriptionHeight`). Lui en passer une
    /// copie donnerait deux sources pour un même affichage — et un contrat
    /// mensonger, puisque la vue montrerait le shimmer d'un tap local même là
    /// où cette règle rend `false` (brouillon local, par exemple).
    ///
    /// - `hasTranscription`: une transcription est déjà affichée — la
    ///   réservation se retire immédiatement, elle n'a plus d'objet.
    /// - `receivedAt` / `now`: la fenêtre — un audio reçu il y a moins de
    ///   `nominalTimeout` sans transcription réserve la place ; au delà,
    ///   faux (pas de shimmer éternel sur un échec/timeout serveur).
    /// - `isLocalDraft`: brouillon local optimiste, pas encore envoyé — la
    ///   transcription locale (D-AUDIO-01, #4938) le remplit avant l'envoi ;
    ///   rien à réserver ici.
    public static func shouldReserveHeight(
        hasTranscription: Bool,
        receivedAt: Date,
        now: Date,
        isLocalDraft: Bool
    ) -> Bool {
        remainingReservation(hasTranscription: hasTranscription, receivedAt: receivedAt, now: now, isLocalDraft: isLocalDraft) != nil
    }

    /// Ce qu'il RESTE de la fenêtre (#21938), `nil` quand rien n'est à réserver :
    /// l'hôte retire le squelette de lui-même à son terme, au lieu d'attendre
    /// qu'un parent le reconstruise.
    public static func remainingReservation(
        hasTranscription: Bool,
        receivedAt: Date,
        now: Date,
        isLocalDraft: Bool
    ) -> TimeInterval? {
        guard !hasTranscription, !isLocalDraft else { return nil }
        let remaining = nominalTimeout - now.timeIntervalSince(receivedAt)
        return remaining > 0 ? remaining : nil
    }
}

// MARK: - AudioTranscriptionReveal

/// **La règle pure de l'opt-out d'affichage — #4956.**
///
/// `autoRevealTranscription == false` ne retire jamais la transcription : le
/// serveur l'a déjà produite (au besoin pour les traductions), et le réglage
/// ne porte que sur son AFFICHAGE automatique dans la bulle d'un message
/// reçu. Une fois révélée localement (`manuallyRevealed`), elle le reste pour
/// le reste de la vie de la vue — pas de bascule involontaire au tick
/// suivant.
public nonisolated enum AudioTranscriptionReveal {

    /// `true` quand le CTA « Transcrire » doit remplacer le texte transcrit
    /// alors qu'une transcription existe (`hasSegments`) : l'affichage auto
    /// est désactivé (`!autoReveal`) et l'utilisateur n'a pas encore tapé
    /// pour la révéler (`!manuallyRevealed`).
    public static func shouldShowRevealCTA(
        hasSegments: Bool,
        autoReveal: Bool,
        manuallyRevealed: Bool
    ) -> Bool {
        hasSegments && !autoReveal && !manuallyRevealed
    }
}

// MARK: - AudioTranscriptionCTA

/// **La loi du bouton de transcription — #21889, qui remplace #21749.**
///
/// « Transcrire » tant qu'aucune transcription n'est affichée (absente, ou
/// masquée par l'opt-out #4956) ; AUCUN bouton dès qu'elle l'est — ni
/// « Retranscrire », ni rien d'autre.
public nonisolated enum AudioTranscriptionCTA: Equatable, Sendable {
    case transcribe

    public static func kind(transcriptionDisplayed: Bool) -> AudioTranscriptionCTA? {
        transcriptionDisplayed ? nil : .transcribe
    }

    public var localizationKey: String { "media.audio.transcribe" }

    public var defaultLabel: String { "Transcrire" }

    @MainActor public var localizedLabel: String {
        String(localized: "media.audio.transcribe", defaultValue: "Transcrire", bundle: .module)
    }
}
