# Traduction du contenu : la vue finale (décisions tranchées le 2026-12-25)

> **Ce document est une cible de design, pas un tableau d'avancement.** Il range dans le dépôt l'analyse du système de traduction faite les 24 et 25 décembre 2026 : porter l'interface iOS à maturité sous la directive « l'original par défaut » (#26310), sans être invasive, et en restant identique à ce que font le web et Android. L'état de chaque lot se lit dans son issue (milestone « On lit l'original par défaut, et sa langue est à un geste »), jamais ici.
>
> Relevé : `dev` `2680c146` avec la PR #26408 (`39568d97`), lu dans le code. **Rien n'a été compilé ni essayé sur un appareil.** Ce qui tient au rendu réel est rangé sous « À vérifier sur appareil ».

- **Planches (source)** : [`traduction-vue-finale/`](traduction-vue-finale/), avec `canvas.json`, huit planches `.dc.html` et leurs captures dans [`traduction-vue-finale/captures/`](traduction-vue-finale/captures/).
- **Rendu publié** : artifact « Traduction du contenu sur iOS : l'original d'abord, sa langue à un geste ». C'est un rendu de design éphémère ; le fichier du dépôt fait foi.
- **Directive** : `CLAUDE.md` racine, § « Prisme Linguistique — ÉTAPE ACTUELLE », et #26310.
- **Sémantique** : `packages/shared/utils/translation-*.ts` et leurs vecteurs dans `packages/shared/fixtures/reading-modes/`.

**Conformité = disposition, hiérarchie, états et gestes.** Polices, couleurs et rayons viennent du design system de chaque plateforme ; les écrans des planches sont des schémas. Le document prescrit ce qu'il montre ; sur le reste il se tait, et ce qui existe et complète la cible se garde.

## Où on en est

### Ce qui tient, à ne pas retoucher

- **L'original partout par défaut.** Une porte unique tient l'original devant chaque résolveur : messages, fil, réels, commentaires, légendes, stories, aperçu de liste, widget, extension de notification, recherche.
- **Un geste, un verbe.** La marque K51 (`MeeshyTranslationMark`) porte « Voir en français » et « Voir l'original » au pied du contenu ; un appui long ouvre la feuille K58 (`MeeshyTranslationSheet`), la seule feuille de traduction. *(Depuis le 2026-12-28, #26779 : dans une conversation, la marque montre le DRAPEAU de la langue que le toucher donne, à la place du verbe, qui reste dit au lecteur d'écran. Le verbe demeure partout ailleurs.)*
- **Des demandes qui durent.** Un registre par compte garde les demandes, les relance au retour de l'app et du réseau, et les laisse expirer après trente minutes sans nouvelle.
- **Deux réglages volontaires**, éteints par défaut : le compte (`application.translationDisplay`) et la conversation (`UserConversationPreferences.translationDisplay`).
- **Le soin de l'exécution sur iOS** : une rangée ne se re-mesure pas pendant le défilement, le fil reste ancré en bas quand une bulle grandit, le fondu respecte « Réduire les animations », un texte modifié fait tomber ses versions périmées, un contenu protégé ne part jamais au serveur.

### Ce que #26408 a apporté

Android héberge la marque et la feuille (messages, fil, réels, stories, commentaires) et son kit a la densité action, le verbe de l'hôte et l'appui long. Les stories des trois clients sont sur la marque et la feuille. La question de langue à l'envoi a un hôte sur les trois clients. « Traduction incorrecte » envoie la paire, le moteur et le type de contenu, jamais le texte.

### Ce qui reste, et qui fait l'objet de ce document

| Sujet | iOS | Web | Android | Loi |
|---|---|---|---|---|
| Une marque par suite de messages | par message | par suite | par suite | 3 |
| La marque d'un post et d'un commentaire | au-dessus du texte | sous le texte | sous le texte | 2 |
| Attente du réseau, échec, langue indisponible | muets | muets | muets | 4 |
| Régler la conversation depuis le fil | 4 gestes | hors du fil | hors du fil | 5, 6 |
| Le verbe et la voix d'un vocal traduit | « Voir », voix non nommée | idem | idem | 7 |
| La langue dite au lecteur d'écran | absente | attribut `lang` | absente | 8 |
| Le signe d'un aperçu traduit dans la liste | absent | à relire | à relire | 9 |
| Pièces clientes sans vecteur commun | copie | source | copie | 10 |
| La langue de l'interface préparée d'avance | — | — | — | 11 |

## Les lois

### Loi 1 · L'original d'abord, la langue de l'interface à un geste

Rappel de #26310, que rien ici ne modifie. Toute surface affiche l'original. Un geste mène à la **langue de l'interface**, le même endroit ramène à l'original. Rien ne paraît sur un contenu que le lecteur sait lire. `resolveTranslationDisplay()` et `translationAction()` décident ; aucun écran ne décide lui-même. Les autres langues du lecteur se choisissent dans la feuille.

### Loi 2 · Une seule place : au pied du texte qu'elle traduit

La marque est **sous** le texte qu'elle traduit, sur les trois clients : bulle, légende, réel, story, post, commentaire.

- Post, carte du fil et détail : sous le texte. Texte replié : sur la ligne de « voir plus ». L'en-tête ne la porte pas.
- Commentaire : sous son texte, avant « Répondre ».
- Un toucher bascule la version ; un appui long ouvre la feuille. Sur iOS le seuil de l'appui long est celui du fil, **0,3 s**, passé par l'hôte.
- La cible fait 44 pt et déborde sans pousser la rangée.

Raison : c'est là que l'œil arrive après avoir essayé de lire, et c'est déjà la place sous une bulle. L'en-tête a un avantage réel (il ne bouge pas quand le texte change de hauteur) ; une règle unique pour tout contenu vaut mieux.

### Loi 3 · Dans une conversation, la marque est à l'échelle de la suite

Une suite est le groupe de messages consécutifs d'une même personne que la liste regroupe déjà.

- La marque ne paraît que sous le **dernier message traduisible** de la suite (le porteur) : `MessageGroupFlagCarrier.carries` sur iOS, `carriesGroupFlags` sur le web, `ChatGroupBearers` sur Android.
- Elle montre l'action du porteur, sauf quand une demande de la suite a quelque chose à dire (ci-dessous). Un toucher applique la langue à **chaque membre** : chacun prend la version que sa propre action propose, et demande la sienne si elle manque. Un message que le lecteur sait déjà lire ne bouge pas. Le même toucher ramène la suite à l'original.
- Un message protégé ou voilé ne porte pas la marque et ne suit pas le geste.
- **Dans la loi** : `translationSuiteMark()` (`packages/shared/utils/translation-suite.ts`) reçoit les membres dans l'ordre, avec l'action de chacun, demandes comprises, et rend le porteur, l'action montrée et le membre dont elle parle ; `followsTranslationSuiteTap()` dit qui suit le toucher. **Ce que devient une demande passe avant l'action du porteur, quel que soit le membre qui l'a faite** : ce qui court, avec l'étape et la progression de ce membre ; puis ce qui attend le réseau ; puis l'échec à retenter (« Réessayer »). À état égal, le membre le plus proche du pied. Quand la marque parle d'un autre membre, le toucher comme l'appui long ne visent que lui : après « Réessayer », la même marque montre que sa demande est repartie. Un échec définitif d'un autre membre ne remplace pas l'action du porteur : il retirerait pour toujours le retour à l'original. Vecteurs : `translation-suite.vectors.json`.
- Un seul message reste traduisible : « Traduire » du menu du message, et la feuille, agissent sur lui seul.

### Loi 4 · La marque dit ce qui se passe

| État | Ce que la marque montre | Ce qui le déclenche |
|---|---|---|
| À un geste | « Voir en français » | La version est prête, ou un moteur a le droit de la demander. |
| En cours | « Traduction en cours… » avec un anneau, l'encre entière. Pour un vocal, l'étape : « Transcription… », puis « Traduction de la voix… ». | Une demande court. Quand le moteur mesure sa progression, l'anneau se remplit au lieu de tourner. |
| En attente du réseau | « En attente du réseau » | La demande est gardée sur l'appareil et repartira seule. |
| Échec, à retenter | « Réessayer » | Panne, délai dépassé, refus passager. La raison est dans la feuille. |
| Échec définitif | « Indisponible en français ». Un toucher ouvre la feuille : la raison, et les autres langues. | Paire non prise en charge, accès perdu, contenu disparu. |
| Traduit | « Voir l'original » | La version demandée ou automatique est affichée. |

- **Dans la loi** : `translationAction()` reçoit, en option, les demandes de ce contenu telles que le registre de l'appareil les garde (`requests` : langue visée, état, étapes, raison d'échec, moteur, et le fait qu'elle n'est pas partie) et l'état du réseau (`isOnline`). Sans elles, elle rend exactement `ready`, `request` et `pending`, comme avant. Avec elles, tant que la version visée n'est pas là :
  - `pending`, avec l'étape qui court (`stage`) et sa progression de 0 à 1 (`progress`) quand le moteur la mesure ;
  - `waiting` quand la demande n'est pas partie, qu'elle est à servir par Meeshy et que l'appareil est hors ligne (les trois à la fois : « pas partie » est vrai aussi pendant l'envoi, et pour ce que l'appareil traduit lui-même) ;
  - `failed` quand elle a échoué, que l'échec se retente et qu'un moteur a encore le droit de demander ;
  - `unavailable` quand l'échec est définitif (`isTranslationFailureFinal`, source unique), ou qu'aucun moteur n'a plus le droit de redemander ;
  - une demande conclue sans échec n'ajoute rien : la marque suit le texte.
  Entre plusieurs demandes vers la même langue, l'ordre est : ce qui court, ce qui attend le réseau, l'échec à retenter, l'indisponible. Ce qu'une personne a demandé se dit même quand plus aucun moteur n'a le droit de demander. Vecteurs : `translation-display.vectors.json`. Les miroirs Swift et Kotlin passent les mêmes vecteurs, dans le même lot.
- **Plus de demi-effacement.** Un contrôle à demi effacé se lit « indisponible », et le verbe atténué d'un post tombe à 2,0 à 2,2:1 de contraste pour 4,5:1 attendus.
- **Un échec montré sous les yeux est tenu pour annoncé.** Ni alerte ni bandeau quand le contenu est à l'écran ; le bandeau reste pour une demande qu'on a quittée.
- **Le texte et la marque lisent le même choix.** Une langue choisie qui n'est ni là ni en route ne vaut plus rien (`standingTranslationChoice`) : le texte revient au réglage en même temps que la marque, qui ne propose jamais ce qu'on lit déjà.
- La loi est côté client : aucun format de fil ne change, un ancien client continue de fonctionner.

### Loi 5 · Au deuxième geste, l'offre de traduire la conversation

- **Quand** : une deuxième suite vient d'être traduite à la demande pendant la même visite ; la conversation hérite du réglage général et le compte ne traduit pas déjà (un compte réglé sur l'original n'empêche pas l'offre : c'est une exception pour UNE conversation) ; l'offre n'a jamais été montrée dans cette conversation ; un moteur a le droit de traduire (dans une conversation chiffrée de bout en bout : l'appareil). Un refus du moteur ne la consomme pas : elle paraîtra à l'occasion suivante.
- **Où** : la bande au-dessus du champ de saisie, « Toujours traduire cette conversation · Activer ». Ordre de la bande : mentions, question de langue, détail d'une protection, offre de traduction, emojis. Elle ne pousse pas le fil et ne couvre aucun message.
- **Activer** écrit le réglage de la conversation, avec retour immédiat. « Cette conversation est traduite · Annuler » reste cinq secondes ; « Annuler », pendant ce temps, remet « Comme le réglage général ». Passé ce délai, la confirmation est partie et le réglage reste.
- **Une fois, sans insister** : elle part si on écrit, si on envoie, si on quitte le fil ou si on la ferme, et ne revient pas. Elle part aussi quand son réglage est tranché ailleurs (la conversation reçoit un réglage, ou le compte se met à traduire). Le réglage reste dans la feuille et dans l'onglet Options.
- C'est une règle pure, `packages/shared/utils/conversation-translation-offer.ts`, avec ses vecteurs et ses miroirs. Le seuil de deux suites et la durée de la confirmation sont dans la règle, pas dans les écrans ; l'hôte lui remet le compte des suites, la mémoire « déjà montrée » de la conversation et l'instant de chaque geste, et applique ce qu'elle rend.

### Loi 6 · La feuille porte le réglage

Une rangée de réglage en tête de K58, rendue par `translation-sheet.ts` et écrite par l'hôte avec retour immédiat :

- sous un contenu d'une conversation (message, vocal, légende, transcription) : « Toujours traduire cette conversation » (réglage de la conversation) ;
- sous un post, un commentaire, un réel ou une story : « Traduire automatiquement en français » (réglage du compte).

Lancer ou arrêter la traduction d'une conversation prend deux gestes : appui long sur une marque, puis l'interrupteur.

- **Dans la loi** : `resolveTranslationSheet()` reçoit, en option, ce que l'hôte sait du réglage (`setting`) et rend la rangée (`setting`), ou `null`. Sans cette entrée, elle rend exactement la feuille d'avant. Vecteurs : `translation-sheet.vectors.json`. Les miroirs Swift et Kotlin passent les mêmes vecteurs, dans le même lot.
  - **La portée est dite par l'hôte**, jamais déduite du genre de contenu : `conversation` (il remet le réglage de la conversation et celui du compte) ou `account` (il remet celui du compte).
  - **L'état** : allumée quand le mode d'avant le contenu est `translated` (`translationDisplayMode`, sans seconde écriture de l'héritage). Quand ni la conversation ni le compte n'ont tranché, les règles du serveur décident paire par paire, et la rangée est éteinte.
  - **Ce que l'interrupteur écrit** est rendu par la loi (`writes`), pour qu'aucun hôte ne le décide. Sous une conversation : `inherit` chaque fois que le réglage du compte donne déjà l'état voulu, sinon `translated` ou `original`. Sur le compte : `translated` pour allumer, `original` pour éteindre, un choix explicite qui gagne sur les règles du serveur.
  - **La langue** que nomme la rangée du compte est celle de l'interface.
  - **Pas de rangée** pour une session anonyme, qui n'a pas de compte pour tenir un réglage ; ni sous une conversation chiffrée de bout en bout sans appareil capable de traduire, tant que la rangée serait éteinte : l'interrupteur n'aurait aucun effet. Une rangée allumée reste toujours, pour qu'on puisse l'éteindre. Être hors ligne ne la retire pas, un contenu protégé non plus.

### Loi 7 · Une voix s'écoute, et se nomme

- Sous un vocal, la marque dit « Écouter en français » et « Écouter l'original ».
- Tant que la piste traduite joue, une ligne nomme la voix, dans la bulle et dans le lecteur plein écran : « Voix clonée de Lucía, en français » quand la piste est clonée (`cloned` de la piste traduite), sinon « Voix de synthèse, en français ».

Raison : une voix qui ressemble à quelqu'un et dit des mots qu'il n'a pas prononcés s'annonce là où on l'écoute. C'est une ligne de texte, pas un écran de plus.

### Loi 8 · Lire sans les yeux, lire en grand

- **La langue de lecture.** Le texte d'un contenu porte la langue de ce qui est affiché : l'origine quand on montre l'original, la langue servie quand on montre une traduction. Le reste de la phrase reste dans la langue de l'interface. Le web le fait par l'attribut `lang` ; iOS et Android n'ont aucun équivalent aujourd'hui.
- **Ce que dit la bulle.** « Lucía, en espagnol : … » ou « Lucía, traduit de l'espagnol : … » quand la langue n'est pas celle de l'interface ; rien de plus sinon.
- **Des actions nommées.** La bulle offre, avec les mots de la marque, « Voir en français » ou « Voir l'original », et « Explorer les langues ». Le geste ne dépend pas de la façon dont le système combine les boutons.
- **En très grand texte**, la marque prend sa propre ligne et peut en occuper deux.

### Loi 9 · L'aperçu de liste signale une traduction, sans geste

Quand l'aperçu affiché dans la liste des conversations est une traduction, il porte le glyphe seul de K51 (densité icône). Pas de geste dans une rangée de liste. En original : rien. Sur un message protégé : jamais.

### Loi 10 · Une pièce partagée par les clients est une loi, avec ses vecteurs

Cinq pièces ont leur source dans `packages/shared/utils/` et leurs vecteurs, du même nom, dans `packages/shared/fixtures/reading-modes/` (#26433) :

| Pièce | Source | Swift | Kotlin |
|---|---|---|---|
| La porte d'affichage | `translation-display-gate.ts` | `ReaderPrism+Displayed.swift` | `ReaderPrismDisplayed.kt` |
| L'offre sous un contenu | `translation-offer.ts` | `TranslationOffer.swift` | `TranslationOffer.kt` |
| Le registre des demandes | `translation-request-ledger.ts` | `TranslationRequestLedger.swift` | `TranslationRequestLedger.kt` |
| Le contenu traduisible | `translatable-content.ts` | `TranslatableContent.swift` | `TranslatableContent.kt` |
| La marque d'une suite | `translation-suite.ts` | `TranslationSuite.swift` | `TranslationSuite.kt` |

Le web consomme `@meeshy/shared`, les miroirs passent les vecteurs. Seule la règle est partagée : le stockage, le réseau et l'état d'écran restent au client.

**Règle d'ordre** : une proposition qui touche une loi (4, 5, 6) s'écrit d'abord dans `packages/shared` avec ses vecteurs et ses trois miroirs, dans un seul lot ; les kits et les hôtes viennent ensuite, un lot par client.

### Loi 11 · Ce que le serveur prépare suit le geste

Le geste mène à la langue de l'interface. Pour qu'il soit immédiat, c'est cette langue que le serveur doit préparer en premier. Aujourd'hui la passerelle prépare `systemLanguage`, `regionalLanguage`, `customDestinationLanguage` et `deviceLocale` ; `translationLanguage` ne sert qu'aux notifications et aux compteurs de qualité.

C'est une **recommandation**, portée à la décision #26322 (combien de langues préparer d'avance), qui attend une mesure de coût : la langue de l'interface de chaque membre d'abord, le reste à la demande.

## Le kit

- **K51, la marque.** La densité `action` (glyphe et verbe) s'inscrit dans sa fiche avec ses mesures, pour les trois kits. Elle gagne les états de la loi 4, les deux verbes du vocal et la ligne de voix de la loi 7, et le seuil d'appui long passé par l'hôte.
- **K58, la feuille.** Elle gagne la rangée de réglage de la loi 6.

## Les neuf décisions

| N° | Question | Décision | Raison | Suivi |
|---|---|---|---|---|
| D1 | Dans les bulles : une marque par suite ou par message ? | **Par suite.** | Le web et Android le font ; iOS était le seul écart. Trois touchers deviennent un. | #26424 |
| D2 | Post et commentaire : la marque sous le texte ou au-dessus ? | **Sous le texte.** | Une seule règle pour tout contenu ; le web et Android le font. | #26425 |
| D3 | L'offre « Toujours traduire cette conversation » au deuxième geste ? | **Oui**, une fois par conversation, dans la bande au-dessus du champ. | Le réglage existe à quatre gestes du fil et rien n'y conduit. | #26427 |
| D4 | La rangée de réglage en tête de la feuille ? | **Oui.** | Deux gestes au lieu de quatre, à l'endroit où on cherche. | #26428 |
| D5 | La marque dit-elle l'attente du réseau, l'échec et l'indisponible ? | **Oui.** Un échec sous les yeux vaut annonce. | Un échec muet se repropose à l'identique. | #26426 |
| D6 | Sous un vocal : « Écouter en français », et le nom de la voix ? | **Oui.** | On écoute un vocal, et une voix clonée s'annonce. | #26429 |
| D7 | La question de langue à l'envoi retient-elle l'envoi ? | **Tranchée par #26408** : la question est posée à l'envoi, une fois par brouillon, et l'envoi attend la réponse. | Une langue détectée ne s'applique jamais en silence (#26317). | fait |
| D8 | Le serveur prépare-t-il la langue de l'interface, et où mène le geste ? | **Le geste mène à la langue de l'interface** (la loi le dit déjà). Préparer cette langue en premier est recommandé. | Sans elle, le geste attend une demande. | #26322 |
| D9 | « Traduction incorrecte » sur une route qui ne garde aucun texte ? | **Faite par #26408.** | La paire, le moteur, le type de contenu ; jamais le texte. | fait |
| D10 | À quelle langue la question d'envoi compare-t-elle le texte, dans une conversation ? | **À la dernière langue qu'on y a écrite** (demande du 2026-12-27, #26727, postérieure aux neuf premières). Cette langue est active d'office dans la pastille, même si elle diffère de l'interface, et l'envoi ne la redemande plus. Une autre langue reconnue pose encore la question, et sa réponse devient la langue retenue. Hors d'une conversation, l'interface garde son rang. | On écrit à quelqu'un dans la langue qu'on lui écrivait déjà ; la question revenait à chaque message. `resolveComposeLanguage()` décide, la mémoire est locale, par compte et par conversation. | #26727 |

## Les vues

Huit planches, dans [`traduction-vue-finale/`](traduction-vue-finale/). Les planches 3 à 7 sont les cibles ; 1, 2 et 8 situent.

| N° | Planche | Ce qu'elle porte | Lois |
|---|---|---|---|
| 1 | [Le constat](traduction-vue-finale/captures/1-constat.png) | Ce qui tient, ce que #26408 a apporté, ce qui reste. | — |
| 2 | [Relevé iOS, surface par surface](traduction-vue-finale/captures/2-releve-ios.png) | Où la marque et la feuille sont montées sur iOS. | 1 |
| 3 | [L'échelle du geste](traduction-vue-finale/captures/3-echelle-du-geste.png) | Une marque par suite, l'offre de conversation, la rangée de la feuille. | 3, 5, 6 |
| 4 | [Les états de la marque](traduction-vue-finale/captures/4-etats-de-la-marque.png) | Les six états, et une marque à essayer (planche interactive). | 4 |
| 5 | [Une seule place, et la voix](traduction-vue-finale/captures/5-une-seule-place-et-la-voix.png) | Post et commentaire, vocal, aperçu de liste, appui long. | 2, 7, 9 |
| 6 | [Lire sans les yeux, lire en grand](traduction-vue-finale/captures/6-lire-sans-les-yeux.png) | VoiceOver, très grand texte, contraste mesuré. | 8 |
| 7 | [L'arrière-plan, et l'envoi](traduction-vue-finale/captures/7-envoi-et-arriere-plan.png) | Ce que le serveur prépare, les délais d'une demande, et ce que #26408 a posé à l'envoi. | 11 |
| 8 | [Contrat entre les clients, décisions, lots](traduction-vue-finale/captures/8-contrat-decisions-lots.png) | Qui fait foi, les neuf décisions, l'ordre des lots. | 10 |

## Les lots

Un lot est une issue, une branche `claude/<clé>` et une PR. Une loi d'abord, ses hôtes ensuite.

| Ordre | Clé | Issue | Où | Ce qu'il livre |
|---|---|---|---|---|
| 0 | `traduction-vue-finale` | #26423 | docs | Ce document, les planches, le paragraphe « Prisme Linguistique » d'`apps/ios/CLAUDE.md`. |
| 1 | `ios-marque-par-suite` | #26424 | iOS | Loi 3 dans les bulles. |
| 1 | `ios-marque-sous-le-texte` | #26425 | iOS | Loi 2 pour le post et le commentaire. |
| 1 | `ios-appui-long-marque` | #26431 | iOS, kit | Le seuil de 0,3 s. |
| 1 | `loi-etats-marque` | #26426 | partagé, miroirs Swift et Kotlin | Loi 4 : la loi, ses vecteurs, ses trois miroirs. |
| 2 | `web-etats-marque`, `ios-etats-marque`, `android-etats-marque` | #26426 | un par client | Loi 4 : K51 et les hôtes. |
| 2 | `ios-lecteur-ecran`, `android-lecteur-ecran`, `web-lecteur-ecran` | #26430 | un par client | Loi 8. |
| 2 | `lois-pieces-clientes` | #26433 | partagé, web, miroirs | Loi 10. |
| 3 | `loi-offre-conversation`, puis un hôte par client | #26427 | partagé, puis clients | Loi 5. |
| 3 | `loi-rangee-feuille`, puis un hôte par client | #26428 | partagé, puis clients | Loi 6. |
| 3 | `voix-ecouter-en`, un par client | #26429 | clients | Loi 7. |
| 3 | `apercu-traduit` | #26432 | iOS, puis web et Android | Loi 9. |

Le workflow du dépôt qui les développe est `meeshy-issues-dev` (`.claude/workflows/meeshy-issues-dev.js`) : un worktree et une PR prête par lot, preuve par les workflows `ios.yml`, `android.yml`, `sdk-tests.yml` et `ci.yml` lancés sur la branche.

## Contrat entre les trois clients

- **iOS est la référence d'interface** ; `packages/shared` est la référence des règles. Un écart d'iOS avec les deux autres clients (lois 2 et 3) se corrige sur iOS.
- **Les mots sont les mêmes partout** : « Voir en français », « Voir l'original », « Traduction en cours… », « En attente du réseau », « Réessayer », « Indisponible en français », « Écouter en français », « Écouter l'original », « Toujours traduire cette conversation », « Traduire automatiquement en français », « Comme le réglage général », « Explorer les langues ».
- **À ne pas recopier d'iOS** : le demi-effacement de « Traduction en cours… », le verbe tenu sur une seule ligne en très grand texte, l'absence de langue pour le lecteur d'écran.
- **Deux pièges de la directive**, valables partout : ne jamais vider `ReaderPrism` ni `resolveUserLanguagesOrdered` pour obtenir l'original, et ne jamais relire `autoTranslateEnabled`.

## À vérifier sur appareil

Le code ne permet pas de trancher ces points ; chaque lot qui les touche les consigne dans son commentaire de clôture.

1. VoiceOver lit-il un message espagnol avec une voix espagnole ?
2. Avec VoiceOver, la marque d'une bulle est-elle atteignable, et sous quel nom ?
3. À la plus grande taille de texte, le verbe est-il coupé ?
4. Un lien ou une mention dans la dernière ligne d'un message reste-t-il touchable sous la cible de la marque ?
5. Un original en arabe dans une interface en français s'aligne-t-il et se lit-il de droite à gauche ?
6. Un appui relâché entre 0,3 et 0,5 s sur la marque : bascule, feuille, ou rien ?

## Limites

- Tout repose sur une lecture du code ; rien n'a été compilé ni essayé sur un appareil.
- Hors de ce document : un geste dans la bannière de notification, les seuils qui feront passer une paire en automatique (#26321), l'iPad et le mode sombre des schémas.
- Le seuil de deux suites de la loi 5 est une proposition à mesurer à l'usage.
- La loi 11 est une recommandation ; la décision appartient à #26322.
