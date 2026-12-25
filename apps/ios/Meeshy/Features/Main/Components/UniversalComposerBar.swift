import SwiftUI
import MeeshyUI
import AVFoundation
import Combine
import MeeshySDK

// See ComposerModels.swift for: ComposerAttachmentType, ComposerAttachment,
// LanguageOption, KeyboardObserver, ComposerWaveformBar

// See UniversalComposerBar+Recording.swift for recording views & logic
// See UniversalComposerBar+Attachments.swift for attachment views & logic

// ============================================================================
// MARK: - UniversalComposerBar
// ============================================================================

/// Universal composer bar — reusable anywhere a message can be sent.
/// Mirrors the web MessageComposer: language selector, [+] attach, emoji,
/// voice recording, location, attachments preview, character counter, send.
/// Supports dark (translucent, for story viewer) and light (themed) styles.
struct UniversalComposerBar: View {

    // MARK: - Style

    enum Style { case dark, light }
    var style: Style = .dark

    // MARK: - Mode (adapts behavior per usage context)

    /// The mode determines placeholder, max length, available actions, etc.
    /// When set, it overrides manual `placeholder`, `maxLength`, `showVoice`, etc.
    var mode: ComposerMode? = nil

    /// When true, the composer starts as a minimized floating button.
    /// Tapping it expands to full bar + keyboard + (+) menu.
    var startMinimized: Bool = false

    /// Called when the composer expands from minimized state
    var onExpand: (() -> Void)? = nil

    /// Called when the composer collapses back to minimized state
    var onCollapse: (() -> Void)? = nil

    /// **Le repli que l'hôte offre, posé DANS la plaque** (#8642) — au bout de
    /// la rangée d'outils, angle intérieur haut-droit. `nil` = aucun repli.
    var foldControl: ComposerFoldControl? = nil

    /// Émis quand l'utilisateur dépose ou colle du contenu dans la bande du
    /// composer. Chaque `.file` pointe un fichier DÉJÀ copié dans notre
    /// conteneur : l'hôte en devient propriétaire (il le déplace ou le
    /// supprime). Un `.text` est destiné au champ de saisie de l'hôte.
    var onIngest: (([ComposerIngest]) -> Void)? = nil
    var pasteSink: ComposerPasteSink? = nil

    // MARK: - Configuration

    var placeholder: String = "Message..."
    var accentColor: String = MeeshyColors.indigo400Hex
    var secondaryColor: String = MeeshyColors.indigo600Hex
    var maxLength: Int? = nil
    var showVoice: Bool = true
    var showLocation: Bool = true
    var showAttachment: Bool = true
    var showLanguageSelector: Bool = false
    var showEmoji: Bool = true

    /// Hard override that hides the attachment ladder (file / photo / camera /
    /// location) regardless of `mode`. Used by the notification preview
    /// composer, which must allow text / voice / effects / blur / ephemeral /
    /// view-once but NOT file/photo attachments.
    var forceHideAttachment: Bool = false

    /// Opt-in override that enables the attachment carousel even when `mode`
    /// would otherwise hide it (e.g. comments). The host MUST wire the attachment
    /// callbacks (`onPhotoLibrary`, `onFilePicker`, …) for the carousel to offer
    /// anything. `forceHideAttachment` still wins if both are set.
    var forceShowAttachment: Bool = false

    /// La porte vocale : selon `mode`, ouverte d'office (commentaires) ou fermée par l'hôte (#12918).
    var voiceDoor: ComposerVoiceDoor = .byMode

    // MARK: - Language

    var selectedLanguage: String = DefaultComposerLanguage.resolve()
    var availableLanguages: [LanguageOption] = LanguageOption.defaults
    var onLanguageChange: ((String) -> Void)? = nil

    // MARK: - Callbacks (simple — backward compatible)

    var onSend: ((String) -> Void)? = nil
    var onFocusChange: ((Bool) -> Void)? = nil

    // MARK: - Callbacks (rich — full MessageComposer parity)

    var onSendMessage: ((String, [ComposerAttachment], String) -> Void)? = nil
    var onLocationRequest: (() -> Void)? = nil
    var onPollRequest: (() -> Void)? = nil

    // MARK: - External text binding (edit mode)

    var textBinding: Binding<String>? = nil

    // MARK: - Banners & custom content

    var editBanner: AnyView? = nil
    var replyBanner: AnyView? = nil
    var customAttachmentsPreview: AnyView? = nil

    // MARK: - Edit mode

    var isEditMode: Bool = false
    var onCustomSend: (() -> Void)? = nil
    var onTextChange: ((String) -> Void)? = nil

    // MARK: - L'enregistrement est DÉLÉGUÉ — en bloc, jamais relais par relais

    /// **Les quatre relais sont obligatoires, et c'est le correctif** (#4560).
    ///
    /// La barre portait un chemin d'enregistrement « interne » qui n'enregistrait
    /// RIEN : aucun `AVAudioRecorder`, aucune session audio, aucun fichier — un
    /// `Timer` qui incrémentait un compteur, puis une pièce jointe `voice` et une
    /// URL **fabriquée** depuis l'horloge, rendue comme si elle désignait un
    /// enregistrement.
    ///
    /// Les quatre hôtes passaient déjà les quatre relais, donc rien ne se payait
    /// en production. Ce qui se payait était le PROCHAIN hôte : un `?` ne produit
    /// ni erreur, ni avertissement, ni écran cassé — juste une barre qui affiche
    /// une prise, compte les secondes, et pose un vocal muet. Le défaut se serait
    /// lu à l'écoute, chez quelqu'un d'autre, plus tard.
    ///
    /// > Le `?` code « ce relais peut légitimement manquer ». Il ne le peut pas :
    /// > un composer sans bouton d'enregistrement n'est pas un état du produit,
    /// > c'est un hôte mal câblé. Le garde-fou devient donc le COMPILATEUR — un
    /// > témoin ne rougit que si quelqu'un pense à l'écrire pour le nouveau site.
    ///
    /// Ils sont obligatoires **ensemble** : passer `onStartRecording` sans
    /// `onStopRecordingToAttachment` aurait fait démarrer une vraie prise que le
    /// chemin interne aurait arrêtée — une URL inventée pour un fichier que le
    /// parent avait réellement écrit ailleurs. Pire que le cas d'origine, parce
    /// que la moitié du contrat était honorée.
    let onStartRecording: () -> Void
    /// Stop the recording and place the audio in the attachment tray (editable
    /// before sending) — the `[stop]` control of the recording bar.
    let onStopRecordingToAttachment: () -> Void
    /// Stop the recording and send the voice message immediately (raw) — the
    /// `[↑]` control of the recording bar.
    let onSendRecording: () -> Void
    let onCancelRecording: () -> Void
    /// **L'état de la prise a UNE source : le parent.**
    ///
    /// Le miroir local (`isRecording`, `recordingDuration`) n'était alimenté que
    /// par le chemin interne. Une fois celui-ci retiré,
    /// `externalRecordingDuration ?? recordingDuration` aurait servi « 0:00 »
    /// comme s'il s'agissait d'une durée — le repli fabriqué une seconde fois,
    /// deux lignes plus bas. Le repli disparaît avec ce qu'il repliait.
    let externalIsRecording: Bool
    let externalRecordingDuration: TimeInterval
    /// **La graine du panneau d'ajout, obligatoire** (#22700) : chaque hôte
    /// déclare ce qu'il offre et où s'ouvre le panneau. Elle était facultative
    /// et seule la conversation la passait — les autres retombaient sur une
    /// graine ouverte à tout, et les témoins « une graine par hôte » testaient
    /// des valeurs que personne ne lisait. Comme les relais d'enregistrement,
    /// le garde-fou est le COMPILATEUR : un hôte neuf ne compile pas sans elle.
    let addPanelSeed: ComposerAddPanelSeed
    /// La rangée d'emojis au repos (décision 18). Un hôte posé par-dessus un
    /// média (story, réponse à un média) passe `false` : elle ne paraît que
    /// la barre engagée (décision 20 de `barre-de-saisie-vue-finale.md`).
    var emojiBandAtRest: Bool = true
    var externalAudioLevels: [CGFloat]? = nil
    var recordingLimit: TimeInterval? = nil

    // MARK: - External content flag

    var externalHasContent: Bool = false

    // MARK: - Attachment ladder callbacks

    var onPhotoLibrary: (() -> Void)? = nil
    var onCamera: (() -> Void)? = nil
    var onFilePicker: (() -> Void)? = nil
    /// Tuile « Contact » (#8101) : l'hôte ouvre le sélecteur du carnet, et le
    /// contact choisi part en pièce jointe vCard. Absente si l'hôte ne câble
    /// rien — une tuile sans effet n'est jamais rendue (loi 4).
    var onContactPicker: (() -> Void)? = nil

    /// Fired when the attachment carousel becomes visible. The keyboard, the
    /// attachment carousel and any host-owned emoji panel are mutually
    /// exclusive input surfaces — a host that shows an emoji panel below the
    /// bar should dismiss it here so the carousel and the emoji panel never
    /// stack on top of each other.
    var onShowAttachments: (() -> Void)? = nil

    /// Le panneau des pièces s'ouvre ET se ferme, quelle que soit la cause
    /// (frappe, focus, envoi). Un hôte qui suspend quelque chose pendant
    /// qu'une pièce se compose — la lecture d'une story (#9821) — le relâche
    /// ici ; `onShowAttachments` ne dit que l'ouverture.
    var onAttachmentsVisibilityChange: ((Bool) -> Void)? = nil

    /// Tuile « Sticker » du carrousel (#4823) : l'hôte présente la palette de
    /// constructions (`StickerPickerView`) et ENVOIE ce qu'elle rend comme un
    /// message à part entière. Câblée par la conversation seule ; `nil` = pas
    /// de tuile (loi 4 : une porte sans effet n'est pas rendue).
    var onRequestStickerPicker: (() -> Void)? = nil

    /// **L'onglet Stickers du tiroir** (#22112) : la destination de l'hôte —
    /// ce que devient un choix et le lien vers la boutique, comme sa feuille.
    /// Le tiroir reste ouvert. `nil` = pas d'onglet (loi 8).
    var stickerDrawer: StickerSheetDestination? = nil

    /// **L'emplacement d'envoi devient un CADRE À MOTS** (#5326). L'hôte reçoit le gabarit choisi et le texte tapé,
    /// et les envoie comme un message-sticker (`ConversationView.sendTemplateSticker`).
    ///
    /// `nil` = la pastille n'est pas rendue et le bouton d'envoi reste :
    /// `ComposerActionSlot` en fait la condition `offersTextSticker`. Un hôte
    /// qui ne sait pas envoyer de sticker (commentaires, post, story) n'a donc
    /// rien à faire pour rester correct — la porte n'existe que là où elle
    /// mène quelque part (loi 4).
    var onSendTextSticker: ((StickerTemplate, String) -> Void)? = nil

    /// Called when the user taps a thumbnail in the inline recent-media strip
    /// (shown beneath the attachment carousel). When non-nil, the strip is
    /// rendered; the host ingests the resolved photo/video like a camera capture.
    var onRecentMediaSelected: ((RecentMediaPick) -> Void)? = nil

    /// Called when the user picks "Éditer" on a recent-media thumbnail (long
    /// press). The host opens its media editor with the resolved photo/video
    /// and stages the edited result. When nil the action is hidden.
    var onRecentMediaEdit: ((RecentMediaPick) -> Void)? = nil

    /// Hôte à zone d'attachement LIÉE (#9683) : reçoit le média de la grille
    /// avec son `localIdentifier`, à la place d'`onRecentMediaSelected`.
    var onRecentLibraryAssetSelected: ((RecentMediaAsset) -> Void)? = nil

    /// Les assets déjà dans la zone d'attachement, dérivés d'elle par l'hôte :
    /// la grille les marque et refuse de les reprendre (#9683).
    var recentAttachedAssetIds: [String] = []
    /// L'hôte qui sait envoyer attend ici ses pièces en préparation : « Envoyer (n) » de la Galerie existe (#25154).
    var awaitHostPreparations: (@MainActor () async -> Void)? = nil

    /// Called when the user opens the full photo library from the recent-media
    /// strip, carrying the asset identifiers already multi-selected there so
    /// the host can preselect them in its PhotosPicker (via
    /// `PhotosPickerItem(itemIdentifier:)` + `photoLibrary: .shared()`).
    /// Falls back to `onPhotoLibrary` when nil.
    var onPhotoLibraryPreselecting: (([String]) -> Void)? = nil

    /// Bind this to inject an emoji into the text field from outside (e.g. from parent's emoji picker)
    var injectedEmoji: Binding<String> = .constant("")

    // MARK: - Ephemeral mode

    /// L'éphémère armé : la flamme-œil ou une durée (nil = désactivé, #8303).
    /// Le parent possède l'état.
    var ephemeralChoice: Binding<EphemeralChoice?> = .constant(nil)

    /// When true, the ephemeral toggle is hidden (e.g. in edit mode)
    var hideEphemeral: Bool = false

    // MARK: - Blur mode

    /// Binding to blur state. When true, next message is sent blurred (tap to reveal).
    var isBlurEnabled: Binding<Bool> = .constant(false)

    /// When true, the blur toggle is hidden (e.g. in edit mode)
    var hideBlur: Bool = false

    // MARK: - View-once mode

    /// Binding to view-once state. When true, the next message is sent as a
    /// view-once message (revealed once, then burned). Parent owns the state.
    var isViewOnceEnabled: Binding<Bool> = .constant(false)

    /// **Opt-OUT, comme le flou** (#7472, directive porteur 2026-09-22 : « il
    /// faut mettre "1" cerclé à côté du flou dans l'universal composer bar ! »).
    ///
    /// Ce drapeau était un opt-IN (`showViewOnce`), armé par UN seul site
    /// d'appel — l'aperçu de notification. Dans le composeur de conversation il
    /// valait donc `false` depuis toujours, et la bascule, pourtant écrite,
    /// stylée, localisée et montée juste après celle du flou, n'était visible
    /// nulle part où l'on écrit un message.
    ///
    /// Un contrôle monté derrière un drapeau qu'aucun écran de production
    /// n'arme est un contrôle ABSENT — et il ne rougit nulle part, puisqu'il
    /// compile, se teste en isolation et s'affiche en aperçu. Les deux
    /// protections de MASQUAGE se gardent désormais pareil : masquées en
    /// édition, offertes partout ailleurs.
    var hideViewOnce: Bool = false

    /// Ce que le message CITÉ impose à la réponse (#8557) : ces protections
    /// s'affichent armées et VERROUILLÉES — la réponse peut ajouter le reste.
    var imposedProtection: ReplyProtectionContagion.Imposed = .none

    // MARK: - Effects picker

    /// Binding to pending effects. Parent owns the state.
    var pendingEffects: Binding<MessageEffects> = .constant(.none)


    /// When true, the effects button is hidden (e.g. in edit mode)
    var hideEffects: Bool = false

    // MARK: - External attachment injection

    /// Parent can set this to add attachments from outside (e.g. photo picker result)
    var externalAttachments: [ComposerAttachment] = []
    /// Le retrait d'une pièce de `externalAttachments` : l'hôte la tient, l'hôte la retire (#21921).
    var onRemoveExternalAttachment: ((String) -> Void)? = nil
    /// Les pièces que l'hôte garde dans SA zone (la conversation) : le (+) les compte (#22110).
    var hostAttachmentCount: Int = 0
    /// L'hôte tient déjà un vocal arrêté dans sa zone : un message n'en porte qu'un (I9, #24360).
    var hostHoldsVoice = false

    // MARK: - Story-aware draft management

    /// Current story/context ID — when this changes, the composer saves/restores drafts
    var storyId: String? = nil

    /// Called to save draft when switching context (storyId, text, attachments)
    var onSaveDraft: ((String, String, [ComposerAttachment]) -> Void)? = nil

    /// Called to load a draft for a given storyId — return nil for empty draft
    var getDraft: ((String) -> (text: String, attachments: [ComposerAttachment])?)? = nil

    /// Called on ANY user interaction (tap, type, record, attach, etc.) — use to pause stories
    var onAnyInteraction: (() -> Void)? = nil

    /// When set to true externally, immediately focuses the text field.
    /// Caller must reset to false after triggering.
    var focusTrigger: Binding<Bool> = .constant(false)
    /// Levée de l'extérieur, ouvre le plateau des pièces jointes ; remise à `false` par la barre.
    var attachmentsTrigger: Binding<Bool> = .constant(false)
    /// Les mentions : le (@) du champ et les chips de la bande (#22484) ; `nil` = aucune.
    var mentionSource: ComposerMentionSource? = nil
    /// La conversation dont la baguette garde les combinaisons récentes (#24355) ; `nil` = aucune.
    var wandScope: String? = nil

    /// Called when composer content changes (text, attachments, or recording).
    /// True = has pending content that should block story timer.
    var onHasContentChange: ((Bool) -> Void)? = nil

    // MARK: - State (internal for cross-file extension access)

    @State var text = ""
    /// Clavier matériel : le prochain saut de ligne vient de Maj+Retour / Option+Retour (iOS 17+) — il ne doit pas envoyer.
    @State var literalNewlinePending = false
    /// La sélection du champ (`TextSelection`, iOS 18+), rangée en `Any?`
    /// parce qu'une propriété stockée ne peut pas être `@available` (#7849).
    @State var formatSelectionStorage: Any? = nil
    /// Le texte pour lequel cette sélection a été posée — par la frappe, ou
    /// par la mise en forme qui la replace elle-même (#8791).
    @State var selectionText = ""
    /// La feuille de l'appui long sur le sticker : stickers vivants, et cadres à
    /// mots du champ (#24574) ; `nil` : fermée.
    @State var liveStickerRequest: ComposerLiveStickerRequest?

    @FocusState var isFocused: Bool
    @State var focusBounce = false
    @State var showAttachOptions = false
    /// Dernière sélection multiple reportée par `RecentMediaStrip`, pour que le
    /// raccourci photothèque de la poignée préselectionne les mêmes assets.
    /// Non-`private` : muté depuis `UniversalComposerBar+Attachments.swift`.
    @State var recentStripSelectionIds: [String] = []
    /// La tête de photothèque du panneau (+), tenue AU-DESSUS de lui (#22104) :
    /// le rouvrir sert la dernière tête aussitôt, puis la revalide une fois,
    /// hors du fil principal. Tenue dans une boîte qui ne publie rien : la
    /// barre ne se réévalue pas quand la tête change, seul le strip l'observe.
    /// Non-`private` : lue depuis `+Attachments`.
    @StateObject var recentMediaHolder = RecentMediaStripModelHolder()
    /// `true` pendant l'étirement qui précède la présentation de la photothèque
    /// complète — cf. `ComposerLibraryHandoff`. Non-`private` : muté depuis
    /// `UniversalComposerBar+Attachments.swift`.
    @State var isExpandingToLibrary = false
    @Environment(\.composerInlineLibrary) var inlineLibrary // l'hôte qui sait en recevoir le choix
    @State var panelDrag = ComposerPanelDrag() // le doigt sur la poignée, que la barre ne suit pas (#22694)
    @State var composerChromeHeight: CGFloat = 0 // la barre au-dessus du panneau, mesurée
    /// La détente du panneau d'ajout (#22694) : le (+) l'ouvre en compacte.
    @State var panelDetent = ComposerPanelDetent.compact
    @State var panelFieldFocused = false // un champ DU panneau tient le clavier (#22448)
    @State var panelArrival = ComposerPanelArrival.rises // clavier levé : le panneau prend sa place d'un coup
    @State var dockedKeyboardHeight: CGFloat? // la place que le clavier laisse vraiment sous la barre
    @State var panelLanding: CGFloat? // clavier posé sous un panneau plus haut : la hauteur où il se replie avant de partir
    @State var panelFades = false // le clavier monte : le panneau et son fond s'effacent avec lui (#26168)
    @State var panelKeyboard = ComposerPanelKeyboardDriver() // le relais panneau ↔ clavier, hors du corps
    @State var currentLanguage: String = DefaultComposerLanguage.resolve()
    /// La question de langue à l'envoi, et la langue déclarée avant sa réponse (#26317).
    @State var languageGate = ComposeLanguageGate()

    @State var attachments: [ComposerAttachment] = []

    @State var isMinimized: Bool = false

    /// Le palier du texte, le menu de la baguette et la rangée d'emojis demandée (#24353, #24355).
    @State var oneLine = ComposerOneLineState()

    // Text analysis (sentiment + language detection from MessageComposer)
    @StateObject var textAnalyzer = TextAnalyzer()
    @State var attachRotation: Double = 0
    @State var drawerSelection = ComposerDrawerSelection() // l'onglet du panneau et le filtre des stickers (#22767)
    @State var textReadingMemo = ComposerTextReadingMemo() // le texte lu une fois par valeur
    @State var stickerPick: ComposerStickerSuggestion.Pick? // le sticker posé à droite, après la pause de frappe
    @State var typeWave: Bool = false

    @Environment(\.colorScheme) var colorScheme
    @Environment(\.horizontalSizeClass) var horizontalSizeClass
    /// La taille de la fenêtre qui porte la barre, publiée par sa racine (`publishingSceneWindowSize`).
    @Environment(\.sceneWindowSize) var sceneWindowSize
    @Environment(\.sceneSafeAreaInsets) var sceneSafeAreaInsets
    var isDark: Bool { colorScheme == .dark }
    var theme: ThemeManager { ThemeManager.shared }

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    /// « Réduire les animations », système OU réglage de l'app (#21691).
    var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    /// Le repli confié par l'ENVIRONNEMENT (#9122) — `foldableComment` le pose
    /// sur un espace commentaire sans toucher à l'appel de la barre.
    @Environment(\.composerFoldControl) var environmentFoldControl

    var resolvedFoldControl: ComposerFoldControl? { foldControl ?? environmentFoldControl }

    /// Caméra (#9736) et sticker (#14335) confiés par l'ENVIRONNEMENT : `commentMediaDoors` les pose sans toucher à l'appel.
    @Environment(\.composerCameraDoor) var environmentCameraDoor
    @Environment(\.composerStickerDoor) var environmentStickerDoor
    @Environment(\.composerDrawerPages) var drawerPages // les onglets en ligne (#22694)
    var resolvedOnCamera: (() -> Void)? { onCamera ?? environmentCameraDoor?.open }
    var resolvedOnStickerPicker: (() -> Void)? { onRequestStickerPicker ?? environmentStickerDoor?.open }
    var resolvedStickerDrawer: StickerSheetDestination? { stickerDrawer ?? environmentStickerDoor?.drawer }

    /// L'hôte a une hauteur comptée (une feuille) : le panneau cède plutôt
    /// que de pousser la zone d'aperçu sous l'en-tête (`ComposerPanelFrame`).
    @Environment(\.composerPanelYieldsToHost) var panelYieldsToHost
    @Environment(\.composerKeyboardMargin) var keyboardMargin // qui lève la barre au-dessus du clavier
    @Environment(\.composerHostHeader) var hostHeader // l'en-tête sous lequel la poignée monte la zone (#24592)

    /// La dernière hauteur du clavier, pour que le panneau des pièces reprenne
    /// exactement sa place. L'observateur de l'hôte s'il en publie un, sinon
    /// celui de la barre — jamais deux pour un écran (#10544).
    @Environment(\.composerHostKeyboard) var hostKeyboard
    @State var ownKeyboard = ComposerKeyboardSource()

    /// La hauteur de la fenêtre qui porte la barre (Stage Manager, Split View, fenêtre détachée) — la fenêtre clé en repli.
    var hostWindowHeight: CGFloat { SceneWindowSize.resolve(sceneWindowSize, fallback: DeviceLayout.windowSize).height }

    /// Les marges de la fenêtre qui porte la barre, la fenêtre clé en repli.
    var hostInsets: WindowInsets { WindowInsets(published: sceneSafeAreaInsets) }

    /// La place du clavier sous la barre : l'écart relevé quand il est le clavier, sa trame sinon.
    var restingKeyboardHeight: CGFloat {
        ComposerPanelHeightLaw.restingKeyboard(docked: dockedKeyboardHeight, frame: ownKeyboard.lastKnownHeight(host: hostKeyboard))
    }

    /// Les trois hauteurs du panneau (#22694), la barre mesurée au-dessus (`ComposerPanelDetents.forComposer`).
    var attachmentPanelDetents: ComposerPanelDetents {
        ComposerPanelDetents.forComposer(
            lastKeyboardHeight: restingKeyboardHeight,
            contentFloor: onRecentMediaSelected != nil ? ComposerPanelHeightLaw.recentMediaFloor(horizontalSizeClass: horizontalSizeClass) : 150,
            windowHeight: hostWindowHeight, safeAreaTop: hostInsets.top, safeAreaBottom: hostInsets.bottom,
            measuredChrome: composerChromeHeight, offersGallery: ComposerWholeGallery.isOffered(drawerOffer),
            hostZone: hostHeader?.zoneHeight(windowHeight: hostWindowHeight))
    }

    /// La hauteur étirée du relais vers la photothèque, `nil` hors relais.
    func libraryExpansionHeight(in detents: ComposerPanelDetents) -> CGFloat? {
        guard isExpandingToLibrary else { return nil }
        return ComposerLibraryHandoff.expandedHeight(resting: detents.height(panelDetent), windowHeight: hostWindowHeight)
    }

    // MARK: - Recording constants

    /// Minimum duration below which the send button is disabled to prevent
    /// accidental taps that would produce an unusably short voice message.
    static let minimumSendableDuration: TimeInterval = RecordingGestureTrack.minimumHold

    // MARK: - Mode-resolved properties

    var resolvedPlaceholder: String { mode?.placeholder ?? placeholder }
    var resolvedMaxLength: Int? { mode?.maxLength ?? maxLength }
    var resolvedShowVoice: Bool { voiceDoor.isOpen(byMode: mode?.showVoice ?? showVoice) }
    var resolvedShowAttachment: Bool {
        if forceHideAttachment { return false }
        return forceShowAttachment || (mode?.showAttachment ?? showAttachment)
    }
    var resolvedHideEphemeral: Bool {
        if let mode { return !mode.showEphemeral }
        return hideEphemeral
    }
    /// Masquée en édition (`hideViewOnce`) ET partout où le mode ne l'offre
    /// pas : en commentaire, le bouton écrivait dans une constante (#8431).
    var resolvedHideViewOnce: Bool {
        Self.hidesViewOnce(mode: mode, hideViewOnce: hideViewOnce)
    }

    static func hidesViewOnce(mode: ComposerMode?, hideViewOnce: Bool) -> Bool {
        hideViewOnce || !(mode?.showViewOnce ?? true)
    }
    var resolvedHideEffects: Bool {
        if let mode { return !mode.showEffectsSheet }
        return hideEffects
    }
    var resolvedShowPermanentEffects: Bool {
        mode?.showPermanentEffects ?? false
    }

    // MARK: - Computed

    var hasText: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Même limite que le collage : celle du mode, sinon d'un message (#22490).
    var characterBudget: ComposerCharacterBudget { .resolve(text: text, limit: pasteLimit) }

    var hasContent: Bool {
        hasText || !allAttachments.isEmpty || externalHasContent
    }

    var allAttachments: [ComposerAttachment] {
        attachments + externalAttachments
    }

    var textColor: Color {
        style == .dark ? .white : theme.textPrimary
    }

    var placeholderColor: Color {
        style == .dark ? .white.opacity(0.4) : theme.textMuted
    }

    var effectiveIsRecording: Bool { externalIsRecording }

    var effectiveDuration: TimeInterval { externalRecordingDuration }

    var currentLangOption: LanguageOption {
        availableLanguages.first(where: { $0.code == currentLanguage }) ?? availableLanguages[0]
    }
}
