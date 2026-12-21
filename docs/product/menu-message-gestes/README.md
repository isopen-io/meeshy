# Gestes des messages : tenir pour répondre, deux touchers pour tout faire

> **Planche du 2026-12-20, décisions D1 à D7 validées par le porteur le même jour.** Elle porte sur les gestes d'une bulle de message dans la conversation iOS. L'ÉTAT des tâches vit dans les issues du jalon [#378](https://github.com/isopen-io/meeshy/milestone/378) (« Tenir un message y répond, deux touchers ouvrent toutes ses actions »), jamais ici. La référence est iOS ; Android suit (D6), le web garde ses gestes.

- Sources des planches (une par écran) : les fichiers `*.dc.html` de ce dossier, cadrés par [`canvas.json`](canvas.json).
- Un rendu en artifact existe (`https://claude.ai/artifact/YEZgGBrf5Gett9aiEsJzb5`) : il est éphémère et privé, ce dossier fait foi.
- Il remplace la proposition précédente (« Menu du message au double tap, aperçu à l'appui long »), dont la thèse — ouvrir le menu contextuel SYSTÈME au double toucher — n'est pas réalisable en API publique (voir « Le verrou »).

**Conformité = disposition, hiérarchie, états et gestes.** Polices, rayons et teintes viennent du design system ; les planches sont des schémas, pas une charte.

| planche | ce qu'elle dit |
|---|---|
| [`Main.dc.html`](Main.dc.html) | 1 · Le principe : appui long = répondre (clavier, citation, barre d'emojis au-dessus) ; double toucher = le menu Meeshy entier |
| [`Reutilisation.dc.html`](Reutilisation.dc.html) | 2 · La recherche dans le code : chaque besoin, la pièce existante qui le sert, le fichier, ce qui change |
| [`Verrou.dc.html`](Verrou.dc.html) | 3 · Le verrou : les options A à E, et pourquoi D (réutiliser `MessageOverlayMenu`) est retenue |
| [`AppuiLong.dc.html`](AppuiLong.dc.html) | 4 · L'appui long, en trois temps et huit règles |
| [`DoubleTap.dc.html`](DoubleTap.dc.html) | 5 · Le double toucher et les sections du menu |
| [`Beta.dc.html`](Beta.dc.html) | 6 · La bêta : Réglages › Bêta › « Nouveaux gestes des messages » |
| [`Lots.dc.html`](Lots.dc.html) | 7 · Les décisions et les lots |

## Le constat (lu dans le code iOS le 2026-12-20)

- L'appui long ouvre `MessageOverlayMenu` (réactions, bulle levée, actions, « Plus… ») par l'entrée unique `presentLongPressMenu(for:cellFrame:pieceId:riverFace:)`, qui ferme le clavier.
- Le double toucher ouvre `NativeMessageEditMenu` : un `UIEditMenuInteraction` (Copier, Répondre…) — le menu court du système.
- Répondre passe par `triggerReply(for:)` : `MessageRowOffer.canReply`, citation optimiste, focus du champ.
- La barre d'emojis rapide (`quickReactionBar`, top 15 par `EmojiUsageTracker`, placée par `QuickReactionBarPlacement`) existe déjà et s'ouvre par `onAddReaction`.

## Le verrou

Le menu contextuel système (`UIContextMenuInteraction`, `.contextMenu`) ne se présente PAS par programme en API publique : le commentaire de `NativeMessageEditMenu` le constate, et `UIMenu.displayAsPalette` exige iOS 17 quand la cible est iOS 16. Les options « API privée », « bouton invisible » et « enrichir `UIEditMenu` » sont écartées. **Le double toucher ouvre donc le menu MEESHY**, `MessageOverlayMenu`, sans nouvelle surface.

## Les lois

1. **Tenir un message, c'est y répondre.** L'appui long cite le message, ouvre le clavier focalisé dessus, et pose la barre d'emojis AU-DESSUS (comme avant). Un message qu'on ne peut pas citer ouvre la barre seule ; un message sans réaction ni réponse possible ne fait rien.
2. **Deux touchers, toutes les actions.** Le double toucher ouvre `MessageOverlayMenu`, le même que l'ancien appui long.
3. **La barre se ré-ancre après la montée du clavier** : sa position se mesure une fois le clavier levé, jamais sur le cadre d'avant.
4. **Sur une pièce** (photo d'une grille), l'appui long cite la PIÈCE et la barre réagit à la pièce ; le double toucher ouvre le menu de la pièce (`MessagePieceOverlay`).
5. **VoiceOver a une action nommée « Répondre »** : un geste n'est jamais le seul chemin.

## Décisions validées (porteur, 2026-12-20)

| # | question | décision |
|---|---|---|
| D1 | Que fait le double toucher ? | Il ouvre le menu Meeshy (`MessageOverlayMenu`). |
| D2 | Choisir un emoji depuis l'appui long ? | Réagit, puis la barre, la citation et le clavier se retirent. |
| D3 | Toucher le fil pendant l'appui long ? | Ferme la barre seule ; la réponse et le clavier restent. |
| D4 | Double toucher sur une pièce ? | Ouvre le menu de la pièce. |
| D5 | Où active-t-on la bêta ? | Réglages › Bêta › « Nouveaux gestes des messages », visible dans tous les builds. Allumée par défaut en Debug, éteinte en Release ; `MEESHY_FLAG_MESSAGE_GESTURES` puis la clé `meeshy.flag.message_gestures` priment. |
| D6 | Android ? | Suit, une fois la bêta iOS validée. |
| D7 | Sortie de bêta ? | Après recette vidéo à 120 fps, VoiceOver et les 7 langues ; le retrait de `NativeMessageEditMenu` est un lot séparé. |

## Les lots

- [#25116](https://github.com/isopen-io/meeshy/issues/25116) — l'interrupteur bêta et sa ligne dans les Réglages.
- [#25117](https://github.com/isopen-io/meeshy/issues/25117) — tenir un message y répond, barre d'emojis au-dessus.
- [#25118](https://github.com/isopen-io/meeshy/issues/25118) — deux touchers ouvrent le menu Meeshy.
- [#25119](https://github.com/isopen-io/meeshy/issues/25119) — le menu en sections.
