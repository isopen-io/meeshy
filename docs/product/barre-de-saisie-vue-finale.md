# Barre de saisie : la vue cible

> **Proposition du 2026-12-05, révisée par le porteur le 2026-12-06** (lois 9 à 13, loi 4 remplacée), **complétée par ses décisions du 2026-12-06** (section ci-dessous, lois 14 et 15, écrans 3 bis, 13 et 14). Elle porte sur la barre de saisie des messages (`UniversalComposerBar` sur iOS, ses miroirs Android et web). L'ÉTAT des tâches vit dans les issues du jalon [#312](https://github.com/isopen-io/meeshy/milestone/312), jamais ici. La référence est iOS.

> **2026-12-17 — la barre passe sur UNE ligne** : [`barre-de-saisie-une-ligne/`](barre-de-saisie-une-ligne/README.md) supersède les lois 2, 3 et 5 ci-dessous et amende les décisions 15 et 18. Ses critères d'acceptation font foi là où les deux divergent.

- Sources des planches (une par écran) : [`barre-de-saisie-vue-finale/src/`](barre-de-saisie-vue-finale/src/)
- Captures : [`barre-de-saisie-vue-finale/vues/`](barre-de-saisie-vue-finale/vues/). Elles se régénèrent, aucune n'est posée à la main : `python3 docs/product/barre-de-saisie-vue-finale/build.py` puis `node docs/product/barre-de-saisie-vue-finale/capture.js`.
- Cadrage du canevas : [`barre-de-saisie-vue-finale/canvas.json`](barre-de-saisie-vue-finale/canvas.json)
- Un rendu en artifact a existé (`https://claude.ai/artifact/SbcFQQprW7Fmzcd7ZNfcSV`) : il est éphémère et privé, ce fichier fait foi.

**Conformité = disposition, hiérarchie, états et gestes.** Polices, rayons, verre et teintes viennent du design system de chaque plateforme ; les captures sont des schémas, pas une charte.

## Le constat (lu dans le code iOS le 2026-12-05)

- La barre affiche deux rangées et jusqu'à 12 contrôles en conversation.
- Trois features ont plusieurs portes : le vocal (micro du champ, tuile « Vocal » du panneau, bouton replié), les photos (porte de la rangée d'outils, grille des récents, sa tuile « + », poignée), l'emoji (bande rapide, tuile « Emoji », appui long).
- Les glissements décident à la levée du doigt (seuil de 80 pt sur la barre, loi `ComposerPanelHandleLaw` sur la poignée).
- Le panneau des pièces prend déjà la place du clavier, mais ses tuiles le referment pour ouvrir une feuille.
- L'onde d'une prise vocale faisait 28 pt de haut dans une capsule.

## Les lois

1. **Une feature, un chemin.** Un raccourci (appui long) peut doubler un chemin visible ; il n'est jamais le seul, et VoiceOver a toujours une action nommée.
2. **La rangée d'outils reste affichée, au repos comme en écriture** (décision relayée le 2026-12-05, #21964). Elle porte ce qui QUALIFIE l'envoi : éphémère, flou, vue unique, effets, compteur, repli.
3. **La caméra reste en haut à droite de la plaque, et l'appui long dessus ouvre la photothèque** (même décision). La porte « photothèque » de la rangée disparaît à son profit.
4. **(+) déplie le panneau d'ajout sous la barre, à la place du clavier** (remplacée le 2026-12-06 par [`panneau-d-ajout-vue-finale.md`](panneau-d-ajout-vue-finale.md), #22411, qui fait foi sur sa disposition) : neuf onglets EN BAS — Récents · Galerie · Fichiers · Stickers · Sondage · Position · Contact · Emoji · Meeshy —, des filtres EN HAUT propres à chaque onglet, une poignée de défilement rapide à droite qui annonce où l'on est. Ce qu'on choisit rejoint la zone d'attachement au-dessus du champ, le panneau reste ouvert, (+) porte le compte. *(Texte d'origine : « (+) est le tiroir de tout ce qu'on ajoute … onglets balayables Récents · Stickers · Emoji · Plus ; pas d'onglet Caméra. »)*
5. **Pendant une prise vocale, toute la plaque est l'enregistreur** : grand minuteur, onde pleine largeur, puis annuler · garder (vers les pièces jointes) · envoyer.
6. **Les glissements suivent le doigt et restent annulables.** Bas sur la barre : ferme le clavier ou le tiroir. Poignée du tiroir : haut il grandit, bas il se ferme. Horizontal dans le tiroir : change d'onglet. Micro maintenu : enregistre ; relâcher envoie, glisser à gauche annule, vers le haut verrouille.
7. **« Réduire les animations » garde l'intention** : onde fixe et minuteur, aucun morphing.
8. **Un hôte qui ne câble pas une porte ne la voit pas** (conversation, commentaires, story, aperçu de notification, réponse à un média).
9. **Pendant la saisie, la bande au-dessus du champ propose une dizaine d'emojis tirés du texte** (#22483). Rangée défilable, nourrie par les mots tapés ou dictés, sinon par les emojis les plus récents ; toucher un emoji l'insère au curseur. Elle occupe la bande unique au-dessus de la rangée d'outils, là où l'éphémère montre ses options, entre avec le rebond Meeshy, et en simple fondu, sans mouvement, en mode économie d'énergie ou sous « Réduire les animations » (décision 1 du 2026-12-07).
10. **(@) se place juste AVANT la pastille de langue (FR), dans le champ** (#22484). Quand le texte est assez long pour les atteindre, (@) et (FR) se posent PAR-DESSUS le texte, en verre, sans le repousser. Taper « @ » ou toucher (@) ouvre, dans la même bande, une rangée de chips à défilement horizontal : avatar avec sa décoration et son cercle, point de présence (rien si le serveur ne sert pas la présence, loi de visibilité), nom donné dans les contacts de l'utilisateur connecté, sinon nom affiché. Ce qu'on tape après « @ » filtre la rangée. VoiceOver et TalkBack : action nommée « Mentionner ».
11. **À droite du champ, un seul sticker suggéré remplace les emojis rapides** (#22485). Il est choisi d'après le message en cours, sinon c'est le plus récent. Le toucher ouvre le panneau d'ajout sur l'onglet Stickers.
12. **Le détail d'une protection armée s'affiche quelques secondes, puis disparaît** (#22489) — « Vue unique armée », durée de l'éphémère, flou. À côté du détail, un décompte (« s'efface dans 3 s ») dit quand il partira. Ensuite seul le code couleur de l'outil, dans la rangée, dit que la protection est armée. Sous « Réduire les animations » ou en économie d'énergie, il paraît et part en simple fondu, sans mouvement (décision 1 du 2026-12-07).
13. **Le compteur de caractères n'apparaît qu'à 50 caractères de la limite** (#22490) et compte ce qui reste. Dépasser la limite ne bloque jamais la frappe : rien n'est tronqué ni refusé, seul l'envoi se désactive, et le compteur passe en négatif, dans la couleur d'erreur, jusqu'à ce que le texte repasse sous la limite.

14. **Toucher une chip de mention insère la mention, et la rangée met les membres de la conversation d'abord** (décision du 2026-12-06, précise la loi 10 sans la changer). « @Ma » devient le jeton « @Maman » suivi d'une espace, la bande se rend aux emojis du texte. La chip est dessinée par le composant d'avatar CENTRAL de chaque plateforme (`MeeshyAvatar` sur iOS), pour que la loi de taille des décorations s'y applique sans rognage ; elle ne montre que la présence et le cercle que le serveur sert (loi de visibilité de la présence : un Ami est « en ligne » ou rien, hors amitié rien).
15. **« Ajouter à mon Kernel » se pose dans le menu d'appui long de TOUT média, partout où « Enregistrer » est permis, et nulle part ailleurs** (décision du 2026-12-06, #21480). Pièce jointe de message, post, story, réel, commentaire, média de profil, visionneuse plein écran : l'entrée suit « Enregistrer dans Photos » dans le menu existant de la surface. Elle est ABSENTE sur un contenu protégé (vue unique, éphémère, flouté, capture interdite) — la loi qui gouverne « Enregistrer » (`CaptureSaveLaw` et ses jumelles) en décide, aucune règle parallèle — et absente quand le serveur ne sert pas le Kernel (#22601). Le média se chiffre SUR L'APPAREIL puis rejoint la catégorie déduite de son type ; coffre verrouillé ⇒ le code est demandé, puis l'ajout reprend sans autre geste.

**Priorité de la bande au-dessus du champ** : les mentions ouvertes, puis les emojis du texte, puis le détail temporaire d'une protection. Une seule chose l'occupe à la fois.

## Les écrans

| # | Écran | Capture | Ce qu'il fixe |
|---|---|---|---|
| 1 | Repos | [`vues/Main.png`](barre-de-saisie-vue-finale/vues/Main.png) | deux rangées ; caméra en haut à droite ; micro dans le champ, (@) juste avant (FR) ; un sticker (le plus récent) à droite du champ |
| 2 | Écriture | [`vues/Ecriture.png`](barre-de-saisie-vue-finale/vues/Ecriture.png) | bande d'emojis tirés du texte (loi 9) ; protection armée rappelée par la seule couleur de l'outil ; sticker suggéré ; Retour envoie (décision 16 — la capture montre encore l'ancien bouton) |
| 3 | Mentions | [`vues/Mentions.png`](barre-de-saisie-vue-finale/vues/Mentions.png) | chips horizontales dans la bande : MEMBRES d'abord, puis contacts ; avatar décoré et cerclé, présence servie, nom des contacts ; « @Ma » filtre (lois 10 et 14) |
| 3 bis | Mention insérée | [`vues/MentionInseree.png`](barre-de-saisie-vue-finale/vues/MentionInseree.png) | la chip touchée devient le jeton « @Maman » ; la bande revient aux emojis du texte (loi 14) |
| 4 | Texte long | [`vues/TexteLong.png`](barre-de-saisie-vue-finale/vues/TexteLong.png) | (@) et (FR) posés en verre par-dessus le texte (loi 10) ; compteur encore caché |
| 5 | Protection armée, détail | [`vues/ProtectionDetail.png`](barre-de-saisie-vue-finale/vues/ProtectionDetail.png) | le détail de l'éphémère dans la bande au-dessus de la rangée d'outils, avec son décompte « s'efface dans 3 s » (loi 12) |
| 6 | Protection armée, après | [`vues/ProtectionApres.png`](barre-de-saisie-vue-finale/vues/ProtectionApres.png) | détail disparu ; seule la couleur de la flamme le rappelle |
| 7 | Compteur à 50 restants | [`vues/CompteurProche.png`](barre-de-saisie-vue-finale/vues/CompteurProche.png) | le compteur apparaît et compte ce qui reste, « 47 » (loi 13) |
| 8 | Limite dépassée | [`vues/CompteurDepasse.png`](barre-de-saisie-vue-finale/vues/CompteurDepasse.png) | la frappe continue ; « −12 » en couleur d'erreur ; Retour vibre et n'envoie pas, verbe « Envoyer (n) » ou coche d'édition éteints (décision 23 — la capture montre encore l'ancien bouton) |
| 9 | Sticker suggéré | [`vues/Sticker.png`](barre-de-saisie-vue-finale/vues/Sticker.png) | un sticker tiré du message (« anniversaire » → gâteau) ; le toucher ouvre l'onglet Stickers (loi 11) |
| 10 | Panneau d'ajout | [`vues/Panneau.png`](barre-de-saisie-vue-finale/vues/Panneau.png) | filtres en haut, neuf onglets en bas, poignée de défilement rapide, sélection numérotée, zone d'attachement, compte sur (+) (loi 4) |
| 11 | Panneau sur Stickers | [`vues/PanneauStickers.png`](barre-de-saisie-vue-finale/vues/PanneauStickers.png) | l'onglet Stickers ouvert par le sticker suggéré, filtres et poignée par pack |
| 12 | Enregistrement | [`vues/Enregistrement.png`](barre-de-saisie-vue-finale/vues/Enregistrement.png) | plaque entière, trois issues |
| 13 | Ajouter à mon Kernel | [`vues/AjouterKernel.png`](barre-de-saisie-vue-finale/vues/AjouterKernel.png) | menu d'appui long d'un média : l'entrée suit « Enregistrer dans Photos » ; absente sur un contenu protégé (loi 15) |
| 14 | Kernel verrouillé | [`vues/KernelVerrouille.png`](barre-de-saisie-vue-finale/vues/KernelVerrouille.png) | le code est demandé, le média en attente est montré avec sa catégorie, l'ajout reprend seul (loi 15) |

## Décisions du 2026-12-06

Demandes du porteur relayées le 2026-12-06. **La révision du même jour (lois 9 à 13, commit `a9e346879e`) prime là où elles divergent** ; elles ne la réécrivent pas, elles la complètent.

| # | Demande | Ce qui est retenu |
|---|---|---|
| 1 | Dans le CHAMP, au même titre que le micro : le micro, le choix de langue et un bouton « @ » | **Retenu tel quel** : c'est la loi 10 — micro à gauche dans le champ, (@) juste avant (FR). |
| 2 | « @ » (ou le bouton) ouvre au-dessus de la zone une liste horizontale de chips : membres d'abord, filtrés par ce qui suit « @ » ; avatar avec présence, cercle et décoration par le composant d'avatar central ; toucher insère la mention ; la chip n'affiche que ce que le serveur sert | **Retenu** : loi 10 (bande, chips, filtre, présence servie) **précisée par la loi 14** (membres d'abord, insertion en jeton, avatar central pour la loi de taille des décorations — `docs/product/decorations-tailles.md` quand il existe). Écrans 3 et 3 bis. |
| 3 | La bande d'emojis rapides, aujourd'hui à DROITE, passe EN HAUT par défaut et défile horizontalement | **Retenu sous la forme de la loi 9** : la bande au-dessus du champ, défilable, porte les emojis TIRÉS DU TEXTE (sinon les plus récents) pendant la saisie ; au repos elle est vide et la plaque reste à deux rangées (écran 1). La place à droite revient au sticker (loi 11). |
| 4 | À GAUCHE du champ, un seul sticker qui change avec le texte (suggestion locale, rien n'est envoyé au serveur en conversation E2EE) ; un toucher ouvre l'onglet Stickers du panneau en mode « instant », avec Récents, Favoris… | **La loi 11 prime sur la place : le sticker est à DROITE du champ.** Retenus de la demande : la suggestion se calcule SUR L'APPAREIL, à partir du texte en cours, sans aucun appel réseau dans une conversation chiffrée (ni dans une autre : la règle est la même partout, plus simple à prouver) ; le toucher ouvre le panneau d'ajout (#22411) sur Stickers, filtre « Suggérés » actif, Récents et Favoris en filtres voisins (écran 11). L'onglet appartient au panneau : la barre l'appelle par son API, elle ne le redessine pas. |
| 6 | « Ajouter à mon Kernel » par appui long sur n'importe quel média, jamais sur un contenu protégé ; chiffré sur l'appareil ; coffre verrouillé ⇒ code puis reprise ; serveur sans Kernel ⇒ absent | **Retenu : loi 15**, écrans 13 et 14. Lot de cryptographie : il passe par l'agent `auditeur-adversarial` avant d'être retenu. |

**Rétrocompatibilité des sources (demande 5, hors barre, consignée pour mémoire).** Une passerelle de production plus ancienne que le 2026-12-04 rend `404` sur `GET /api/v1/me/media-library` et `/api/v1/me/kernel/*`. Le client le mémorise par serveur, sans requête de plus : l'onglet Scènes, l'onglet Kernel et l'entrée Kernel (réglages, appui long) sont alors ABSENTS — jamais grisés ni « bientôt ». Un vrai échec réseau, lui, dit l'erreur avec « Réessayer ». La feuille Sources et les onglets du panneau appartiennent à #22411 : leur part s'y fait.

## Décisions du 2026-12-07

Demande du porteur du 2026-12-07 (« Il faut voir la planche, le plan et bien partir de dev »). **Elle prime sur les sections précédentes là où elles divergent.** Relevé de l'état de `dev` fait au simulateur le même jour (captures `avant-*.png` du lot de conception, non versionnées).

| # | Décision | Ce qu'elle change |
|---|---|---|
| 1 | **Une seule bande au-dessus de la barre, à l'emplacement exact où l'éphémère affiche ses options** | Sur `dev`, les options de l'éphémère et des effets s'ouvrent AU-DESSUS de la rangée d'outils (`UniversalComposerBar+Layout.swift:158`), tandis que les chips de mention, les emojis du texte et le détail de protection s'ouvrent SOUS elle, contre le champ (`ComposerFieldBand`, `UniversalComposerBar+Layout.swift:101`). Il n'y a plus qu'UN emplacement, celui des options de l'éphémère ; tout ce qui s'y affiche y passe, animé par `MeeshyMotion` (fondu sous « Réduire les animations »). |
| 2 | **Arbitrage de la bande : mentions > détail de protection > emojis du texte** | Remplace la « Priorité de la bande » ci-dessus (mentions > emojis > détail). Un détail de protection qui vient d'être armé passe donc devant les emojis pendant ses quelques secondes (loi 12), puis rend la place. Les options ouvertes d'un outil (durée de l'éphémère, effets) occupent la bande tant qu'elles sont ouvertes, avant tout le reste. |
| 3 | **Chips de mention espacées, avec avatar** | Cible tactile 44 pt, marge interne et interligne généreux, avatar par `MeeshyAvatar` (décoration et cercle, présence servie seulement selon la loi de visibilité), nom ; « @Ma » filtre, membres d'abord (loi 14). Sur `dev` les chips sont serrées, grises et sans décoration lisible. Toucher insère la mention. |
| 4 | **Toucher (@) écrit un « @ » seulement s'il le faut** | Pas de second « @ » si une mention est en cours, une espace avant si le mot précédent la touche. Règle reprise du lot interrompu du 2026-12-06 (`ComposerMentionTrigger.opening`). Sur `dev`, (@) insère toujours « @ ». |
| 5 | **(@) sur tous les hôtes qui servent les mentions, et seulement eux** | Commentaires de publication, détail de publication, réponse à un média, story : chacun déclare s'il sert les mentions ; un hôte qui ne les sert pas ne montre pas (@) (loi 8). |
| 6 | **Les emojis passent EN HAUT, plus rien à droite** | La rangée d'emojis rapides encore posée à DROITE du champ (`UniversalComposerBar+Send.swift:85`, `QuickEmojiGrid`) se retire : les emojis vivent dans la bande du haut, tirés du texte (loi 9). La place à droite revient au sticker suggéré (loi 11) ou à l'envoi. |
| 7 | **Le panneau sous la barre montre les VUES en ligne et se tire au doigt** | Voir [`panneau-d-ajout-vue-finale.md`](panneau-d-ajout-vue-finale.md) § « Décisions du 2026-12-07 ». |

### Retours du porteur du 2026-12-07 après-midi (#22767)

| # | Décision | Ce qu'elle change |
|---|---|---|
| 8 | **Les emojis du texte s'AJOUTENT en tête des habituels, ils ne les remplacent jamais** | Pendant la saisie, la bande porte d'abord les emojis que le texte appelle (au plus une dizaine, le dernier mot d'abord), puis la rangée habituelle (récents, puis défauts), sans doublon. « joyeux anniversaire » ⇒ 🎂 🎉 … puis 😂 ❤️ 👍 … (`ComposerTextEmojis.suggestions`). |
| 9 | **Un sticker à DROITE du champ : la décision 6 ne l'a jamais retiré** | « Plus rien à droite » visait la rangée d'emojis rapides, pas le sticker. À droite du champ, UN sticker : celui que le texte appelle (par les mêmes emojis que la bande, calcul sur l'appareil, rien n'est envoyé au serveur, E2EE compris), sinon le plus récent, sinon le premier du catalogue (`ComposerStickerSuggestion`). Au repos il prend la place de l'envoi ; pendant la saisie il est juste avant lui. Le toucher ouvre le panneau d'ajout EN LIGNE sous la barre, sur l'onglet Stickers (voir 12). |
| 10 | **Les chips de mention portent la couleur de la PERSONNE** | Le verre de la chip est teinté de la couleur qui représente le membre ailleurs dans l'app (`DynamicColorGenerator.colorForName`, la même que son avatar), jamais de celle de la conversation ; le nom reste en encre primaire (AA). Livré par 416694f89b. |
| 11 | ~~**Le glissé vers le bas qui réduit la barre est FRANC**~~ (remplacée par la décision 15) | Aucun doigt parti du champ (ou de ses poignées, 16 pt autour), ni aucun doigt pendant qu'une sélection est posée, ne réduit la barre : sélectionner, étendre une sélection, déplacer le curseur à la loupe restent libres. Ailleurs, le glissé s'engage seulement s'il part nettement vers le bas (\|dy\| > 2·\|dx\|) et réduit au-delà de 80 pt ; un doigt parti de travers est abandonné pour tout le toucher ; la barre suit le doigt et revient au ressort sous le seuil (`ComposerSwipeDownLaw`, `ComposerRowDragRoute`). |
| 12 | **La case du sticker est celle de la planche, et le panneau s'ouvre sur l'écran 11** (relecture du lot, #22767) | La case est un carré crème plein (ambre du kit à 10 %, 18 % en sombre) que le sticker remplit ; tiré du texte, elle porte la bordure d'accent de la conversation, le plus récent n'en a pas (écrans 1, 2, 9, `ComposerStickerCell`). Toucher la case ouvre l'onglet Stickers sur ses filtres EN HAUT — « Suggérés · Récents · Favoris · Fête · Amour · … · Tous » —, « Suggérés » actif quand le sticker vient du texte (« Récents » quand il est le plus récent), une section « Suggérés pour « mot » » en quatre colonnes de cases crème, le sticker de la barre encadré, puis une section par filtre ; choisir un filtre amène sa section en tête, la poignée de défilement nomme la section (`ComposerStickerShelf`). Un filtre vide est ABSENT (pas de « Suggérés » sans mot qui appelle un sticker, pas de « Favoris » sans favori). « Tous » rend dans le panneau la feuille complète (recherche, packs, gabarits, boutique) : rien de ce qu'elle offrait ne se perd. Les intentions du catalogue Mee nomment les filtres ; la planche dessine « Rire », que le catalogue n'a pas (« Fête » couvre « Rire et fêter »). Le panneau reçoit l'onglet par sa sélection (`MeeshyAddPanel(selection:)`), jamais par une nouvelle identité : toucher la case quand il est ouvert sur Galerie change d'onglet sans perdre la sélection, le défilement ni la détente. |
| 13 | ~~**Le glissé juge sa direction sur le CHEMIN, et la sélection garde tout doigt**~~ (relecture du lot, #22767 ; remplacée par la décision 15) | Tant que le doigt n'a pas pris de direction franche, le geste attend : il n'est ni engagé ni abandonné (7 pt de côté pour 8 pt vers le bas, puis franchement vers le bas, réduit la barre). Il n'est abandonné que plutôt horizontal ou vers le haut (`ComposerSwipeDownLaw.direction`). Une sélection posée garde le doigt d'où qu'il parte, bande d'emojis et rangée d'outils comprises, pas seulement la rangée du champ. |
| 14 | **Le texte se lit une fois par frappe** (relecture du lot, #22767) | La bande et le sticker partagent la même lecture (`ComposerTextReading`, gardée par la barre tant que le texte ne change pas) : un texte long collé n'est plus découpé trois fois à chaque caractère. La bande porte au plus vingt emojis : dix tirés du texte, puis dix habituels. « joyeux » seul n'appelle plus 🎉 (« joyeux Noël »). |

### Retour du porteur du 2026-12-07, 18 h 45

| # | Décision | Ce qu'elle change |
|---|---|---|
| 15 | **Plus AUCUN glissé sur la barre de saisie** | Le glissé vers le bas qui réduisait la barre, cachait le clavier ou fermait le panneau d'ajout n'existe plus, quel que soit son seuil : sélectionner, étendre une sélection et déplacer le curseur sont libres partout. Pour cacher : le ⌄ de la barre, ou le défilement franc du fil vers les messages anciens (`KeyboardFirstScrollGate`), qui ferme le clavier ET le panneau du (+) (`ComposerAddPanelPresence`). Seul l'appui parti du micro reste un geste de la rangée (`ComposerRowDragRoute`). `ComposerSwipeDownLaw`, `ComposerSwipeDownArea` et la poignée de la barre minimisée se retirent. |

Tableau des écrans mis à jour : les écrans 2, 3, 3 bis et 5 se lisent avec la bande AU-DESSUS de la rangée d'outils (emplacement des options de l'éphémère) ; l'écran 2 n'a plus d'emojis rapides à droite, seulement le sticker. Les captures de `vues/` ont été régénérées dans le lot de la bande (`build.py` puis `capture.js`, #22692). Pendant une prise vocale la bande se vide : toute la plaque est l'enregistreur (loi 5).

### Retours du porteur du 2026-12-07, 20 h 45

| # | Décision | Ce que ça veut dire |
|---|---|---|
| 16 | **Plus de bouton d'envoi : la touche Retour envoie** | La barre ne porte plus de bouton d'envoi. La touche Retour du clavier (`.submitLabel(.send)`, teintée de l'accent) envoie toujours, texte long compris : la borne des sept mots qui la changeait en saut de ligne est retirée (un texte multi-lignes reste possible par collage, et Maj/Option + Retour au clavier matériel). Pièces jointes seules : Retour envoie aussi ; le micro reste pour le vocal, la plaque d'enregistrement garde son envoi. Les cadres à mots passent à l'appui long du sticker suggéré (action VoiceOver nommée, présente seulement si l'hôte sait les envoyer). Remplace la loi 11 sur ce point (« au repos le sticker remplace l'envoi »). |
| 17 | **Le (@) est très transparent, le texte passe dessous** | L'icône (@) n'a plus de disque plein : son glyphe garde l'encre lisible de l'accent, à 28 % d'opacité ; le texte saisi passe dessous et se lit au travers, le champ n'est pas tronqué, la cible reste de 44 pt. |
| 18 | **Les emojis de la bande s'affichent en continu** | La rangée est visible dès le repos, avant toute frappe et sans focus (rangée habituelle, puis les emojis du texte concaténés en tête, décision 9). Elle défile avec une marge de début et de fin plus large que le rayon de la plaque, et ses bords se fondent. Les options d'un outil (éphémère, effets), les mentions et le détail d'une protection la remplacent ; elle revient quand ils se ferment. |
| 19 | **Le sticker est posé sur la barre, sans cadre, et suit le texte** | Plus de case crème ni de bordure (remplace la décision 12 pour la barre ; les cases du panneau restent). Le sticker est choisi d'après le texte en cours, mis à jour quand la frappe marque une pause (280 ms), et change en tourbillon ; texte vide : le plus récent, sinon le premier du catalogue. Le toucher ouvre toujours l'onglet Stickers sous la barre. |

### Relecture du lot `ios-panneau-graine`, 2026-12-08

| # | Décision | Ce que ça veut dire |
|---|---|---|
| 20 | **Le panneau ouvert porte l'envoi : « Envoyer (n) »** | Ouvrir le (+) retire le clavier, donc la touche Retour — au doigt, au clavier matériel de l'iPad (le champ n'a plus le focus) et pour VoiceOver. Sans bouton d'envoi dans la barre (décision 16), envoyer des pièces seules coûtait trois gestes (toucher le champ, attendre le clavier, Retour). Le panneau sous la barre porte donc, dès qu'il y a quelque chose à envoyer, le verbe « Envoyer (n) » (n = pièces de la zone ; « Envoyer » pour un texte seul ; « Enregistrer » en édition) : un geste, comme Retour, qui envoie puis referme le panneau. Retour du clavier matériel le déclenche aussi (action par défaut). Rien à envoyer : pas de verbe. Au-delà de la limite, le verbe reste visible et ÉTEINT (écran 8). Loi : `ComposerAddPanelVerbLaw`, verbe du kit K56 désormais servi dans les deux présentations. |
| 21 | **Une édition a une action visible : la coche** | En édition, le sticker s'efface et une coche « Enregistrer les modifications », teintée de l'accent, prend sa place à droite du champ ; éteinte au-delà de la limite. Retour enregistre toujours. |
| 22 | **La rangée d'emojis au repos se décide par hôte** | Conversation, commentaires, détail d'une publication, message rapide d'une fiche : la rangée est là dès le repos (décision 18). Story et réponse à un média, où la barre est posée PAR-DESSUS l'image qu'on regarde : la rangée ne paraît que la barre engagée (champ au focus ou texte tapé) — au repos, 44 pt d'emojis couvriraient le média. Le détail d'une protection armée et les mentions passent dans les deux cas (`emojiBandAtRest`, `ComposerFieldBandOccupant.resolve`). |
| 23 | **Au-delà de la limite, l'envoi bloqué se voit** | Plus de bouton d'envoi à éteindre : le compteur négatif en couleur d'erreur (loi 13), la vibration d'erreur à Retour, et le verbe « Envoyer (n) » ou la coche d'édition visibles mais éteints quand ils sont à l'écran. |

Tableau des écrans relu (décisions 16 à 23) : l'écran 2 n'a plus d'« envoi » à droite — le sticker seul, Retour envoie ; l'écran 8 se lit « la frappe continue ; « −12 » en couleur d'erreur ; Retour vibre et n'envoie pas ; verbe ou coche éteints ». Les captures `vues/Ecriture.png` et `vues/CompteurDepasse.png` montrent encore le bouton d'envoi : elles sont PÉRIMÉES sur ce point et se régénèrent (`build.py` puis `capture.js`) au prochain passage de la planche ; le tableau ci-dessus fait foi en attendant.

### Demande du 2026-12-21 (#25553)

| # | Décision | Ce que ça veut dire |
|---|---|---|
| 24 | **Le micro est à gauche du champ, et le champ prend toute la largeur restante** | Au repos comme au focus : `(+) · micro · champ · caméra · sticker ou Envoyer`, sur iOS, web et Android. Le champ ne se resserre plus au repos (remplace la part de largeur de #25386, #25394 et #25491). Le micro et la caméra restent des boutons ronds hors du champ. Web : si l'invite ne tient pas, @ quitte le champ (taper « @ » ouvre la même liste), puis la caméra cède (appui long de (+)) ; le micro part en dernier. |

### Demande du 2026-12-22 (#25712)

| # | Décision | Ce que ça veut dire |
|---|---|---|
| 25 | **La barre est transparente, au repos comme au focus ; la plaque de verre ne paraît que pour porter ce qui s'ouvre avec elle** | Le champ et les boutons ronds portent chacun leur verre, donc se lisent sans plaque au-dessus du fil ; ce qui n'en avait pas (portes au-dessus de (+), compteur, sticker du web) le reçoit. La plaque paraît avec une bande au-dessus de la ligne (réponse, modification, pièces jointes, emojis, effets, mentions, détail d'une protection, onde du vocal, mise en forme) ou avec le panneau du (+), qui remplace le clavier et a besoin d'un fond. Ni le focus, ni le texte tapé, ni une protection armée sans bande ne l'appellent (remplace « une plaque au focus » de #25386). Bande et plaque paraissent et s'effacent ensemble, en fondu ; fondu court sous « Réduire les animations ». Un avis à la place de la barre (conversation fermée, mode lent) garde la plaque. iOS et Android : `ComposerPlateLaw` ; web : `thread-composer.css` et `composer-band.tsx`. |

## Les issues

| Issue | Sujet |
|---|---|
| #21961 | iOS : l'enregistrement vocal prend toute la plaque |
| #21962 | iOS : (+) se déforme en tiroir à onglets |
| #21963 | iOS : les glissements suivent le doigt et restent annulables |
| #21964 | Décision : rangée d'outils au repos, place de la caméra |
| #21965 | Android et web reproduisent la vue cible |
| #22411 | Panneau d'ajout : neuf onglets en bas, filtres en haut (remplace la loi 4) |
| #22483 | Une rangée d'emojis tirés du texte dans la bande au-dessus du champ |
| #22484 | (@) avant la langue ; mentions en chips dans la bande |
| #22485 | Un seul sticker suggéré à la place des emojis rapides |
| #22489 | Le détail d'une protection armée s'efface après quelques secondes |
| #22767 | iOS : emojis du texte en tête des habituels, sticker suggéré à droite, glissé franc (retours porteur) |
| #22490 | Compteur à 50 caractères de la limite ; dépasser désactive l'envoi sans bloquer la frappe |
| #22601 | iOS : une passerelle sans Scènes ni Kernel ne les fait pas voir ; un vrai échec propose « Réessayer » (demande 5) |
| #22602 | iOS : « Ajouter à mon Kernel » par appui long sur tout média enregistrable (loi 15) |
| #22603 | Web et Android : « Ajouter à mon Kernel » et rétrocompatibilité Scènes/Kernel (après #21489) |

## Ce qui reste ouvert

- La pastille de langue dans le champ (tous les écrans) n'a pas été tranchée par le porteur : aujourd'hui elle ferme la rangée d'outils (#9254).
- La décision de #21964 a été relayée en session ; elle attend la confirmation du porteur si ce n'est pas lui qui l'a donnée.
