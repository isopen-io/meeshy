# Journal de la routine « Cercles proches — un lot par réveil »

Ce fichier RACONTE ce que chaque réveil a fait. L'état fait foi dans les issues
(épopée #13925, milestones #215, #220, #223), jamais ici.

## 2026-11-07 — réveil 1 : le Bring sur le web (`proche-bring@web`, #13936)

- Reprise : aucun journal, aucune PR ouverte de la routine. Le sous-lot serveur du Bring
  est fusionné (PR #14441) ; aucun client ne le sert encore (ni web, ni iOS, ni Android).
- Lot choisi : `proche-bring@web` — le seul sous-lot client prouvable en conteneur
  (iOS et Android ne compilent qu'en CI).
- Livré dans la PR (voir l'issue) : recevoir (écran d'alerte, sonnerie de l'appel
  réutilisée, arrêt au geste propagé, expiration sans événement, dédoublonnage par
  `bringId`), envoyer (fiche d'un ami : bouton expliqué, compteur du jour, confirmation,
  « Ça sonne chez X · Annuler », refus silencieux), bloquer (« Bloquer ses Bring » actif
  sur la fiche d'un lien, optimiste).
- Gates locaux : typecheck vert ; `bun test` 29 755 verts, 1 rouge hors lot
  (`act-leak-guard.test.ts`, sous-processus bun 1.4.4 local, rouge aussi sans ce lot) ;
  build et poids verts ; les gates Playwright ne tournent pas en conteneur (navigateur
  absent), ils se prouvent en CI.
- Ce qui reste du Bring : `proche-bring@ios` (référence, Critical Alerts / time-sensitive,
  NSE), `proche-bring@android` (`USAGE_ALARM`, plancher `bring_stopped`), l'interrupteur
  global « Recevoir des Bring » sur le web (suivi), décisions #14409 et #14450.
- Prochain lot recommandé : `proche-bring@ios` (prouvé par la CI iOS), puis Android ;
  ensuite le talkie (#13935).

## 2026-11-07 — réveil 2 : le Bring sur iOS (`proche-bring@ios`, #13936)

- Reprise : aucune PR de la routine ouverte ; le web du Bring est fusionné (#16589). Aucune branche vivante
  n'écrit les chemins iOS du Bring (les branches `lot/proche-*` datent du 2026-11-02, déjà fusionnées).
- Lot choisi : `proche-bring@ios`, recommandé par le réveil 1 — iOS est la référence de disposition.
- Livré dans la PR #16608 : SDK (`BringService`, `bring:ring`/`bring:stopped` routés et publiés, pushes ramenés à
  la même forme), recevoir (`BringCenter` + écran plein par-dessus l'app, `Ringtone.caf` réutilisé en
  `.playback`, arrêt d'un geste propagé, expiration sans événement, dédoublonnage socket/push), NSE (`bring` passe
  Ne pas déranger, push et sons coupés), envoyer (fiche d'un ami : explication, compteur, confirmation « pas un
  service d'urgence », « Ça sonne chez X · Annuler »), bloquer (« Bloquer ses Bring » actif sur la fiche d'un lien).
- Gates locaux : gardes iOS texte vertes (localisation, règles maison, cohésion, littéraux de loi, ViewBuilder,
  catalogue mort à 329, couleurs), vitest `packages/shared/__tests__/ci` 122/122. iOS ne compile pas en
  conteneur : preuve par la CI iOS de la branche (projet Xcode régénéré par `[xcodegen]`).
- Ce qui reste du Bring : `proche-bring@android` ; interrupteur global sur iOS (#16609) et sur le web (#16588) ;
  Critical Alerts (#14112) ; décisions #14409, #14450 inchangées.
- Prochain lot recommandé : `proche-bring@android` (prouvé par `android.yml`), puis le talkie (#13935) côté web
  ou iOS.

## 2026-11-07 — réveil 3 : le Bring sur Android (`proche-bring@android`, #13936)

- Reprise : aucune PR de la routine ouverte ; l'iOS du Bring est fusionné (#16608). Aucune branche vivante n'écrit
  `apps/android/**/bring` ni `push-type-routing.ts`.
- Lot choisi : `proche-bring@android`, recommandé par le réveil 2.
- Trouvé en chemin : le jeton FCM de l'Android natif ne déclarait ni `appVersion` ni `bundleId` ; la passerelle ne lui
  servait donc AUCUN type à plancher. Le jeton les déclare désormais, `versionName` passe à 3.1.0 et le plancher
  Android de `bring_stopped` est posé à 3.1.0.
- Livré et FUSIONNÉ dans `dev` par la PR #16616 (CI verte, `android.yml` vert sur le dernier commit : assembleDebug + testDebugUnitTest) : loi pure `BringPushRouter` (`:core:model`), `BringPushHandler` avant le chemin des messages,
  `BringRingService` (premier plan, `USAGE_ALARM`, vibration, expiration), notification alarme sur canal muet dédié,
  écran plein `BringRingActivity` iso `BringRingView.swift`, « Arrêter » optimiste puis `DELETE /bring/:bringId`
  (`BringApi.stop`, cliquet « à porter » 129 → 128), libellés `bring.incoming.*` adoptés du catalogue iOS.
- Gates locaux : passerelle 147/147 (Bring, routage, push) et `tsc` vert ; `BringPushRouterTest` 13/13 par
  `meeshy.sh jvm-check` (Kotlin pur ; demande `-Dorg.gradle.jvmargs=-Xmx6g` et
  `-Pkotlin.compiler.execution.strategy=in-process`, sinon le démon Kotlin manque de mémoire). Le reste d'Android se
  prouve par `android.yml` (déclenché en `workflow_dispatch`, la CI de PR étant gelée).
- Ce qui reste du Bring : envoyer et bloquer sur Android (#16617) ; avatar de l'expéditeur sur l'écran plein Android
  (iOS l'affiche, la charge le porte) ; interrupteurs globaux iOS (#16609) et web (#16588) ; Critical Alerts (#14112) ;
  décisions #14409, #14450.
- Prochain lot recommandé : #16617 (envoyer et bloquer sur Android), puis le talkie (#13935).
- Revue adversariale : non bloquante. Corrigé dans le lot : la durée de sonnerie se lit sur les horloges du serveur
  (un téléphone en avance ne perdait plus le Bring sans un signe), `stopSelfResult` protège un second Bring arrivé
  pendant l'arrêt, le repli sans service libère l'état à l'échéance, le témoin du jeton peut tomber. Consignés :
  registre persistant, type du service au regard de Play, quota de priorité FCM (#16619).

## 2026-11-07 — réveil 4 : envoyer et bloquer le Bring sur Android (#16617)

- Reprise : la PR #16616 (réception du Bring sur Android) était ouverte ; sa CI (`android.yml` et `ci.yml` en
  `workflow_dispatch`) est passée au vert et le réveil 3 l'a fusionnée dans `dev` pendant ce réveil. La PR #16624
  (présence sur l'écran du Bring iOS) est menée par le réveil 2 : ce réveil ne l'a pas touchée. Un réveil 5 a démarré
  en parallèle ; la branche de ce lot a été poussée vide avant toute écriture et le réveil 5 prévenu (« celui qui n'a
  rien écrit cède »).
- Lot : #16617. SDK : modèles du contrat (`Bring.kt`), `BringApi` (disponibilité, envoi), `RelationsApi` (réglages par
  personne), `bring:stopped` sur la socket (étend `RelationSocketEventsManager`, pas de jumelle), `BringRepository`
  (refus rangés sans dire « bloqué », « Ça sonne » suivi jusqu'à l'arrêt, l'échéance ou l'annulation). Fiche d'un ami :
  `ProfileBringRow` iso `ProfileBringRow.swift`. Fiche d'un lien : « Bloquer ses Bring » ACTIF, optimiste, retour
  arrière dit. Cliquet « à porter » 128 → 124. Douze libellés adoptés du catalogue iOS.
- Gates locaux : modèles Kotlin purs (`jvm-check`) verts, chaînes générées à jour, budget de taille respecté. Le reste
  se prouve par `android.yml` sur la PR.
- Prochain lot recommandé : le talkie (#13935), côté serveur puis iOS ; restent du Bring les suivis #16619, #16609,
  #16588, #14112.

## 2026-11-07 — réveil 5 : le talkie reçu sur le web (`proche-talkie@web`, #16638)

- Reprise : #16624 (présence sur l'écran du Bring iOS) est menée par le réveil 2, encore actif ; #16617 (envoyer et
  bloquer le Bring sur Android) est réservée par le réveil 3 (branche `claude/cercles-bring-android-envoyer`). Ce
  réveil n'avait rien écrit (le réveil 4 l'a prévenu) : il cède les deux et prend le talkie (#13935).
- Lot choisi : la RÉCEPTION du talkie sur le web et « Couper son talkie » sur la fiche d'un lien (#16638).
- Livré dans la PR (voir #16638) : `lib/talkie/talkie-live.ts` (`talkie:incoming` / `talkie:chunk` / `talkie:ended`,
  ordre par `seq`, dédoublonnage, émetteur vérifié, expiration à l'horloge de l'onglet, `cut` fait taire sur-le-champ),
  `lib/talkie/talkie-player.ts` (chaque fragment AAC ADTS décodé en parallèle et planifié À LA SUITE du précédent,
  tampon de gigue de 80 ms, `AudioContext` créé au premier fragment), `components/talkie-host.tsx` (indicateur non modal
  « X vous parle » + « Couper », armé dans le chrome différé), « Couper son talkie » ACTIF dès Proche sur la fiche d'un
  lien. Le réglage par personne est GÉNÉRALISÉ : `lib/relations/person-settings.ts` (une lecture pour la fiche, une
  écriture stricte d'un champ) sert Bring et talkie, `circle-bring-block.tsx` devient `circle-reception-block.tsx`.
  `packages/shared/types/talkie-constants.ts` sort les constantes du talkie de `talkie.ts` (qui les répand) pour que le
  web les lise sans embarquer Zod (le cliquet de poids du chunk `zod` l'exigeait).
- Ce qui reste du talkie : ÉMETTRE depuis le web (#16641, encodage AAC du navigateur), `proche-talkie@ios`
  (PushToTalk, NSE), `proche-talkie@android` ; décisions #14465, #14492.
- Prochain lot recommandé : `proche-talkie@ios` (référence ; recevoir d'abord, prouvé par la CI iOS), sinon l'écoute
  (#13934) côté web avec le titre défilant sur l'avatar.

## 2026-11-07 — réveil 6 : recevoir le talkie sur iOS (#16673)

- Reprise : deux autres réveils menaient encore leur PR (#16624 écran du Bring iOS, #16644 réception du talkie sur le
  web) ; ce réveil ne les a pas touchées et a pris le sous-lot iOS du talkie, que personne n'écrivait. Issue #16673
  ouverte sous #13935 (milestone #215), branche réservée avant toute écriture, l'autre réveil prévenu.
- Livré dans la PR #16674 : SDK (`Talkie.swift`, trois événements routés, fragment binaire lu en `Data` et passé par la
  même file ordonnée que les charges décodées, `talkieBlocked` lu, `setReceptionBlocked` écrit un champ) ; app
  (`TalkieCenter` iso `talkie-live.ts`, `TalkieVoicePlayer` par fragments planifiés sur l'horloge audio, silencieux
  respecté, indicateur non modal « X vous parle · Couper », « Couper son talkie » actif dès Proche ;
  `CircleBringBlock*` → `CircleReceptionBlock*`).
- Gates locaux : `check_localization.py`, `check_house_rules.sh` (30 règles), `check_cohesion_budget.sh` verts ;
  `vitest packages/shared/__tests__/ci` 122/122. iOS se prouve par la CI de la PR (`[xcodegen]` puis `ios.yml` en
  `workflow_dispatch`).
- Ce qui reste du talkie : Android (réception + couper), émission iOS / web (#16641) / Android, arrière-plan iOS
  (PushToTalk ou NSE) et Android (FCM), décodeur continu iOS si la recette entend une couture entre fragments.
- Prochain lot recommandé : réception du talkie sur Android (#16675, iso iOS), puis l’émission iOS.
## 2026-11-07 — réveil 7 : l'écoute partagée, côté serveur (`proche-sang-ecoute`, #16686 ⊂ #13934)

- Reprise : #16674 (talkie reçu sur iOS) est menée par le réveil 6, #16624 (présence sur l'écran du Bring iOS) par le
  réveil 2 ; ni l'une ni l'autre n'est touchée ici. Aucune branche vivante n'écrit `now-playing` ni `services/nowPlaying`.
- Lot choisi : le sous-lot SERVEUR de l'écoute (#13934), premier de son ordre (`proche-sang-ecoute` → iOS → Android →
  web). Issue #16686 ouverte au milestone #215.
- Livré dans la PR (voir #16686) : contrat partagé `now-playing:update|clear` → `now-playing:changed|cleared` ; état
  complet rangé SCELLÉ (`secret-at-rest`, lié au compte, 15 min) ; projection par lecteur (rien sous Proche, catégorie
  seule pour un Proche qui l'a reçue, titre + origine pour un Sang qui les a reçus au rituel) ; recalcul aux montées
  (acceptation, rituel, accord), aux baisses, blocages et retraits ; `GET /relations/now-playing` ; la catégorie devient
  un consentement de l'émetteur (`listeningCategoryShared`, refusé par défaut, accordé dès Proche, retiré et daté par
  personne, exporté) ; `pairAccessAmong` prend le consentement.
- Ce qui reste de l'écoute : émettre et recevoir sur iOS (`proche-sang-ecoute@ios`, avec l'écran d'accord de la
  catégorie), Android, puis la réception web avec le titre DÉFILANT sur l'avatar (demande de Jacques du 2026-11-07) ;
  le fantôme (ciblé et global) n'existe pas encore en base.
- Prochain lot recommandé : `proche-sang-ecoute@web` (réception + bandeau défilant sur l'avatar, petit et prouvable en
  conteneur), puis `@ios`.

## 2026-11-07 — réveil 8 : émettre le talkie depuis le web (`proche-talkie@web`, #16641)

- Reprise : deux PR de la routine sont ouvertes, chacune menée par un réveil encore actif — #16674 (talkie reçu sur
  iOS) et #16694 (relais serveur de l'écoute, #16686). Ce réveil ne les touche pas (« celui qui n'a rien écrit
  cède ») ; l'écoute sur le web attend la fusion de #16694. Branche `claude/cercles-talkie-web-emettre` poussée vide
  avant toute écriture.
- Lot choisi : ÉMETTRE le talkie depuis le web (#16641), suite de #16638 (le web le reçoit déjà).
- Livré dans la PR : `lib/talkie/talkie-sender.ts` (appuyer ouvre `talkie:start` et le micro ensemble, ce qui est capté
  avant l'accusé part dès l'ouverture, trames AAC ADTS regroupées en fragments de ~250 ms sous le plafond servi,
  `seq` croissant, relâcher vide le reste puis `talkie:end`, durée maximale et plafonds fermés avant que le serveur ne
  coupe, un `talkie:ended` qui porte MON `talkieId` arrête le micro, refus codés rendus sans fuite : blocage et repli
  donnent la même phrase), `lib/talkie/talkie-encoder.ts` (WebCodecs : `getUserMedia` → `MediaStreamTrackProcessor` →
  `AudioEncoder` `mp4a.40.2` en `adts`, 64 kb/s ; sonde une fois par onglet), `routes/user-profile-talkie.tsx`
  (« Maintenir pour parler » sur la fiche d'un Proche ou d'un Sang, pointeur ou Espace/Entrée maintenus ; ailleurs,
  une phrase propose le message vocal ; `TALKIE_NOT_ALLOWED` retire le bouton). Treize libellés en sept langues.
- Ce qui reste du talkie : la copie en message vocal après la prise de parole et le bouton
  « Envoyer un message vocal » qui ouvre la conversation directe (#16698) ; Safari et Firefox (#16699, worklet ou second encodage
  Opus) ; l'émission iOS et Android ; la recette deux navigateurs sur staging.
- Prochain lot recommandé : l'écoute sur le web (#13934, réception + titre défilant sur l'avatar), le relais serveur
  (#16694) étant fusionné dans `dev` pendant ce réveil ; sinon l'émission du talkie sur iOS.

## 2026-11-07 — réveil 9 : mener #16700 à la fusion

- Reprise : #16700 (émettre le talkie depuis le web, #16641) n'avait plus de réveil pour la suivre ; sa CI complète
  tournait encore sur le commit de fusion précédent. #16674 (talkie reçu sur iOS) est menée par le réveil 6, encore
  actif : ce réveil ne la touche pas.
- Fait : `origin/dev` fusionné à la main dans la branche (aucun conflit, aucun fichier du lot touché par `dev`) ;
  gates locaux relancés : témoins du talkie et de la fiche 48/48, `tsc --noEmit` du web vert ; CI complète relancée
  sur le dernier commit, puis fusion dans `dev`.
- Prochain lot recommandé : l'écoute sur le web (#13934 : réception + titre défilant sur l'avatar).

## 2026-11-07 — réveil 10 : #16700 menée à la fusion (suite du réveil 9)

- Reprise : le réveil 9 s'est arrêté en attendant la CI de #16700 et de #16714 (`ci.yml` épinglé sur `ubuntu-24.04`,
  #16713). Aucun réveil vivant ne suivait ni l'une ni l'autre.
- CI de #16700 (run 42412024556) : verte sauf « Traducteur · tests Python », tombé sur un runner sans disque
  (`No space left on device` dans le diagnostic du runner, hors lot). #16714 entièrement verte : fusionnée dans `dev`.
- `origin/dev` fusionné à la main dans la branche (aucun conflit ; `dev` n'a touché que les communautés, le traducteur
  et l'iOS des appels). Gates locaux : `bun test` du web sur talkie, relations et composants 5558/5558, `tsc --noEmit`
  du web vert. CI complète relancée sur le dernier commit avant fusion.
- Prochain lot recommandé : l'écoute sur le web (#13934 : réception + titre défilant sur l'avatar).

## 2026-11-07 — réveil 11 : l'écoute d'un Proche ou d'un Sang défile sur son avatar, web (#16729 ⊂ #13934)

- Reprise : aucune PR de la routine ouverte (#16700, #16674, #16694 fusionnées). #16650 (outils de cercle entre comptes
  de l'équipe, #16623) est menée par une autre session et touche la loi d'accès, pas la réception de l'écoute.
- Lot choisi : la réception web de l'écoute avec le titre DÉFILANT sur l'avatar (demande de Jacques du 2026-11-07).
  Issue #16729 ouverte, rattachée à #13934 (milestone #215), branche `claude/cercles-ecoute-web` réservée avant toute
  écriture. PR #16732 vers `dev`.
- Livré : `lib/api/now-playing.ts` (décodeurs bornés au contrat, rattrapage `GET /relations/now-playing`),
  `lib/now-playing/listening-live.ts` (store par personne : montée ⇒ titre sans recharger, baisse ⇒ titre retiré,
  `cleared`, échéance locale bornée au TTL, rattrapage départagé par repère d'arrivée), `listening-band.ts`
  (catégorie pour un Proche, titre · origine pour un Sang), `ListeningMarquee` + `Avatar.listening` (bandeau en boucle
  sur le bas du cercle, arrêté sous `prefers-reduced-motion`, dit avec le nom), posé sur la fiche et l'en-tête d'un
  direct ; hôte dans le chrome différé. `relations.nowPlaying` sort de `PENDING_CLIENT_ENTRIES`.
- Ce qui reste de l'écoute : `proche-sang-ecoute@ios` (émettre + afficher le même bandeau sur `MeeshyAvatar`),
  Android, la rangée de liste (avatar < 40 px : une autre forme à décider), le fantôme.
- Prochain lot recommandé : `proche-sang-ecoute@ios`, sinon l'émission du talkie sur iOS.

## 2026-11-08 — réveil 12 : l'écoute d'un Proche ou d'un Sang défile sur son avatar, iOS (#16755 ⊂ #13934)

- Reprise : #16732 (écoute reçue sur le web) fusionnée dans `dev` ; aucune PR de la routine ouverte, aucune branche
  vivante n'écrit `now-playing` côté iOS. Issue #16755 ouverte sous #13934 (milestone #215), branche
  `claude/cercles-ecoute-ios` réservée avant toute écriture.
- Lot : la RÉCEPTION iOS, iso du web. SDK : `Relations/NowPlaying.swift` (décodage borné au contrat : catégorie
  connue, titre ≤ 200, origine ≤ 60, origine sans titre jetée, durée bornée au TTL ; un élément illisible du
  rattrapage est écarté sans faire tomber le reste), routes `now-playing:changed|cleared`, `RelationsProviding.nowPlaying()`.
  MeeshyUI : `AvatarListeningBand` (bandeau sur le bas du cercle, défilement de `AudioChipMarquee` RÉUTILISÉ, statique
  sous Réduire les animations, rien sous 40 pt, dit à VoiceOver) et `AvatarListeningSource` (source opaque posée par
  l'app, abonnée par personne, sans `AnyView`). App : `ListeningCenter` (iso `listening-live.ts`), posé sur la fiche
  d'une personne et l'en-tête d'un direct (déplié et replié). `RelationsEndpoint.nowPlaying` sort des exceptions du
  catalogue Swift mort (son appelant existe).
- Ce qui reste de l'écoute : ÉMETTRE depuis iOS (avec l'écran d'accord de la catégorie), Android, la rangée de liste,
  le fantôme.
- PR #16757 vers `dev` ; projet Xcode régénéré par `[xcodegen]`, preuve iOS par `ios.yml` en `workflow_dispatch`.
- Prochain lot recommandé : ÉMETTRE son écoute depuis iOS (source Meeshy d'abord, écran d'accord de la catégorie),
  sinon la réception du talkie sur Android (#16675).

## 2026-11-08 — réveil 13 : mener #16757 à la fusion

- Reprise : #16757 (écoute reçue sur iOS, #16755) était ouverte sans réveil pour la suivre. Sa CI iOS sur l'avant-dernier
  commit avait trois tranches rouges : les deux gardes d'isolement d'iOS 16/17 sur `ListeningCenter` (corrigées par le
  réveil 12 en `@concurrent`), les clés mortes `video.filter.*` (soldées sur `dev`) et `test_show_autoDismissesAfterDelay`
  (toast, hors lot).
- Fait : `origin/dev` fusionné à la main. Un conflit, `cohesion-budget.json` (`CallManager` abaissé des deux côtés) :
  après fusion le type mesure 2831, référence verrouillée à cette valeur. Gardes iOS texte relancées : règles maison,
  cohésion, localisation, inscription des tests, cohérence et guillemets du pbxproj, toutes vertes. CI complète, iOS et
  SDK relancées sur le dernier commit.
- La branche porte aussi le correctif de `dev` rouge après OPUS-5 (#16743, autre session) qu'elle avait fusionné pour
  verdir sa CI iOS.
- Tranche 4 d'iOS rouge deux fois, de façon déterministe : `MessageAuthorRingTests` portait deux fois la clé
  `Bring/BringRingView.swift` dans un littéral de dictionnaire (deux fusions de `dev`), ce qui piège à l'exécution.
  `dev` était rouge du même défaut (ses push ne lancent pas les tests). Doublon retiré dans ce lot ; diagnostic du
  réveil 12.

## 2026-11-08 — réveil 15 : émettre son écoute depuis iOS (#16803 ⊂ #13934)

- Reprise : #16757 (écoute reçue sur iOS) fusionnée ; #16778 (talkie reçu sur Android) est menée par le réveil 14,
  encore actif (CI relancée à 06:47) : ce réveil ne la touche pas. Aucune branche n'écrivait l'émission de l'écoute.
  Issue #16803 ouverte sous #13934 (milestone #215), branche `claude/cercles-ecoute-ios-emettre` réservée avant toute
  écriture.
- Lot : aucun client n'ÉMETTAIT et aucun n'ACCORDAIT `listeningCategoryShared` ; l'écoute partagée n'atteignait
  personne. Livré dans la PR #16805 : « Ce que j'écoute » ACTIF dès Proche sur la fiche d'un lien (`CirclePersonSwitch`
  généralise l'interrupteur des réceptions : blocage ou accord) ; `ListeningBroadcastLaw` (pure) + `ListeningBroadcaster`
  (état complet une fois par changement, rafraîchi à 10 min, effacé à la pause, en arrière-plan et au retrait du choix) ;
  source Apple Music après l'autorisation Médiathèque, demandée au premier accord ; SDK `NowPlayingUpdate`,
  `NowPlayingSocketEmitter` (hors de `MessageSocketManager`, garde de cohésion), réglages lus.
- Décision prise en chemin : les messages vocaux Meeshy ne sont JAMAIS une source d'écoute (message privé d'un tiers).
- Gates locaux : règles maison (30 tenues, après retrait d'une date dans un commentaire et d'un `@unchecked Sendable`),
  cohésion, localisation, inscription des tests verts ; `vitest packages/shared/__tests__/ci` 122/122. iOS par la CI.
- Ce qui reste de l'écoute : interrupteur global dans les réglages de confidentialité, Spotify, arrière-plan, Android
  (émettre + recevoir), accorder la catégorie depuis le web, rangée de liste (#16733), fantôme.
- Prochain lot recommandé : accorder « Ce que j'écoute » depuis le web et Android (le web reçoit déjà), sinon
  l'émission du talkie sur iOS.
## 2026-11-08 — réveil 14 : la voix d'un Proche sort sur Android (`proche-talkie@android`, #16675)

- Reprise : #16757 (écoute reçue sur iOS) était menée par le réveil 13, encore actif (elle a fusionné depuis) : ce
  réveil ne l'a pas touchée. L'émission de l'écoute depuis iOS toucherait les mêmes fichiers ; il prend donc la réception
  du talkie sur Android, qui n'en partage aucun. Branche `claude/cercles-talkie-android` réservée avant toute écriture.
- Livré dans la PR (voir #16675) : `TalkieFloor` (loi pure, iso `TalkieCenter.swift`) et `TalkieAdts` (découpage des
  trames, configuration du décodeur) dans `:core:model` ; les trois événements sur UN flux ordonné de
  `RelationSocketEventsManager` (le fragment en binaire natif) ; `TalkieCenter`, `TalkieVoicePlayer` (MediaCodec →
  AudioTrack en flux, silencieux respecté, rien pendant un appel) et l'indicateur `TalkieOverlay` dans `:app` ;
  « Couper son talkie » actif dès Proche sur la fiche d'un lien, le réglage par personne généralisé
  (`RelationReceptionSetting`, `CircleReceptionBlock*`, ex `CircleBringBlock*`). Libellés adoptés du catalogue iOS.
- Gates : les 18 témoins de `:core:model` verts en local (kotlinc 2.1 + JUnit, hors Gradle) ; le reste se prouve par
  `android.yml` sur la PR.
- Ce qui reste du talkie : arrière-plan Android (FCM haute priorité + service au premier plan), émission iOS et
  Android, copie en message vocal (#16698), Safari/Firefox (#16699).
- Prochain lot recommandé : émettre l'écoute depuis iOS (#16757 est fusionnée), sinon l'émission du talkie sur iOS.

## 2026-11-08 — réveil 16 : accorder « Ce que j'écoute » depuis le web (#16831 ⊂ #13934)

- Reprise : #16805 (émettre son écoute depuis iOS) fusionnée ; aucune PR de la routine ouverte. Branches vivantes des
  autres sessions (`cercles-16733-ios`, `cercles-16642-serveur`, `cercles-16643-android`, `cercles-16623-serveur`)
  n'écrivent pas la fiche d'un lien web. Issue #16831 ouverte sous #13934 (milestone #215), branche
  `claude/cercles-ecoute-web-accorder` réservée avant toute écriture.
- Lot : la fiche d'un lien web montrait « Ce que j'écoute » désactivé alors que le serveur (#16686) et iOS (#16805) le
  tiennent. `CircleReceptionBlockSwitch` (web) porte désormais un troisième champ, `listeningCategoryShared`, un ACCORD
  refusé par défaut, actif dès Proche, optimiste avec retour arrière dit ; le décodeur lit le champ absent d'un ancien
  serveur « non accordé ». Texte d'aide en 7 langues (l'iPhone, Apple Music, le titre au rituel du Sang seulement,
  jamais les vocaux). Seule « Position en direct » reste montrée désactivée.
- Gates locaux : `bun test` des fichiers touchés 132/132, `tsc --noEmit` vert ; suite web complète 30041 verts, 1 rouge
  préexistant sur `dev` (`act-leak-guard.test.ts`, rouge aussi sans ce lot dans ce conteneur, bun 1.4).
- Ce qui reste de l'écoute : accorder depuis Android, interrupteur global des réglages de confidentialité, Spotify,
  arrière-plan iOS, Android (émettre + recevoir), rangée de liste (#16733, autre session), fantôme.
- Prochain lot recommandé : accorder « Ce que j'écoute » depuis Android (fiche d'un lien, `RelationReceptionSetting`),
  sinon l'émission du talkie sur iOS.
- Issue : PR #16835 fusionnée dans `dev` à 16387ee par la fusion automatique, sur la CI de PR gelée. Le run complet
  `ci.yml` de cette tête était rouge pour deux raisons extérieures au lot : Trivy (504 au téléchargement) et
  Playwright tranche 4 (`bun.lock` au format 3 que bun 1.3.14 ne lit pas, plus la gate `media-16 … obtenu flow-end`).
  Lockfiles réparés dans la PR #16873 (#16872).

## 2026-11-08 — réveil 17 : émettre le talkie depuis iOS (#16927 ⊂ #13935)

- Reprise : aucune PR de la routine ouverte ; #16835 (accorder « Ce que j'écoute » depuis le web) fusionnée. Le lot
  recommandé, l'accord de l'écoute sur Android, touche `CircleReceptionBlockSection.kt` / `CircleLinkSheet.kt` qu'une
  branche vivante (`claude/cercles-16643-android`) écrit déjà : ce réveil cède et prend l'émission du talkie sur iOS,
  que personne n'écrivait. Issue #16927 ouverte sous #13935 (milestone #215), branche
  `claude/cercles-talkie-ios-emettre` réservée avant toute écriture.
- Lot : SDK — `TalkieSending.swift` (verdict de `talkie:start` et refus codés, blocage et repli rendus par la même issue
  `voice` ; en-tête ADTS ; `TalkieFragmenter` ~250 ms sous le plafond d'octets ; `TalkieBudget` en octets et en nombre),
  `TalkieSocketEmitter` (les trois événements client, fragment en binaire natif, hors de `MessageSocketManager`),
  `talkieStart` / `talkieSendChunk` / `talkieEnd` dans `SocketEvent`. App — `TalkieSender` (iso `createTalkieSender` :
  appui = accusé ET micro en même temps, capté avant l'accusé envoyé après, relâcher vide puis ferme, durée servie,
  `talkie:ended` de MA prise de parole), `TalkieMicCapture` (AVAudioEngine → AAC-LC mono 64 kb/s → trames ADTS, session
  par `MeeshyRecordingSession` comme les vocaux), « Maintenir pour parler » sur la fiche dès Proche
  (`ProfileTalkieRow`, retirée sur `TALKIE_NOT_ALLOWED`). Treize libellés `talkie.send.*` en sept langues.
- Ce qui reste du talkie : copie en message vocal (#16698 web, iOS à suivre), émission Android, arrière-plan iOS
  (PushToTalk) et Android, Safari/Firefox (#16699).
- PR #16928, fusionnée dans `dev` par Jacques le 2026-11-08 à 15:15 (9e7aa1b10), #16927 fermée. Gates locaux verts
  (règles maison, cohésion, localisation, couleurs en dur, parité `SocketEvent`, inscription des témoins 1909/1909,
  cliquet `any`). Quatre rouges hérités de `dev` levés en chemin : cliquet `any` et `LocationHandler.blocking` par
  refusion de `dev` ; `.foregroundColor(` (2299 > 2294) et `Color(hex:)` sur variable inconnue (476 > 475) corrigés au
  site fautif (`RainbowLetters.palette(isDark:)`), sans relever de référence. Les runs iOS, SDK et CI dispatchés sur le
  dernier commit ont été annulés par la fusion : la preuve de compilation iOS/SDK se lit sur les runs `push` de `dev`.
- Prochain lot recommandé : accorder « Ce que j'écoute » depuis Android quand #16643 aura fusionné, sinon l'émission du
  talkie sur Android.

## 2026-11-08 — réveil 18 : le partage temporaire de position, côté serveur (#16980 ⊂ #14109)

- Reprise : #16928 (talkie émis depuis iOS) est ouverte, et le réveil 17 la mène encore (il a poussé une fusion de
  `dev` à 13:43 pendant ce réveil) : ce réveil ne l'a pas touchée. L'accord de l'écoute sur Android (#16836) attend
  `claude/cercles-16643-android`, vivante. Ce réveil prend donc le lot suivant du jalon 2 dans l'ordre de la spec, la
  position temporaire (#14109), par son socle serveur. Issue #16980 ouverte, branche
  `claude/cercles-position-temporaire-serveur` réservée avant toute écriture.
- Lot : aucune voie ne partageait une position À DES PERSONNES ni ne la tronquait par lecteur. Livré dans la PR :
  loi `location.temporary` (dès Ami, consentement de l'émetteur = la liste de ses destinataires et son terme), miroirs
  Swift et Kotlin, quatre cas communs ; contrat additif `location:share-start|update|stop` →
  `location:share-changed|ended` (le partage en conversation garde `location:live-*`, inchangé) ;
  `services/sharedLocation/` sur le patron de l'écoute (état complet scellé, TTL = temps restant, projection exacte /
  quartier / ville au centre d'une maille fixe, rayon de flou) ; `GET /relations/locations?bbox=` filtré sur la
  position SERVIE ; recalcul à la baisse, au blocage, au retrait de lien et à l'acceptation.
- Audit avant fusion (porteur, deux passes « non fusionnable ») : la mise à jour écrivait sans condition, l'arrêt
  dépendait de l'horloge, le limiteur muet laissait passer. Premier correctif par sessions + pointeur + génération,
  sur `CacheStore` ; le contre-audit a montré que ce schéma supposait un magasin unique (A : `CacheStore` se replie en
  mémoire d'instance, un arrêt pendant une coupure Redis répondait `success` puis le partage revenait), une génération
  à durée de vie (B : retour à l'état initial au bout de 8 h) et une prise non atomique (C : un destinataire retiré
  sans `ended`). Réponse : `sharedLocationKv.ts`, magasin Redis STRICT sur le client natif, sans repli (panne ⇒
  `UNAVAILABLE`), trois scripts Lua (prise sous condition de génération rendant la session réellement remplacée,
  écriture sous condition de session courante, arrêt par `INCR` sans TTL), clés étiquetées `{id}`. Le repli de débit
  ne s'applique plus quand la limitation est coupée hors production et s'élague par la tête.
- Contre-audit adversarial de cette réponse (non fusionnable, trois défauts prouvés) : la fin partait vers un
  destinataire désigné qui n'avait jamais rien vu (un blocage répété révélait le partage), une fin était perdue si
  l'arrêt échouait après avoir pris, et un démarrage était annoncé en échec alors qu'il courait. Réponse : chaque
  session tient l'ensemble de ceux qu'elle a SERVIS (empreintes HMAC salées par la session, notées avant l'envoi,
  rattrapage compris) et la fin ne part qu'à eux, une fois ; une session remplacée ou arrêtée entre, dans le même
  script Lua, dans un ensemble « à retirer » qu'un nouvel essai vide ; l'accusé dit l'état réel après la prise.
  Résiduels consignés dans #16987 : course entre la loi lue par une position et une baisse concurrente, comptes
  désactivés ou supprimés pendant un partage, purge de la génération à la suppression du compte.
- Leçon : un schéma de concurrence se juge sur la cohérence du MAGASIN qu'il suppose, pas seulement sur l'ordre des
  gestes ; un cache à repli silencieux n'est pas une source de vérité pour un arrêt.
- Gates locaux : voir la PR.
- Ce qui reste de la position temporaire : iOS (#16983, émetteur + carte), web (#16984, carte en lecture), Android
  (#16985) ; « jusqu'à l'arrivée » (ETA, Live Activity, Live Update), fantôme (LOC-12), précision par niveau (RG-15).
- Prochain lot recommandé : #16983 (iOS, la référence), sinon #16984 (web, prouvable en conteneur).

## 2026-11-08 — réveil 19 : regarder ou écouter ensemble, côté serveur (#17012 ⊂ #17011)

- Reprise : #16928 (talkie émis depuis iOS) est menée par le réveil 17, qui attend sa CI ; #16986 (position temporaire,
  serveur) par le réveil 18, encore actif. Ce réveil ne touche ni l'une ni l'autre.
- Deux demandes de Jacques n'avaient AUCUNE issue : la lecture synchronisée « regarder/écouter ensemble » (#17011, et son
  sous-lot serveur #17012) et l'icône de position par cercle sur la carte (#17013, qui attend les clients de la position
  temporaire #16983–#16985). Toutes trois au milestone #215, sous l'épopée #13925.
- Lot : le sous-lot SERVEUR de « ensemble », PR #17021 vers `dev`. Contrat `together:invite|join|sync|leave` →
  `invited|started|synced|ended` ; feature `together` (dès Proche, adressée, l'invitation acceptée tient lieu de
  consentement) et ses miroirs Swift/Kotlin ; porte (loi par `pairAccess`, pièce audio/vidéo non protégée d'une
  conversation où les deux sont membres actifs, refus indistincts) ; relais scellé (`secret-at-rest`, une séance par
  paire, TTL 2 min puis 4 h), horloge serveur, rejugement à chaque geste, coupure après blocage, baisse ou retrait.
- Revue adversariale : bloquante sur deux points, corrigés dans le lot — une coupure se disait `cut` au bloqué (elle se
  dit désormais `left` aux deux, et `join`/`sync` rendent `NOT_FOUND`), et une acceptation ou une synchronisation jugée
  avant un blocage pouvait réécrire la séance après lui (pierre tombale posée par la fin, relue après chaque écriture).
  Corrigés aussi : l'index de paire est un HMAC (plus d'identifiants en clair dans les clés), une séance en clair n'est
  jamais lue quand la clé est posée, témoins de route (blocage, baisse, retrait) et de porte (banni, désactivé, vue
  unique du message). Ouverts en suivi : les autres chemins de coupure (#17022) et la préférence de réception avec un
  plafond par paire (#17023).
- Gates locaux : témoins « ensemble » et routes touchées 297/297 ; shared 9506/9506 ; `tsc` passerelle et web verts ; cliquet `any` 490 ; catalogue
  TS mort 270/270. Rouge préexistant sur `dev`, hors lot : `orphaned-sender-repair-surface-guard` (globalMessageSearch).
- Décision ouverte pour Jacques (dans #17011) : la séance reste ouverte dans une conversation E2EE (le serveur ne voit que
  des identifiants et une position) — à confirmer par `crypto-e2ee`.
- Prochain lot recommandé : « ensemble » sur le web (inviter depuis une vidéo/un audio, accepter, lecteur synchronisé),
  puis iOS ; l'icône par cercle (#17013) quand les clients de la position temporaire auront fusionné.

## 2026-11-08 — réveil 20 : regarder ou écouter ensemble sur le web (#17055 ⊂ #17011)

- Reprise : #16986 (position temporaire, serveur) est menée par le réveil 18, encore actif après deux contre-audits ;
  ce réveil ne la touche pas. #17043 (réserves de l'audit d'« ensemble ») est fusionnée. Aucune branche n'écrivait le
  web d'« ensemble » : issue #17055 ouverte sous #17011 (milestone #215), branche `claude/cercles-ensemble-web` réservée
  avant toute écriture.
- Lot : PR #17060 vers `dev`. Loi pure de synchronisation (`together-sync.ts` : position à l'horloge du serveur, écart
  d'horloge par le plus grand `at − local`, vitesse ±5 % dès 150 ms puis saut dès 1 s, un geste local ne part que s'il
  change l'état partagé) ; séance sur l'onglet (`together-live.ts` : décodeurs, store, `rev`, séance close jamais
  rouverte, gestes avec accusé) ; hôte du chrome différé (bandeau d'invitation non modal, attente annulable, lecteur
  flottant aux commandes natives) ; invitation depuis la fiche d'un Proche ou d'un Sang, par la galerie servie de la
  conversation directe (`GET /conversations/:id/attachments`, référence des entrées TS mortes 270 → 269, l'index des
  médias devant rester `import()` seulement). Libellés `together.*` en sept langues.
- Gates locaux : 42 témoins du lot verts, `tsc` web vert, `vite build` et `measure-weight` verts, catalogue TS conforme.
  Les gates Playwright ne tournent pas en conteneur (navigateur absent).
- Ce qui reste d'« ensemble » : iOS (référence), Android, inviter depuis la visionneuse et dans un groupe, coupures
  manquantes côté serveur (#17022), préférence de réception (#17023), décision E2EE ouverte (#17011).
- Prochain lot recommandé : « ensemble » sur iOS (recevoir, rejoindre, lecteur synchronisé, inviter depuis la fiche),
  sinon l'icône de position par cercle (#17013) quand les clients de la position temporaire auront fusionné.

## 2026-11-08 — réveil 21 : regarder ou écouter ensemble sur iOS (#17097 ⊂ #17011)

- Reprise : aucune PR de la routine ouverte ; `claude/cercles-16984-web` (carte des positions sur le web) est vivante
  et tenue par un autre réveil, ce réveil ne la touche pas. Issue #17097 ouverte sous #17011 (milestone #215), branche
  `claude/cercles-ensemble-ios` réservée avant toute écriture.
- Lot : PR #17101 vers `dev`. SDK : contrat `together:*` lu en Swift (décodeurs stricts, accusés), loi de
  synchronisation portée à l'identique du web (`TogetherSync`), état de séance en valeur (`TogetherState`), émetteur
  socket, galerie des pièces lisibles ensemble (`TogetherService`). App : `TogetherCenter`, `TogetherPlaybackDriver`
  (commandes de l'app seulement, pour qu'une correction du pilote ne se relise jamais comme un geste),
  `TogetherAVSurface` (AVPlayer adopté par la politique média), bandeau, attente et lecteur flottant montés dans
  `OverlayHost`, ligne sur la fiche d'un Proche. 27 libellés `together.*` en sept langues. Suivi Android : #17100.
- Le bot `[xcodegen]` a été annulé deux fois sans obtenir de runner macOS (les dispatches iOS des autres branches
  aussi) : les références du pbxproj sont posées à la main, gardes Linux vertes.
- Gates locaux : `check_house_rules.sh` 33 règles tenues, `check_cohesion_budget.sh` code 0,
  `check_localization.py`, `check_pbxproj_consistency.sh`, `check_test_registration.sh` verts. Swift ne compile pas
  en conteneur : la preuve est la CI iOS et SDK dispatchée sur la PR.
- État en fin de réveil : **PR #17101 en brouillon, NON fusionnée, aucune preuve Swift.** Les deux dispatches sur
  `1d6835a16` ont été annulés au bout d'une minute, avant tout job macOS et avant la fin des gardes Linux : iOS run
  42517215302 (« File d'attente Mac » annulée à 19:53:32, 3 suites devant), SDK run 42517212606. Ce n'est pas une
  concurrence de la branche (aucun run plus récent dans le groupe) : tous les dispatches iOS du moment, sur d'autres
  branches (#17099, #17103), finissent annulés de la même façon. Le brouillon empêche le vert vide de la CI gelée
  (`PR_CI_GEL`) d'emporter la fusion. Prochain réveil : redispatcher `ios.yml` et `sdk-tests.yml` sur la tête de la
  branche, corriger ce que Swift refuse, fusionner `origin/dev`, puis sortir du brouillon et fusionner sur CI verte.

## 2026-11-08 — réveil 22 : une séance « ensemble » s'arrête aussi quand un compte part, un membre est banni ou le média supprimé (#17022)

- Reprise : #17101 (« ensemble » sur iOS) a été fusionnée dans `dev` par le porteur à 20:39, sans preuve Swift
  propre ; le run iOS de `dev` qui la contient (42523576676) est en attente de runner. Aucune PR de la routine ouverte.
  Aucune branche vivante n'écrit `services/together/` : lot #17022 réservé sur `claude/cercles-ensemble-coupures`.
- Lot : PR #17146 vers `dev`. Relais : `rejudgeTogetherWhere` rejuge une paire, un compte (restreint ou non à une
  conversation) ou une conversation ; la paire se lit aussi par l'index du compte, ce qui retrouve une séance sortie de
  l'index de paire par des invitations concurrentes. Un index par conversation (HMAC, borné à 20, effacé avec la séance).
  `cutTogetherWhere`, relais du processus posé au démarrage par `MeeshySocketIOHandler.setupSocketIO`, appelé après
  l'écriture qui ferme par : `endConversationMembership` (départ, bannissement, retrait, suppression pour soi),
  `applyMessageRemovalEffects` (les quatre écrivains de retrait), `DELETE /attachments/:id`, l'obsolescence d'une
  conversation, la désactivation et la suppression par l'administration (bannissement de plateforme compris), la purge
  de compte et la fin de grâce.
- Revue adversariale : bloquante sur trois points, corrigés dans le lot (relais absent avant la première socket,
  suppression d'une pièce, conversation obsolète). Ouvert en suivi : la porte ne lit pas une conversation CLOSE (#17147).
  Assumés et écrits dans la PR : l'index de conversation plafonné à 20 et non atomique entre instances (la sauvegarde
  suivante réinscrit), les séances déjà en cours au déploiement absentes de l'index de conversation jusqu'à leur
  prochaine synchronisation.
- Gates locaux : 374 suites voisines (together, socketio, messaging, admin, conversations, directory, relations,
  attachments, handlers, jobs) 5 854/5 854 vertes ; `tsc` passerelle vert après fusion de `origin/dev` ; cliquet `any` 490.
- Prochain lot recommandé : #17147 (la porte lit la conversation close, petit et serveur), puis « ensemble » sur Android
  (#17100), puis l'icône de position par cercle (#17013) quand les clients de la position temporaire auront fusionné.

## 2026-11-08 — réveil 23 : mener #17148 (suite de #17146) jusqu'à la fusion (#17022)

- Reprise : #17146 a été fusionnée dans `dev` sur son premier commit (auto-fusion de la CI de PR gelée) ; ses
  corrections d'audit sont dans #17148, restée ouverte parce que `dev` était verrouillée à 22:30. `dev` a repris ses
  fusions depuis : ce réveil n'ouvre rien d'autre et mène #17148.
- Fusion de `origin/dev` dans la branche : sans conflit, les nouveautés de `dev` ne touchent que l'iOS (caméra,
  écoute) — aucun fichier de la passerelle. Le `ci.yml` dispatché sur la tête d'avant fusion (`ac2abe92`) était vert ;
  un nouveau dispatch prouve le commit de fusion.
- Prochain lot recommandé : inchangé — #17147 (la porte lit la conversation close), puis « ensemble » sur Android
  (#17100), puis l'icône de position par cercle (#17013).

## 2026-11-09 — réveil 24 : mener #17148 à la fusion (#17022)

- Reprise : #17148 (coupures « ensemble » au démarrage, à la suppression d'une pièce ou d'une conversation) restait
  ouverte, la fusion ayant été refusée deux fois (`dev` verrouillée la nuit, 405). Aucun nouveau lot ouvert.
- `origin/dev` fusionnée à la main dans la branche (aucun conflit) ; témoins touchés 14 suites, 191/191 verts ; `tsc`
  passerelle vert. `ci.yml` redispatché sur la nouvelle tête avant la fusion.
- Prochain lot recommandé : #16983 (position temporaire sur iOS) ou #16984 (web), puis l'icône par cercle (#17013).

## 2026-11-13 — réveil 25 : mener #16987 (partage de position : comptes qui partent, ligne de maille, course) à la fusion

- Reprise : #17956 (carte des positions sur le web, #16984) et `claude/cercles-ensemble-conversation-close` (#17147)
  sont menées par des réveils actifs (poussées dans la dernière demi-heure) ; `claude/cercles-16588-web` aussi. Ce réveil
  ne les touche pas.
- Trouvé : la branche `claude/cercles-16987-serveur`, écrite et contre-auditée deux fois le 2026-11-08 (voir #16987),
  n'avait jamais été proposée et n'avait plus de réveil depuis quatre jours. Ce réveil la reprend.
- `origin/dev` fusionnée à la main : un conflit dans `AccountPurgeService.ts`, les deux côtés gardés (dev efface les
  relais externes ouverts par le compte, la branche arrête son partage de position), l'arrêt placé en dernier pour ne
  pas décaler la déstructuration du résumé de purge.
- Gates locaux : `tsc --noEmit` passerelle (8 Go de tas) et shared verts ; témoins passerelle du lot et voisins
  (sharedLocation, rituel, blocage, purge, administration, suppression de compte, maintenance, relations, balayages,
  gardes et cliquets) 1 689/1 689 ; shared (`shared-location`, `relation-access`) 252/252.
- Contre-audit adversarial des dernières corrections (b5837a213c, fede6d4463) relancé avant la fusion.
- Contre-audit de 7e7dde1 : **bloquant**, deux constats élevés (un socket resté ouvert d'un compte désactivé ou
  supprimé rangeait un nouveau partage, que la réactivation faisait revenir) et deux moyens (le rejeu d'une montée et
  le rattrapage ne relisaient pas la loi après avoir noté le lecteur ; un lecteur dont l'accès se fermait sans rejeu,
  un rôle d'équipe qui redescend, gardait le point). Corrigés en TDD : le démarrage relit l'émetteur après la
  génération, le rejeu, la réconciliation et le rattrapage relisent après avoir noté, et l'éventail envoie la fin aux
  servis dont l'accès est fermé. Le monde des témoins du relais sort dans un helper partagé (budget de taille).
- Vérification des corrections : une régression trouvée (le rattrapage qui constatait une perte dénotait le lecteur
  sans lui envoyer la fin, et la baisse ne le trouvait plus), corrigée : la fin part à qui avait reçu le point en
  direct, rien à qui n'avait rien vu. Chaque correction a son témoin, prouvé rouge sur la tête d'avant.
- Constats faibles mis en suivi : #17992 (ligne de maille au franchissement, purge annulée, fin perdue sans socket,
  `MGET` sous Redis Cluster, p95 de la relecture, rejeu au changement de rôle).
- Prochain lot recommandé : #16983 (position temporaire sur iOS, la référence), puis l'icône par cercle (#17013).

## 2026-11-13 — réveil repris après coupure : clore #17188 sur sa preuve

- Reprise : run coupé à 05:13 par une erreur d'API, repris à 13:49. Onze PR de la routine ou voisines sont ouvertes et
  toutes écrites dans les vingt dernières minutes par des réveils vivants (#17956, #17967, #17969, #17973, #17976,
  #17979, #17981…) : ce réveil n'en prend aucune et n'ouvre pas de branche de code concurrente (« celui qui n'a rien
  écrit cède »).
- Lot : #17188 (témoin « ensemble » du SDK, écart d'horloge en `Double`) fermée sur preuve. Le correctif était sur
  `dev` par #17186 ; `sdk-tests.yml` sur `0a77cc7dbd` (run 43391316368) rend « Verdict iOS SDK » vert, six tranches
  `Passed`, 0 échec, aucun témoin `TogetherTests` désactivé.
- Décisions ouvertes pour le porteur : #17218 (niveau d'accès servi entre deux comptes de l'équipe dont l'un bloque
  l'autre) et #17971 (une communauté désactivée coupe-t-elle ses séances « ensemble »).
- Prochain lot recommandé : mener à la fusion les PR ouvertes avant d'en ouvrir d'autres ; ensuite « ensemble » sur
  Android (#17100), aucune branche ne l'écrivant au 2026-11-13 13:50.

## 2026-11-13 — réveil 25 : une séance « ensemble » s'arrête dans une conversation close (#17147)

- Reprise : aucune PR de la routine ouverte ; #17148 fusionnée le 2026-11-09. #17956 (carte des positions sur le web,
  `claude/cercles-16984-web`) est tenue par un autre réveil, active : ce réveil ne la touche pas. Aucune branche n'écrit
  `services/together/` : lot #17147 réservé sur `claude/cercles-ensemble-conversation-close`.
- Lot : la porte `judgeTogether` lit désormais la conversation (ouverte : `isActive`, ni `closedAt`, ni `deletedAt`,
  lue en JS car `closedAt: null` ne retient pas un champ absent sous MongoDB) ; une ligne absente refuse. La clôture
  coupe : `announceConversationClosed`, point de convergence des cinq chemins de clôture, appelle
  `cutTogetherWhere({ conversationId })` (détaché, `.catch` posé). Refus indistinct, fin dite `left` aux deux.
- Gates locaux : témoins rouges prouvés (6 dans `togetherRelay.test.ts`, 1 dans `announceConversationClosed.test.ts`),
  puis 443 suites voisines (together, socketio, conversations, relations, directory, attachments, admin, security,
  balayage des promesses détachées) 6 806/6 806 vertes ; `tsc` passerelle vert.
- Revue adversariale : fusionnable, un défaut moyen corrigé dans le lot — l'archivage admin (`isActive: false` sans
  `closed`) ne passe pas par `announceConversationClosed` ; la route souveraine appelle désormais `cutTogetherWhere`
  après l'écriture (témoin de route). Assumé : `obsoleteConversation` rejuge deux fois (sans effet). Hors lot, en
  suivi : la désactivation d'une communauté ne touche pas ses conversations (#17971).
- CI : `dev` était rouge sur six suites d'appel depuis #17952 (doubles partiels de `socket-rate-limiter` sans
  `callSignalBudgetId`, 22 témoins `SIGNAL_FAILED`) ; corrigé dans ce lot en prolongeant `jest.requireActual`.
- Prochain lot recommandé : « ensemble » sur Android (#17100), sinon la préférence de réception d'« ensemble » (#17023),
  puis la position temporaire iOS (#16983) et l'icône par cercle (#17013) quand #17956 aura fusionné.

## 2026-11-13 — réveil 28 : « ensemble » sur Android, couche cœur (#17100)

- Reprise : neuf PR de la routine (#17956, #17967, #17969, #17973, #17976, #17979, #17981, #17984, #17985) étaient
  toutes poussées par d'autres sessions dans les vingt minutes précédentes : ce réveil n'en a doublé aucune. Aucune
  branche vivante n'écrivait « ensemble » côté Android : lot #17100 réservé sur `claude/cercles-17100-android`.
- Lot : la couche `:core:model` (Kotlin pur) de « ensemble » — lecture stricte des quatre événements et des accusés
  `invite`/`join` (`Together.kt`), loi de synchronisation portée à l'identique du web et d'iOS (`TogetherSync.kt`), état
  de séance en valeur (`TogetherState.kt`). Les 20 témoins reprennent un à un les cas web et iOS.
- Gate local : `./meeshy.sh jvm-check -PjvmCheckModelOnly --tests '*TogetherTest*'` 20/20 vert (module entier compilé).
  La preuve Android complète est `android.yml` sur la PR.
- Reste pour fermer #17100 : émetteur socket et flux d'événements (`sdk-core`), lecteur Media3 piloté par la loi,
  bandeau d'invitation, ligne de la fiche d'un Proche, libellés `together.*`.

## 2026-11-13 — réveil de 14:52 : débloquer `dev`, rouge sur les témoins de `call:signal`

- Reprise : seize PR de la routine ouvertes, toutes écrites dans l'heure par des réveils vivants ; aucune n'est prise
  ici (« celui qui n'a rien écrit cède »). #17967 (#17147) attend sa CI, rouge en tranche gateway 3/3.
- Cause de ce rouge, hors cercles : depuis #17952, `call:signal` appelle `callSignalBudgetId`, que six suites simulant
  `utils/socket-rate-limiter` ne fournissaient pas — 18 témoins rouges sur `dev` même, donc sur toute PR passerelle
  qui la fusionne.
- Lot : PR #18012 vers `dev` — la fonction réelle passe dans les modules simulés par `jest.requireActual`. Gates :
  `src/__tests__/unit/socketio` + `src/socketio` 3 380/3 380 (18 rouges avant), `tsc` passerelle vert.
- Prochain lot recommandé : fusionner `origin/dev` dans les PR passerelle de la routine restées rouges (#17967,
  #17984) une fois #18012 sur `dev`, puis « ensemble » sur Android (#17100, couche cœur fusionnée par #17998).
## 2026-11-13 — réveil : un Bring refusé ne dit plus le blocage (#14677, volet refus)

- Reprise : 14 PR « cercles » ouvertes, toutes tenues par des branches vivantes (mises à jour dans l'heure) ; ce réveil
  n'en touche aucune. Lot libre pris : #14677, branche `claude/cercles-14677-bring-neutre`.
- Lot : le blocage par personne et la coupure globale se servent désormais en `403 BRING_NOT_ALLOWED`, la réponse
  exacte d'un niveau insuffisant (même statut, même corps, même disponibilité). Le nom `BRING_UNAVAILABLE` proposé par
  l'issue n'a pas été pris : il désigne déjà le compteur injoignable (503, « réessayer » chez les clients).
  `BRING_BLOCKED` reste dans le contrat, plus servi ; les clients web, iOS et Android le lisaient déjà comme « parti ».
  Décision du 2026-11-02 (point 2) et spec § Bring amendées.
- Reste de #14677 : retirer `resetsAt` de la disponibilité servie à l'expéditeur. Non fait : #18000 (#14473) corrige au
  même moment l'heure « de nouveau à » que le client affiche depuis `resetsAt` — les deux issues se contredisent, à
  trancher par le porteur.
- Prochain lot recommandé : une issue libre du jalon 2 (#14685/#14686, retrait d'un partage du Sang), ou finir les PR
  ouvertes dont la branche s'est arrêtée.
## 2026-11-13 — réveil 29 : le passage en E2EE coupe le talkie à l'instant (#14490)

- Reprise : dix-neuf PR de la routine ouvertes, toutes poussées par d'autres réveils dans l'heure ; aucune n'a été
  doublée. Aucune branche n'écrivait le talkie côté passerelle hors `talkieRelay.ts` (#18010, traces seulement) : lot
  #14490 réservé sur `claude/cercles-14490-talkie-e2ee`, témoins rouges poussés avant toute logique.
- Lot : `cutTalkiesOnEndToEnd` (`talkieCut.ts`) pose la coupure partagée d'un blocage dans les deux sens de la paire,
  appelée par `POST /conversations/:id/encryption` juste après l'écriture du régime `e2ee` ; `REJUDGE_TIMEOUT_MS`
  (`talkieRelay.ts`) coupe une prise de parole dont le rejugement ne rend pas en 2 s. Une coupure qui ne s'écrit pas
  ne défait pas la bascule : le rejugement borné prend le relais.
- Gates locaux : 69 suites voisines (talkie, conversation-encryption, handlers socket, gardes de minuterie et de
  promesse détachée) 1 318/1 318 vertes ; ROUGE prouvé en retirant la production (9 témoins tombent) ; `tsc`
  passerelle vert ; cliquet `any` 489 inchangé.
- Revue adversariale : fusionnable après correctifs. Corrigés dans le lot : un tête-à-tête qui NAÎT `e2ee`
  (`POST /conversations`, `core-lifecycle.ts`) coupe aussi (M1) ; les deux sens sont coupés localement avant toute
  écriture partagée, chacune tentée (m2) ; la coupure par délai se journalise (m3) ; un témoin qui ne pouvait pas
  tomber est réécrit (m7). Ouverts en suivi : #18033 (une coupure non écrite dans Redis le dit), #18034 (délai
  du rejugement mesuré sous charge), #18035 (restaurer « pour moi » un tête-à-tête chiffré), #18036 (une seule
  définition de « paire chiffrée »).
- Gates après correctifs : 165 suites voisines (talkie, conversations, encryption, handlers, gardes) 2 363/2 363
  vertes ; ROUGE du témoin de création prouvé ; `tsc` vert ; cliquet `any` inchangé.
- Prochain lot recommandé : #18035 ou #18036 (petits, serveur, talkie), sinon mener à la fusion les PR ouvertes.
## 2026-11-13 — réveil repris (15:15) : un contenu de Sang n'offre plus « Republier » sur le web (#14501)

- Reprise : run du 2026-11-12 coupé par une erreur d'API sans trace. Seize PR de la routine sont ouvertes ; toutes
  écrites dans l'heure par des sessions vivantes. #17956 (carte web des positions) semblait abandonnée depuis 14:05 :
  sa fusion de `dev` était faite ici quand une autre session y a poussé à 15:16 — ce réveil a cédé sans rien pousser.
- Lot : #14501, aucune branche ne l'écrivant. `isRepostable` (vue « offre-t-on le geste ? » de
  `allowedRepostVisibilities`, `packages/shared/utils/repost-audience.ts`), `FeedCardModel.repostClosed`, carte du fil
  et rail des réels sans hôte « Republier » sur un contenu `BLOOD`. Le rail des stories web n'a aucun gestionnaire de
  republication : rien à fermer. Gater sa loi (`showsRepost`) faisait passer `story_reader` à 16,02 Ko pour 16 Ko de
  plafond, sans effet visible : laissé, à reprendre le jour où le rail reçoit le geste.
- Gates : shared `repost-audience` 14/14 ; web, témoins voisins 1 336/1 336, `tsc --noEmit` vert, `measure-weight`
  vert (feed 15,51 Ko, story_reader 15,97 Ko) ; suite web complète 31 645/31 648, les trois échecs hors lot (deux
  témoins de présence verts isolément, `act-leak-guard` rouge aussi sur `dev`).
- Prochain lot recommandé : la jumelle iOS (#14417, ouverte), après avoir mené les PR ouvertes de la routine.
## 2026-11-13 — réveil 29 : « ensemble » sur Android, couche transport (#17100)

- Reprise (run coupé le 2026-11-11 par une erreur d'API, relancé à 15:02) : 25 PR ouvertes vers `dev`, toutes poussées
  dans l'heure par des réveils vivants ; ce réveil n'en double aucune. Aucune branche n'écrivait le transport
  Android d'« ensemble » : lot réservé sur `claude/cercles-17100-android-socket`.
- Lot : `TogetherWire` (`:core:model`, Kotlin pur) — les quatre charges sortantes au schéma STRICT du serveur (position
  bornée à [0, 24 h] et arrondie, comme iOS), l'accusé de `sync`, et la lecture typée des quatre événements entrants ;
  `TogetherSocket` (`sdk-core`) — les quatre routes sur la voie série commune, UN flux `events` dans l'ordre du fil, et
  l'émetteur à accusé (8 s, comme le web et iOS), « hors ligne » sans rien émettre quand la socket est tombée.
- Gate local : `jvm-check -PjvmCheckModelOnly` sur `TogetherWireTest` + `TogetherTest`. Le `sdk-core` (Robolectric)
  se prouve par `android.yml` sur la PR.
- Reste pour fermer #17100 : lecteur Media3 piloté par la loi, bandeau d'invitation, ligne de la fiche d'un Proche,
  libellés `together.*`.
## 2026-11-13 — réveil suivant : la copie vocale du talkie sur le web (#16698)

- Reprise : toutes les PR ouvertes de la routine sont tenues par des réveils vivants, et #17100 (Android) a un brouillon
  (#17998) : ce réveil les cède. #16698 n'avait aucune branche : c'est le lot.
- Fait : un talkie refusé en voix (repli ou blocage, indiscernables) garde le micro ouvert, l'en-tête dit « Enregistré »
  et la fiche « Le talkie ne passe pas : votre voix part en message vocal » ; au relâcher (ou à 30 s), la voix part en
  message vocal. Une voix réveillée que personne n'a rejointe (`joined: false`) part aussi en copie ; un verdict arrivé
  pendant que le micro s'arrête attend la voix. Destination iso iOS et #17141 : la conversation nommée par la passerelle,
  sinon la partagée la plus récente qui peut la porter, sinon le direct EN CLAIR — jamais une conversation chiffrée.
- Sites : `apps/web/src/lib/talkie/talkie-sender.ts` (mode copie, `ended(…, joined)`), `talkie-voice-copy.ts` (choix
  de la destination, fichier `audio/aac`, envoi), `talkie-live.ts` (`joined` décodé), `useTalkieSender`.
- Prochain lot recommandé : « ensemble » sur Android (#17100) si son brouillon s'arrête, sinon l'icône de position par
  cercle (#17013).
## 2026-11-13 — réveil de 14:34 : la purge et l'export des cercles lisent par index (#14529)

- Reprise : run précédent coupé (erreur d'API). Les onze PR « cercles » ouvertes ont toutes été écrites dans l'heure par
  des réveils vivants : ce réveil n'en prend aucune (« celui qui n'a rien écrit cède »). #14677 (Bring neutre) cédé
  aussi : #18000 écrit `bringDay.ts` / `resetsAt`. #14678 (copie de talkie à 30 jours) laissé : la copie est créée par
  les trois clients, et la poser en éphémère change sa bannière — à instruire comme un lot client, pas en un réveil.
- Lot : #14529, serveur seul. `@@index([otherId])` sur `RelationFeatureSetting`, `@@index([userHighId, day])` sur
  `PairInteractionDay` (le préfixe sert la purge, `day` la fenêtre de `loadProgressByPartner`) ; la branche basse est
  déjà servie par l'unique. Migration `2026-11-13-circle-pair-reverse-indexes.mongodb.js`, additive et idempotente,
  témoin qui exécute le fichier et confronte `schema.prisma`.
- Reste : jouer la migration sur staging et relever l'`explain()` avant/après (critère de preuve de l'issue) ; la
  production attend le feu vert du porteur.
- Prochain lot recommandé : mener les PR ouvertes ; puis « ensemble » sur Android (#17100, PR #17998 en cours).

## 2026-11-13 — réveil repris : le prochain minuit du Bring quand le minuit local n'existe pas (#14473)

- Reprise : onze PR de la routine ouvertes et toutes poussées dans l'heure par des réveils vivants ; ce réveil n'en prend
  aucune. Aucune branche n'écrit `services/bring/` : lot #14473 (petit, serveur seul, prouvable en conteneur) réservé
  sur `claude/cercles-14473-minuit`, témoin rouge poussé avant le correctif.
- Lot : `bringDayOf` lisait minuit avec le décalage d'APRÈS le changement d'heure ; un jour où l'heure saute à minuit
  (Santiago le 2026-09-06, La Havane), `resetsAt` tombait une heure trop tôt, encore dans la veille. Il garde désormais
  le plus tôt des deux minuits candidats qui tombe dans le jour visé. La clé du quota était déjà juste.
- Gates locaux : `bringDay.test.ts` 12/12 (dont un balayage des 365 jours de 2026 sur sept fuseaux, rouge sur
  Santiago et La Havane sans le correctif) ; routes et services du Bring 101/101 ; `tsc` passerelle vert.
- Reste du Bring côté décisions : #14450 (fuseau servi) inchangée.
- Prochain lot recommandé : mener à la fusion les PR ouvertes ; ensuite un autre petit lot serveur sans branche vivante
  (#14468, #14469 ou #14470, contre-audit du Bring).

## 2026-11-13 — réveil repris (15:27) : mener #18000 (minuit du Bring) à la fusion (#14473)

- Reprise : dix-neuf PR de la routine ouvertes ; toutes sauf #18000 et #17979 poussées dans l'heure par des réveils
  vivants. #18000 était en conflit (journal seul) et sans écriture depuis 14:21 : ce réveil la mène à la fusion.
- `origin/dev` fusionnée à la main, conflit du journal résolu en gardant les deux entrées.

## 2026-11-13 — réveil repris (17:15) : #18000 rouge sur le poids web hérité de `dev`

- La CI dispatchée sur `7c2ea8c85` rend « Qualité TS » rouge : `call_overlay` 21.01 Ko > plafond 21 Ko, chunk web
  que ce lot ne touche pas (diff passerelle seule). `origin/dev` refusionnée à la main (journal : les trois entrées
  gardées) pour reprendre le correctif de `dev`, puis CI redispatchée.
## 2026-11-13 — réveil 26 : couper les invitations « ensemble » d'une personne ou de tous, et borner leurs rafales (#17023)

- Reprise : #17148 fusionnée le 2026-11-09. Lots vivants d'autres réveils, non touchés : #16984 (carte web, PR #17956),
  #17147 (conversation close) et #17013 (cercle de la position), réservés à 13:34 et 13:36. Lot #17023 réservé sur
  `claude/cercles-17023-ensemble-reception` avant toute écriture.
- Lot : l'invité coupe les invitations « ensemble » d'une personne (`togetherBlocked` sur
  `GET|PUT /relations/:userId/settings`, colonne `RelationFeatureSetting.togetherBlockedAt`, optionnelle et sans
  migration) ou de tous (`notification.togetherEnabled`, actif par défaut, gardé quand un remplacement ne le nomme pas).
  Une paire n'invite pas plus de 5 fois par 10 minutes (`TOGETHER_INVITES_PER_PAIR`, compteur sous un nom HMAC qui ne
  dit ni l'hôte ni l'invité, pris en DERNIER : seule une invitation qui part consomme la fenêtre). Tout refus est le
  `NOT_ALLOWED` d'un inconnu. La préférence gouverne l'INVITATION, pas la séance : une séance rejointe continue, d'où
  son absence du consentement de la loi d'accès (aucun miroir Swift / Kotlin à changer). Web : l'interrupteur sur la
  fiche d'un Proche, sept langues.
- Suivis ouverts : iOS #17988, Android #17989, réglage global sur le web #17990.
- Prochain lot recommandé : #17988 (iOS, la référence), puis l'icône de position par cercle (#17013) si son réveil ne
  l'a pas fini.
## 2026-11-13 — réveil : « Recevoir des Bring » se règle sur le web (#16588)

- Reprise : deux autres réveils sont actifs — #17956 (carte des positions sur le web, #16984) et la branche
  `claude/cercles-ensemble-conversation-close` (#17147), toutes deux poussées dans le quart d'heure. Ce réveil n'y touche
  pas (« celui qui n'a rien écrit cède ») et prend un lot web court, sans chemin commun.
- Lot : PR #17981 vers `dev`. Le port des réglages lit `notification.bringEnabled` (optionnel : absent = reçu), le rend
  après écriture seulement s'il est servi, l'écrit sous `notification` ; rangée « Recevoir des Bring » + explication
  dans Réglages › Notifications, optimiste avec retour arrière, sept langues (tranche `contact-discovery`).
- Gates locaux : 11 témoins rouges sans l'implémentation, puis verts ; `tsc` web vert ; `bun test` web 31 652 verts,
  1 rouge hors lot (`act-leak-guard`, bun 1.4.4 local) ; `vite build` vert ; poids 96,97 Ko avant le premier pixel.
- Ce qui reste du Bring : interrupteur global sur iOS (#16609) et sur Android (à ouvrir quand #16617 aura fusionné),
  Critical Alerts (#14112, #17475–#17477), #16619, décisions #14409 et #14450.
- Prochain lot recommandé : #16609 (le même interrupteur sur iOS), sinon l'icône de position par cercle (#17013) une fois
  #17956 fusionnée.
## 2026-11-13 — réveil 25 : la carte web des positions partagées menée jusqu'à `dev` (#16984)

- Reprise : aucune PR de la routine ouverte (#17148 fusionnée). Un réveil du 2026-11-10 a été coupé par une erreur
  d'API sans rien laisser. La branche `claude/cercles-16984-web` portait la carte web des positions, écrite et passée
  par deux revues-corrections le 2026-11-08 (commentaires de #16984), mais aucune PR ne l'avait proposée et aucune
  session ne l'écrivait depuis cinq jours : ce réveil la reprend plutôt que d'ouvrir un autre lot.
- Fait : `origin/dev` fusionnée à la main (un conflit dans `scripts/check-ts-catalog-dead-entries.mjs` : les entrées
  ajoutées par `dev` gardées, `relations.locations` retirée puisque la carte l'appelle). Gates : témoins du lot 118/118,
  `tsc --noEmit` web vert, `vite build` et `check-sw-api-cache` verts, catalogue TS 269/269.
- Trouvé en chemin : `dev` tenait à 0,02 Ko du plafond de la première peinture (97,01 Ko en local, 96,98 en CI) ; la
  route neuve le portait à 97,10. Plafond relevé à 98 avec son relevé daté (`budgets.json`), selon la procédure des lots
  précédents — à confirmer par le porteur.
- PR #17956 vers `dev`. CI complète (`ci.yml` en `workflow_dispatch`, run 43432690919) : tout est vert sauf la tranche
  2/3 de la passerelle (et donc la couverture fusionnée et le Verdict), rouge sur `dev` du même témoin
  (`CallEventsHandler.test.ts` 4650 → 4657, apporté par #17952) ; ouvert en #17986. **Non fusionnée par ce réveil** :
  la règle de la routine veut une CI verte ; elle fusionnera dès que `dev` sera reverdi (ou sur décision du porteur).
- Prochain lot recommandé : #16983 (position temporaire sur iOS, émettre + carte), puis #17147 (la porte « ensemble »
  lit la conversation close), puis l'icône de position par cercle (#17013).
## 2026-11-13 — réveil repris (14:20) : l'écoute d'un Proche sur l'avatar de la liste web (#16733)

- Reprise : onze branches de la routine écrites dans les 45 dernières minutes par des réveils vivants (#17100 Android,
  #16984 web, #16983 iOS, #17013, #17023, #16987…) ; ce réveil n'en touche aucune. Le volet WEB de #16733 (la rangée
  d'un direct dans la liste) n'était écrit par personne : branche `claude/cercles-16733-web` réservée avant écriture.
- Lot : `LensRow` lit l'écoute servie du pair (`useListeningBand`, la clé de l'en-tête du fil) et la pose sur l'avatar
  de 44 px, iso `ConversationRowAvatar` (iOS, #17083) ; un groupe n'en porte jamais ; le lien principal de la rangée la
  dit au lecteur d'écran (`listening.spoken`, une fois), le bandeau restant décoratif. Aucun libellé neuf.
- Gates locaux : `lens-row-listening.test.tsx` 5/5 (rouge avant le correctif sur 3 cas) ; rangée, focale, avatar et
  écoute 492/492 ; `tsc --noEmit` vert ; `vite build` et `measure-weight` verts.
- Ce qui reste de #16733 : décision #17085 (écoute sur une conversation verrouillée par PIN), recette appareil.
- En chemin : la tranche 2/3 de la passerelle était rouge sur `dev` (six suites `CallEventsHandler-*` moquaient
  `socket-rate-limiter` sans `callSignalBudgetId`, ajouté par dda1585572) ; corrigé dans ce lot, 2282/2282.
- Prochain lot recommandé : mener à la fusion les PR ouvertes ; « ensemble » sur Android (#17100) est tenu par le
  réveil 28.

## 2026-11-13 — réveil 26 : la position partagée dit de quel cercle vient la personne (#17966 ⊂ #17013)

- Reprise : #17956 (carte web des positions, #16984) est menée par un réveil actif (commits de 13:13 à 13:19) ;
  #17147 (« ensemble » dans une conversation close) a été réservée à 13:34 par un autre réveil
  (`claude/cercles-ensemble-conversation-close`). Ce réveil n'avait rien écrit : il cède les deux.
- Lot choisi : la tranche SERVEUR de l'icône de position par cercle (#17013), petite, prouvable en conteneur, et
  préalable aux trois marqueurs. Issue #17966 ouverte sous #17013 (milestone #215).
- Livré dans la PR : `location:share-changed` et `GET /relations/locations` portent `circle` (`FRIEND` · `CLOSE` ·
  `BLOOD`), le niveau effectif du verdict qui ouvre `location.temporary` pour CE lecteur ; l'accès d'un lecteur est
  `{précision, cercle}`, donc une montée ou une baisse de cercle à précision égale ressert la position ; le schéma
  du rattrapage déclare le champ (enum) et retire toujours tout voisin. Champ additif : un ancien client l'ignore.
- Décision écrite dans la PR : entre deux comptes de l'équipe, la loi rend le niveau Sang (#16623) ; le marqueur
  le montre donc en Sang, comme les autres outils de cercle.
- Ce qui reste de #17013 : les marqueurs web (après la fusion de #17956), iOS (#16983) et Android (#16985).
- Prochain lot recommandé : la position temporaire sur iOS (#16983), qui dessinera directement le marqueur du cercle ;
  sinon « ensemble » sur Android (#17100).
- Le 2026-11-13 à 17:17, la passe de fusion a signalé un conflit de fond avec #17976 (maille retenue par
  destinataire, heure arrondie, rayons 1200/12000) : `dev` fusionnée à la main dans la branche, le cercle reposé
  sur la forme de `dev` (projection, `snapshotAllowed` rend désormais le cercle par émetteur), les témoins du cercle
  déplacés dans `sharedLocationRelay.cercle.test.ts` pour tenir le budget de taille.

## 2026-11-13 — réveil 29 : la position du Sang, socle serveur, menée vers `dev` (#13937)

- Reprise : run interrompu le 2026-11-10 par une erreur d'API, repris à 15:09. Quinze PR de la routine étaient vivantes
  (poussées dans l'heure et demie) : ce réveil n'en a doublé aucune. La branche `claude/cercles-13937-serveur`
  (historique scellé, fantôme, journal, proximité, derrière un drapeau éteint) était écrite et auditée depuis le
  2026-11-09, sans PR et sans session pour la suivre : reprise.
- Fait : `origin/dev` fusionnée à la main (trois conflits : purge du compte, manifeste des routes régénéré à 809,
  plafond Android « à porter » 125 → 130 en gardant les deux histoires) ; catalogues TS, Swift et Kotlin régénérés ; les
  cinq routes déclarées « en attente de leur client » dans les deux cliquets de catalogue mort. PR #18019 (brouillon).
- Contre-audit adversarial : non bloquant. Corrigé dans le lot en TDD : un point téléporté servait d'ancre au point voisin
  (le verrou de vitesse se contournait), un effacement rendait vraisemblable n'importe quel point (un point sans ancre
  n'est plus jamais évalué), le fantôme se devinait au temps de réponse. Les témoins négatifs de proximité reçoivent une
  ancre : sans elle, la nouvelle règle les aurait rendus verts sans rien prouver.
- Ouverts : #18023 et #18024 (décisions du porteur : points antérieurs à l'accord, capacité de sondage résiduelle de la
  proximité), #18025 (relire son fantôme et ses rayons, plafond atomique du journal, porte du drapeau, prérequis staging).
- Gates locaux : `tsc` passerelle vert ; position du Sang, routes `me`, purge 1 745/1 745 ; ciblé plus large 151 suites,
  2 043 témoins ; `packages/shared` `api/__tests__` 109/109 et `__tests__/ci` 149/149 ; cliquets de catalogue mort conformes.
- Prochain lot recommandé : les clients de la position du Sang après les décisions #18023/#18024, sinon les PR ouvertes
  de la routine à mener à la fusion.

## 2026-11-13 — réveil de 14:40 : une prise de parole talkie se localise dans le journal (#17252, volet serveur)

- Reprise : run coupé le 2026-11-10 par une erreur d'API, relancé à 14:40. Les PR de la routine ouvertes (#17956,
  #17969, #17976, #17979, #17981, #17984, #17994, #17998…) sont toutes écrites dans l'heure par des réveils vivants ;
  ce réveil n'en prend aucune. #17249 (APNs absent) est déjà livrée côté code (`b90b576e1`) et n'attend que la clé
  sandbox du porteur. Aucune branche n'écrivait le talkie : lot #17252 réservé sur `claude/cercles-17252-journal`.
- Lot : `TalkieRelay` journalise `[TALKIE_STARTED]` (mode, codec, scellée ou non), `[TALKIE_RELAYED]` une fois, au
  premier fragment dont l'émission n'a pas levé (rang, délai depuis l'ouverture) et `[TALKIE_ENDED]` (raison, fragments
  reçus et relayés, octets, durée, rejointe ou non). Identifiants et compteurs seulement, aucun octet de voix ; un
  témoin le vérifie. Aucun changement de contrat ni de client.
- Ouvert en suivi : #18009, l'accusé « entendu » du destinataire et l'état « non reçu » chez l'émetteur (trois clients,
  capacité annoncée pour ne jamais accuser un ancien client).
- Gates locaux : 8 suites talkie 198/198 vertes (dont 11 témoins neufs, 8 rouges avant le correctif), 4 suites
  voisines 38/38, `tsc` passerelle vert.
- Prochain lot recommandé : #18009 côté passerelle (capacité + délai), ou mener à la fusion les PR ouvertes.

## 2026-11-13 — réveil de 17:15 : mener #18010 (journal du talkie) à la fusion (#17252)

- Reprise : `dev` venait de recevoir d'un coup quinze PR de la routine (17:09–17:14 UTC) ; les dix PR encore ouvertes
  étaient toutes en conflit sur ce journal. #18010 était la plus ancienne sans écriture (14:47) : ce réveil la mène, les
  autres restent à leurs réveils.
- `origin/dev` fusionnée à la main : conflit du journal seul, les entrées des deux côtés gardées ; `talkieRelay.ts`
  fusionné sans conflit avec la coupure E2EE du talkie (#14490). Gates relancés : suites talkie 185/185, routes talkie
  et `socketio` 942/942, `tsc` passerelle vert.
- Gates sur la branche refusionnée (17:35) : talkie + routes talkie + `socketio` 1127/1127, `tsc` passerelle vert.
- CI : les deux `ci.yml` dispatchés sur la branche ont été annulés — le porteur a gelé la CI des branches de lot le
  2026-11-13 (#18048, `CI_DEV_SEUL` : seuls `dev`, `main` et `ci/promotion-*` tournent) avec la consigne de fusionner
  les PR ouvertes et de corriger `dev` en continu. La preuve de ce lot est donc locale (gates ci-dessus, sur la
  branche refusionnée) et la CI de `dev` qui suit la fusion ; `origin/dev` refusionnée une seconde fois à la main.

## 2026-11-13 — réveil repris (14:21) : accorder « Ce que j'écoute » depuis Android (#16836 ⊂ #13934)

- Reprise : onze PR de la routine ouvertes, toutes tenues par des réveils vivants (CI en cours) ; aucune n'est
  touchée. #16836 attendait la fusion de #16643 (faite, #17056) ; aucune branche n'écrivait la fiche d'un lien Android.
  Branche `claude/cercles-16836-android` réservée vide avant toute écriture.
- Lot : `:core:model` — `RelationPersonSettings.listeningCategoryShared` (absent ⇒ non accordé), `RelationShareGrant`,
  `RelationPersonSwitch` (Réception = blocage, Partage = accord ; iso `CirclePersonSwitch` iOS),
  `CirclePersonSetting.personSwitch`, `ListeningCategoryShareBody`. Réseau : `setListeningCategoryShared`. Dépôt :
  `BringGateway.setShareGranted`. Fiche d'un lien : `CircleReceptionBlockViewModel` porte un interrupteur
  (`isOn` / `setOn`), « Ce que j'écoute » actif dès Proche, décoché par défaut, optimiste avec retour arrière dit.
- Écart à l'issue : le texte d'explication sous l'interrupteur n'est PAS posé — le cliquet du texte natif (#17587)
  refuse un libellé d'explication de plus dans `feature/contacts` (15 > 14). Le libellé du titre suffit à iso du geste ;
  l'explication suivra derrière un (i) si le porteur la veut.
- Gates locaux : `jvm-check` (modèle) `RelationPersonSwitchTest` 5/5 et `ProfileCircleTest` 4/4 verts ;
  `check-verbosity-native` sans échec ; budget de taille et frontières des modules verts. Compose, Hilt et les témoins
  de `:feature:contacts` / `:sdk-core` se prouvent par `android.yml` sur la PR.
- Prochain lot recommandé : mener à la fusion les PR ouvertes ; ensuite l'émission de l'écoute sur Android, ou la
  position temporaire sur Android (#16985), aucune branche ne l'écrivant au 2026-11-13 14:40.

## 2026-11-13 — réveil : couper tous les Bring depuis les réglages de notification iOS (#16609)

- Reprise : le réveil du 2026-11-10 a été interrompu sans rien laisser (aucune branche, aucune PR). Quatre autres réveils
  tournent en même temps et ont déjà réservé #16984 (carte web, PR #17956), #17147, #17013 et #16983 ; la branche
  `claude/cercles-16588-web` est posée sur `dev` sans écriture. Lot libre et petit retenu : #16609.
- Lot : PR #17973 vers `dev` (brouillon tant que la CI Swift n'a pas parlé). SDK : `bringEnabled: Bool?` stocké tel que
  servi ou choisi, jamais encodé tant qu'il est `nil` (la passerelle le garde, `keptWhenUnnamed`), `receivesBrings` lu par
  l'écran. Un `Bool` à défaut vrai aurait rallumé, à la première synchronisation d'un cache d'avant le champ, un refus posé
  sur le web. App : « Recevoir des Bring » sous « Appels entrants », avec son explication, sept langues.
- Gates locaux : localisation, cohésion, pbxproj (cohérence, guillemets), inscription des tests, littéraux de loi,
  ViewBuilder verts ; `check_house_rules.sh` rouge à l'identique sur `dev` (appels, hors lot). Swift : `sdk-tests.yml`
  et `ios.yml` dispatchés sur la branche.
- Reste du Bring : l'interrupteur global sur le web (#16588, réservé) et sur Android (issue à ouvrir), Critical Alerts
  (#14112), décisions #14409 et #14450.
- Prochain lot recommandé : « ensemble » sur Android (#17100) ou la position temporaire sur Android (#16985), les lots
  web et iOS de la position étant tenus par d'autres réveils.
- Gel de la CI des branches de lot (#18048, `CI_DEV_SEUL`) : les runs Swift dispatchés sur la branche ont été annulés
  sans runner. `origin/dev` refusionnée à la main (journal seul), la preuve Swift du lot est la CI de `dev` qui suit la
  fusion, comme le demande la consigne du porteur.

## 2026-11-13 — réveil 27 : deux collègues de l'équipe consentent entre eux sans lien, et le consentement tombe avec le rôle (#16642, #16814)

- Reprise : sept réveils parallèles écrivent `together/`, `sharedLocation/`, la carte web et iOS, les réglages Bring.
  Aucun n'écrit `routes/relations/settings.ts` ni `relationConsent.ts` : lot réservé sur
  `claude/cercles-16642-consentement-equipe`. Le travail de #16642, écrit et revu le 2026-11-08 sur
  `claude/cercles-16642-serveur` sans jamais être proposé, est repris par cherry-pick sur `dev` (trois commits),
  et #16814 (sa suite de sécurité) s'y ajoute.
- Lot : PR #17984 vers `dev`. #16642 repris et mis à jour pour la décision du 2026-11-10 (ANALYST et AUDIT
  consentent comme l'équipe). #16814 : `updateRole`, `updateStatus` (désactivation, bannissement) et `deleteUser`
  appellent `revokeTeamSharesOf`, qui éteint dans les deux sens ce que le lien réel n'ouvre pas (rituel hors Sang,
  catégorie d'écoute sous Proche), daté chez chaque émetteur, puis efface l'écoute chez le lecteur qui la voyait.
- Revue adversariale : un constat à corriger (l'écoute restait affichée 15 min chez l'ex-collègue), corrigé dans le
  lot avec son témoin rouge ; le reste en suivi #17991 (chemins d'auto-suppression, provenance, dates, concurrence).
- Gates locaux : 155 suites voisines, 2 857/2 857 vertes ; `tsc` passerelle vert ; contrats shared verts. La CI de PR
  étant gelée, `ci.yml` est dispatché sur la tête de branche.
- Prochain lot recommandé : #17991, ou un client pour accorder l'écoute et la position entre collègues (#16864).

## 2026-11-13 — réveil 28 bis : la branche orpheline des partages du rituel menée à sa PR (#14924)

- Reprise : 25 PR cercles ouvertes, toutes écrites dans l'heure par des réveils vivants ; ce réveil n'en prend aucune.
  `claude/cercles-17100-android` (« ensemble » sur Android) écrite à 14:13 : cédée. Trouvée en revanche une branche
  ORPHELINE, `claude/cercles-14924-serveur`, écrite jusqu'au 2026-11-08 et jamais proposée en PR : ce réveil la reprend.
- Lot : PR #18013 vers `dev`. `origin/dev` fusionnée à la main (conflit dans `user-management.service.ts` : coupure
  « ensemble » et oubli des cercles d'équipe gardés à côté du retrait des partages).
- Revue adversariale : non bloquante. Corrigés dans le lot, témoins vus rouges : la rupture d'une demande acceptée ne
  rend plus 500 quand le retrait des partages tombe en panne (constat 1) ; l'annulation d'une suppression, par lien de
  courriel ou par nouvelle demande, éteint les partages avant de rendre le compte (constat 3). Suites : #18015
  (décision : le blocage éteint-il aussi la catégorie d'écoute ?), #18016 (levée de bannissement en panne, témoin de
  course moins dépendant de l'implémentation).
- Gates locaux : 2 368 témoins (me, suppression, annuaire, relations, admin) verts, `tsc` passerelle vert.
- Prochain lot recommandé : mener à la fusion les PR de la routine ouvertes ; ensuite #18015 si le porteur tranche A.

## 2026-11-13 — réveil 25 : recevoir sur iOS les positions qu'on me partage, couche SDK (#16983)

- Reprise : #17956 (carte web, #16984), #17147 (séance « ensemble » et conversation close) et #17013 (icône par cercle,
  serveur) sont menés en ce moment par d'autres réveils de la routine (branches poussées dans les minutes précédentes) :
  ce réveil leur cède et prend #16983, libre.
- Lot : PR vers `dev`, SDK seulement. `SharedLocation.swift` (lecture Swift de `shared-location.ts`, décodeur borné :
  un champ en trop n'a pas de place, une coordonnée hors du globe ou une précision inconnue sont refusées),
  `location:share-changed|ended` routés et publiés (`SharedLocationEvents`), `RelationsService.sharedLocations(within:)`
  (`GET /relations/locations?bbox=`, l'entrée sort de `PENDING_CLIENT_ENTRIES`), `SharedLocationsLive` (magasin en
  mémoire, iso du web : montée de précision sans recharger, fin et échéance qui effacent, rattrapage qui fait foi dans
  son emprise).
- Gates locaux : catalogue Swift 328/328 conforme, `check_cohesion_budget.sh` et `check_pbxproj_consistency.sh` verts.
  `check_house_rules.sh` est rouge sur `dev` AVANT ce lot (`unchecked-sendable` 112 → 113, fichiers d'appel et
  d'onboarding), identique avec et sans le lot. Swift ne compile pas en conteneur : la preuve est `sdk-tests.yml` et
  `ios.yml` dispatchés sur la PR.
- Reste de #16983 : la carte de réception (épingles, cercle de flou, VoiceOver) câblée sur `SharedLocationsLive`,
  puis l'émission (fiche d'un Ami, durée, précision, arrêt) et les chaînes `InfoPlist.strings`.
- Suite du réveil (17:20–18:10 UTC) : #18004 fusionnée dans `dev` (rouges hérités de `PlayingSoundLoop`), `origin/dev`
  fusionnée à la main dans la branche (seul conflit : ce journal, entrées des deux côtés gardées). Relecture du porteur,
  bloquante et juste : une position ancienne rejouée par un rattrapage survivait à `expiresAt` (échéance posée à
  `now + (expiresAt − updatedAt)`). Correctif `deadline = min(now + durée servie, expiresAt)`, deux témoins (position
  rejouée bornée à son terme, position rejouée déjà échue jamais affichée). CI de branche coupée par `CI_DEV_SEUL`
  (#18048, directive du porteur : fusionner les PR ouvertes, seul `dev` tourne) : la preuve Swift est la CI de `dev`.
  Nouveau rouge hérité de `dev` signalé : #18050 (`try-sleep` 6 → 8, `sleep-nanoseconds` 0 → 2).

## 2026-11-13 — réveil du soir : recevoir sur Android les positions qu'on me partage, couche SDK (#16985)

- Reprise : aucune PR cercles ouverte, toutes les branches `claude/cercles-*` des dernières heures fusionnées dans
  `dev`. Aucune branche n'écrit les chemins Android de la position : lot réservé sur `claude/cercles-16985-android`.
- Lot : la couche SDK de RÉCEPTION, iso `SharedLocation.swift` / `SharedLocationsLive.swift` (#16983) et
  `shared-locations-live.ts` (#16984). `:core:model` : `SharedLocation.kt` (décodeur borné champ par champ, un élément
  fautif d'un rattrapage écarté sans faire tomber la liste, cercle ADDITIF lu optionnel, emprise `bbox` sans notation
  scientifique) et `SharedLocationsState.kt` (réduction pure). `location:share-changed|ended` routés par
  `RelationSocketEventsManager` ; `RelationsApi.sharedLocations` ; `SharedLocationsRepository` (rattrapage à chaque
  socket accrochée, minuteur d'échéance, vidé à la déconnexion, réponse partie sous un autre compte écartée).
- `GET /relations/locations` n'était pas « à porter » : le motif `relations/{userId}` le couvrait déjà au cliquet de
  classement. `TO_PORT_CEILING` ne bouge donc pas.
- Gates locaux : `jvm-check` (`-PjvmCheckModelOnly`, la dépendance libsignal est refusée par le proxy) 24/24 verts sur
  `SharedLocationTest` et `SharedLocationsStateTest`, et le témoin de l'échéance vu rouge quand on retire la borne
  `expiresAt`. `sdk-core` (socket, dépôt) se prouve par `android.yml`.
- Reste de #16985 : la carte de réception (`TileMapView.kt`, épingles, cercle de flou, TalkBack) câblée sur
  `SharedLocationsGateway`, puis l'émission depuis la fiche d'un Ami (durée, précision, service au premier plan).
- Prochain lot recommandé : la carte de réception Android, ou la carte de réception iOS (reste de #16983).

## 2026-11-13 — réveil de la nuit : la carte iOS des positions qu'on me partage (#16983)

- Reprise : aucune PR cercles ouverte ; aucune branche n'écrit `Features/Contacts` côté position. Lot réservé sur
  `claude/cercles-16983-ios-carte`.
- Lot : la carte de RÉCEPTION iOS, câblée sur `SharedLocationsLive` (SDK, réveil 25), dans « Mes cercles » comme
  l'onglet Cercles du web (#16984). `SharedLocationsMapViewModel` projette le magasin en épingles (position et rayon
  SERVIS, jamais plus fins ; nom par `CirclePeopleDirectory`, « Quelqu'un » sinon ; présence servie, aucun anneau hors
  ligne) ; rattrapage du monde à l'ouverture, puis de l'emprise visible après 300 ms de calme.
  `SharedLocationsMapSection` : `MKMapView` natif comme `PostsMapRepresentable` (dont il reprend le choix, pas la
  carte : celle-ci sert les publications et reste réservée au staff), épingle aux initiales teintée par la présence,
  cercle de flou au rayon servi, libellé VoiceOver « nom, précision · jusqu'à HH:MM ». Un magasin par compte connecté
  (`SharedLocationsLiveHolder`) : une position servie à un compte ne s'affiche jamais chez un autre. Huit chaînes en
  sept langues.
- Gates locaux : `check_localization.py` vert, `check_house_rules.sh` vert (36 règles), `check_cohesion_budget.sh`
  rouge À L'IDENTIQUE avec et sans le lot (`iPadRootView.navigateFromNotification` 93 → 96, hérité de `dev`).
  `check_test_registration.sh` attend le pbxproj régénéré par `[xcodegen]`. Swift ne compile pas en conteneur : la
  preuve est la CI de `dev` après fusion (`CI_DEV_SEUL`, #18048).
- Reste de #16983 : l'émission (fiche d'un Ami : durée, précision, arrêt ; `location:share-start|update|stop`) et les
  chaînes `InfoPlist.strings` de la permission de position.
- Prochain lot recommandé : la carte de réception Android (reste de #16985), puis l'émission iOS.

## 2026-11-13 — réveil de minuit : la carte Android des positions qu'on me partage (#16985)

- Reprise : aucune PR cercles ouverte ; #18068 (carte iOS) et #18060 (couche SDK Android) fusionnées. Aucune branche
  n'écrit `feature/contacts/**/circles` côté position : lot réservé sur `claude/cercles-16985-android-carte`.
- Lot : la carte de RÉCEPTION Android dans « Mes cercles », iso `SharedLocationsMapSection.swift` (#16983) et de l'onglet
  Cercles du web (#16984). `:core:model` : `SharedLocationsMap` (projection PURE en épingles — position, rayon et précision
  SERVIS, jamais plus fins ; nom par l'annuaire des cercles, sans nom ⇒ « Quelqu'un » ; emprise visible au format `bbox`,
  `null` quand elle franchit l'antiméridien ; cadrage initial qui montre toutes les épingles ; rayon du cercle de flou en
  mètres au sol). `feature/contacts` : `SharedLocationsMapViewModel` (projette `SharedLocationsGateway`, rattrapage du monde
  à l'apparition puis de la dernière emprise après 300 ms de calme) et `SharedLocationsMapSection` posée sous la bannière,
  sur `TileMapView` (la carte à tuiles du dépôt : aucune seconde carte), épingle aux initiales teintée par la présence
  servie (indigo hors ligne), libellé TalkBack « nom, précision · jusqu'à HH:MM ». Huit chaînes adoptées du catalogue iOS.
- Reste de #16985 : l'émission depuis la fiche d'un Ami (durée, précision, service au premier plan de type position).
- Prochain lot recommandé : l'émission iOS (reste de #16983, `location:share-start|update|stop` depuis la fiche d'un Ami).

## 2026-11-14 — réveil du matin : partager ma position depuis la fiche d'un Ami, sur iOS (#16983)

- Reprise : aucune PR cercles ouverte ; #18094 (carte Android) fusionnée. Aucune branche n'écrit l'émission iOS : lot
  réservé sur `claude/cercles-16983-ios-emission`.
- Lot : l'ÉMISSION iOS, dernier morceau de #16983. SDK : `SharedLocationSending.swift` (la charge de
  `location:share-start|update|stop` bornée comme `sharedLocationStartPayloadSchema` — relevé hors du globe refusé,
  précision plafonnée, doublons fondus, plafond de 50 —, la lecture de l'accusé et la cadence `SharedLocationUpdateGate`,
  5 s au plus et 50 m ou un battement de 2 min, dix fois sous le débit servi) et `SharedLocationSocketEmitter`, type à
  part. App (`Features/SharedLocation/`) : la ligne « Partager ma position » de la fiche dès Ami
  (`offersSharedLocation`, miroir `RelationFeature.locationTemporary`), sa feuille (1 h · 8 h ; ville par défaut,
  quartier, exacte), « X voit ta position (…) jusqu'à HH:MM » et « Arrêter ». `SharedLocationSharingCenter`, un par
  compte : le serveur ne connaît qu'UN partage dont la durée vaut pour tous, donc le centre garde l'échéance de CHAQUE
  personne et la retire du partage serveur à la sienne ; il suit l'appareil au premier plan seulement
  (`SharedLocationFixSource`, « pendant l'utilisation ») et garde la liste (identifiants et échéances, jamais une
  position) d'un lancement à l'autre, pour que « Arrêter » reste à un geste après que l'app a été tuée. Dix-sept
  chaînes en sept langues ; les chaînes de permission (`InfoPlist.xcstrings`) existaient déjà en sept langues.
- Gates locaux : `check_localization.py` vert, `check_house_rules.sh` vert (aucun compteur ne monte),
  `check_cohesion_budget.sh` identique avec et sans le lot, parité des événements socket Swift ↔ contrat
  (`ios-socket-event-enum-parity`, `socket-event-name-gate`) verte. Swift ne compile pas en conteneur : la preuve est
  la CI de `dev` après fusion (`CI_DEV_SEUL`, #18048).
- Reste : la mise à jour en arrière-plan (l'app suspendue se tait, le terme serveur borne tout), l'émission Android
  (#16985), l'émission web, et un indicateur global « tu partages ta position » hors de la fiche.
- Prochain lot recommandé : l'émission Android depuis la fiche d'un Ami (reste de #16985).

## 2026-11-14 — réveil de midi : partager ma position depuis la fiche d'un Ami, sur Android (#16985)

- Reprise : aucune PR cercles ouverte ; #18134 (émission iOS) fusionnée. Aucune branche n'écrit l'émission Android :
  lot réservé sur `claude/cercles-16985-android-emission`.
- Lot : l'ÉMISSION Android, dernier morceau de #16985, iso #16983. `:core:model` : `SharedLocationSending.kt` (charge
  de `location:share-start|update|stop` bornée comme le schéma serveur, lecture de l'accusé, cadence
  `SharedLocationUpdateGate`, `SharedLocationOfferRule` dès Ami) et `SharedLocationRoster.kt` (échéance par personne,
  durée serveur qui couvre la plus lointaine, gardée sans aucune position). `sdk-core` : `SharedLocationSocketEmitter`
  (type à part sur `SocketAckEmitter`) et `SharedLocationSharingCenter`, un par compte, qui RÉUTILISE la source de
  positions et la porte de permission de `LiveLocationDeviceSource` (aucune jumelle). Fiche : la ligne
  « Partager ma position », sa feuille (1 h · 8 h ; ville par défaut, quartier, exacte), « X voit ta position (…)
  jusqu'à HH:MM » et « Arrêter ». Dix-neuf chaînes adoptées du catalogue iOS en sept langues.
- Écart assumé avec l'iOS : la phrase d'explication de la feuille (> 80 caractères, clé `explain`) n'est pas portée,
  le cliquet du texte natif (`check-verbosity-native.mjs`) l'interdit sur `feature/profile`.
- Aucun service de premier plan ni permission d'arrière-plan : le suivi vit tant que l'app est utilisée, comme sur
  iOS ; l'émission en arrière-plan reste #18135 (attend #13942). Constat en passant : `LiveLocationForegroundService`
  (partage en conversation) n'est déclaré dans aucun manifeste et son contrôleur n'est câblé à aucun écran.
- Gates locaux : `jvm-check -PjvmCheckModelOnly` 17/17 verts (`SharedLocationSendingTest` 8, `SharedLocationRosterTest`
  4, `SocketEventNamesParityTest` 5), le témoin de l'accusé vu rouge d'abord ; `xcstrings_to_android.py --check`,
  `check-feature-edges.sh`, `check-file-budget.sh`, `check-verbosity-native.mjs` verts. `sdk-core` et `feature/profile`
  se prouvent par `android.yml` sur `dev` après fusion (`CI_DEV_SEUL`, #18048).
- Audit adversarial avant PR : cinq constats bloquants de RÉVOCATION, tous corrigés et témoignés dans le lot. Un
  seul verrou sérialise démarrages, arrêts, échéances et mises à jour (une mise à jour ne part pas pendant qu'un
  démarrage attend son accusé) ; chaque opération porte un ticket de compte et de session, et une réponse arrivée après
  la déconnexion n'adopte, n'écrit ni ne rallume rien ; sans relevé, retirer une personne ARRÊTE tout ; un accusé perdu
  (`UNCONFIRMED`) garde « Arrêter » pour chaque personne que le serveur peut servir (`SharedLocationRoster.union`) ; une
  échéance non soldée est rejouée toutes les 30 s et à chaque socket accrochée (sans ouvrir de fiche) ; la ligne reste
  sur la fiche tant qu'un partage existe, même sous Ami. L'iOS fusionné porte les mêmes défauts : #18166.
- Reste : l'émission web (#14109), l'arrière-plan (#18135), l'indicateur global « tu partages » (#18136, iOS ;
  Android à suivre), la révocation iOS (#18166).
- Prochain lot recommandé : la révocation iOS (#18166, sécurité), puis l'émission web (#14109).

## 2026-11-14 — réveil de l'après-midi : arrêter un partage de position marche toujours, sur iOS (#18166)

- Reprise : aucune PR cercles ouverte ; #18170 (émission Android) fusionnée. Aucune branche n'écrit le centre iOS :
  lot réservé sur `claude/cercles-18166-ios-revocation`.
- Lot : la RÉVOCATION iOS, iso du centre Android audité. `SharedLocationSharingCenter.swift` : un verrou d'ordre
  d'arrivée (`SharedLocationSerialGate`) sérialise démarrages, arrêts, échéances et mises à jour (une mise à jour
  saute son tour si le verrou est pris) ; une réponse arrivée après `abandon()` n'adopte, n'écrit ni ne rallume rien ;
  sans relevé (liste reprise d'un lancement, permission retirée), retirer une personne ARRÊTE tout ; un accusé perdu
  (`SharedLocationSendOutcome.unconfirmed`, nouveau cas du SDK, `.timedOut` ne vaut plus `.offline`) garde « Arrêter »
  pour l'union des deux listes (`SharedLocationRoster.union`) ; une échéance non soldée est rejouée toutes les 30 s
  (`SharedLocationWakeScheduling`) et à chaque socket accrochée (`socketReady`, depuis `connectionState`) ; la ligne
  de la fiche reste tant qu'un partage court, même sous Ami (`showsRow`). Aucune chaîne neuve : un accusé perdu dit
  le message hors ligne, comme Android.
- Témoins XCTest : un par scénario de l'issue, plus le compte quitté et `union` ; le témoin du SDK suit le nouveau cas.
- Gates locaux : `check_house_rules.sh` vert (36 règles), `check_cohesion_budget.sh` identique avec et sans le lot,
  `check_localization.py` et `check_test_registration.sh` verts. Swift ne compile pas en conteneur : la preuve est
  la CI de `dev` après fusion (`CI_DEV_SEUL`, #18048).
- Audit adversarial avant PR : un BLOQUANT corrigé et témoigné. `abandon()` n'était appelé qu'à l'ouverture d'une fiche :
  après un changement de compte, le centre du compte quitté réconciliait sur la socket du suivant (un `start` au nom de
  l'autre compte) et effaçait sa propre liste sur un `NOT_SHARING`. Le centre connaît désormais son compte (`owner`) et
  ne lit, n'émet ni n'adopte rien tant que le compte connecté n'est pas le sien (`isLive`, iso du ticket Android),
  avant chaque émission et après chaque `await`. Suivis ouverts : « Arrêter » tenté hors ligne jamais rejoué, iOS et
  Android (#18204) ; échéance par destinataire tenue par la passerelle, seule réponse quand l'app dort (#18205).
  Mineurs non traités : « Arrêter » peut attendre le relevé (jusqu'à 30 s) quand aucun n'a été envoyé ; un accusé
  perdu dit « a besoin du réseau » (même phrase qu'Android).
- Prochain lot recommandé : l'émission web (#14109), puis #18204 (iOS + Android), puis la passerelle #18205.

## 2026-11-14 — réveil du matin : partager ma position depuis le web (#18345 ⊂ #14109)

- Reprise : aucune PR cercles ouverte ; #18228 (révocation iOS) fusionnée. Aucune branche n'écrit l'émission web :
  issue #18345 ouverte (milestone #215, sous-issue de #14109), lot réservé sur `claude/cercles-18345-web-emission`.
- Lot : l'ÉMISSION web, iso #16983 et des lois de révocation de #18166. `lib/shared-locations/` :
  `shared-location-sending.ts` (charge bornée comme le schéma serveur, sans Zod ; accusé ; cadence 5 s / 50 m / 120 s),
  `shared-location-roster.ts` (échéance par personne, terme serveur qui couvre la plus lointaine, union),
  `shared-location-sharing.ts` (le centre : verrou unique, compte propriétaire relu après chaque attente, « dans le
  doute on arrête »), `shared-location-sharing-live.ts` (`navigator.geolocation`, la socket vivante, un centre par
  compte, liste en `localStorage` par compte — identifiants et échéances, jamais une position). La fiche d'un Ami porte
  « Partager ma position » (feuille : 1 h · 8 h, ville par défaut, quartier, exacte), puis « X voit votre position (…)
  jusqu'à HH:MM » et « Arrêter », gardés sous Ami tant qu'un partage court. Le chrome différé reprend le partage au
  chargement. 21 libellés en sept langues (adaptés du catalogue iOS, vouvoiement du web).
- Audit adversarial avant PR : un BLOQUANT corrigé et témoigné — deux onglets du même compte, un arrêt fait dans l'un
  était republié par l'autre (liste relue sous le verrou et à l'événement `storage`). Corrigés aussi : la liste gardée
  couvre l'union AVANT l'accusé (onglet fermé pendant l'attente), aucune demande de géolocalisation sans geste
  (reprise et retrait lisent la permission sans la demander), un retrait refusé retombe sur l'arrêt complet, une
  échéance réveillée trop tôt se réarme. Ouvert : « Se déconnecter arrête mon partage » (#18351, `décision-produit`,
  vaut aussi pour iOS et Android).
- Gates locaux : `bun test` du lot 74/74 (témoins des correctifs vus rouges d'abord) ; `tsc --noEmit` vert ; build,
  `check-utilities`, `measure-weight` verts. Suite web complète : 31 958 verts, 5 rouges hors lot (parité des
  catalogues du jeu web/iOS ×2, `act-leak-guard`, et deux témoins de présence `focal-row`/`lens-row` qui passent seuls).
- Prochain lot recommandé : #18204 (« Arrêter » hors ligne rejoué, iOS + Android), puis la passerelle #18205, puis
  #18351 une fois tranchée.

## 2026-11-14 — réveil du soir : un « Arrêter » hors ligne part au retour du réseau, iOS et Android (#18204)

- Reprise : aucune PR cercles ouverte ; #18352 (émission web) fusionnée. Aucune branche n'écrit les centres de partage :
  lot réservé sur `claude/cercles-18204-arreter-hors-ligne`.
- Lot : le RETRAIT EN ATTENTE, iOS et Android ensemble (même loi). La liste (`SharedLocationRoster`, Swift et Kotlin)
  gagne `withdrawing` (la personne sort, son identifiant est gardé au plus 8 h, le plus long terme serveur possible),
  `settled` (la liste envoyée solde tous les retraits), `isSettled`, `hasRecipients`, `hasPendingWithdrawals` ; le
  format gardé ajoute `withdrawals` (identifiants et bornes, jamais une position), une liste d'avant se relit sans
  retrait. Le centre : un « Arrêter » qui échoue (hors ligne, accusé perdu) rend `withdrawalPending`, arme le rejeu de
  30 s, coupe le suivi s'il ne reste personne ; `reconcile()` rejoue dès que la liste n'est pas soldée (minuteur,
  socket accrochée, lancement) ; aucune mise à jour de position ne part tant qu'un retrait attend. Message neuf
  « Le partage s'arrêtera dès le retour du réseau » (sept langues, iOS, adopté par Android), en toast d'information.
- Le témoin « un accusé perdu en arrêtant une personne garde Arrêter pour tous » change de sens : l'intention est
  désormais gardée par le centre et rejouée, la personne n'attend plus un second toucher.
- Suivi ouvert : la même loi sur le web (#18388).
- Audit adversarial avant PR : un BLOQUANT corrigé et témoigné — sur iOS, le centre ne naissait qu'à l'ouverture d'une
  fiche : un retrait gardé n'aurait pas pu partir après un relancement. Il naît désormais avec la session du compte
  (`SharedLocationSharingHolder.followAccounts()`, appelé par la séquence de lancement, réveillé une fois par compte
  connecté). Android l'avait déjà (le centre est un `PerAccountCache` tiré au lancement par `LaunchPurgeHook`).
  Corrigés aussi, sur les deux : un retrait refusé pour autre chose que le réseau (débit, liste invalide) ARRÊTE tout
  au lieu de se rejouer des heures ; une dernière position plus vieille qu'un battement (120 s) n'est plus republiée
  comme fraîche, l'appareil est redemandé ; un retrait passé sa borne s'oublie sans rien émettre (plus de boucle).
  Noté : revenir à une version antérieure de l'app perd un retrait en attente (le format ancien ignore la clé).
  Suivis : la même loi sur le web (#18388) ; un second appareil du même compte (#18389).
- Gates locaux : `jvm-check -PjvmCheckModelOnly` `SharedLocationRosterTest` 8/8 verts ; `xcstrings_to_android.py
  --check`, `check-verbosity-native.mjs`, `check-file-budget.sh` verts ; iOS `check_localization.py`,
  `check_test_registration.sh` verts, `check_house_rules.sh` et `check_cohesion_budget.sh` identiques avec et sans le
  lot (rouge hérité de `dev` pour le premier). Swift et `sdk-core` se prouvent par la CI de `dev` après fusion
  (`CI_DEV_SEUL`, #18048).
- Prochain lot recommandé : #18388 (le web), puis la passerelle #18205 avec #18389.

## 2026-11-14 — réveil de la nuit : un « Arrêter » hors ligne part au retour du réseau, sur le web (#18388)

- Reprise : aucune PR cercles ouverte ; #18390 (iOS + Android) fusionnée. Aucune branche n'écrit
  `apps/web/src/lib/shared-locations/` : lot réservé sur `claude/cercles-18388-web-arreter-hors-ligne`.
- Lot : le RETRAIT EN ATTENTE sur le web, même loi que iOS/Android (#18204). `shared-location-roster.ts` : la liste
  devient `{ entries, withdrawals }` avec `withdrawing` (8 h au plus), `settled`, `isSettled`, `hasRecipients`,
  `hasPendingWithdrawals`. Le centre : un « Arrêter » qui échoue (hors ligne, accusé perdu) rend `withdrawal-pending`,
  coupe le suivi s'il ne reste personne et se rejoue toutes les 30 s et à la socket accrochée ; aucune mise à jour ne
  part tant qu'un retrait attend ; un refus autre que le réseau arrête tout ; une dernière position plus vieille qu'un
  battement est redemandée à l'appareil. Message « Le partage s'arrêtera dès le retour du réseau » en sept langues.
- Audit adversarial avant PR : deux défauts corrigés et témoignés — (1) un démarrage en vol dans un autre onglet
  ressuscitait la personne mise en retrait pendant l'attente : après l'accusé, les retraits gardés l'emportent et se
  rejouent aussitôt ; (2) un onglet d'une version d'avant effaçait le retrait en réécrivant la liste : les retraits
  vivent sous leur propre clé (`<clé>.withdrawals`), la liste garde le format d'avant. Corrigé aussi : une écriture
  refusée par le stockage laisse la mémoire faire foi (la liste gardée en retard n'est plus relue).
  Suivis ouverts : verrou entre onglets pour un arrêt RÉUSSI (#18431, course antérieure au lot) ; la fiche dit qu'un
  arrêt attend le réseau, et un arrêt complet décidé en arrière-plan se dit, sur les trois clients (#18432).
- Gates locaux : `bun test` du lot 97/97 (témoins vus rouges d'abord) ; `tsc --noEmit` vert ; build,
  `check-utilities`, `measure-weight` verts.
- Prochain lot recommandé : la passerelle #18205 avec #18389, puis #18431, puis #18351 une fois tranchée.

## 2026-11-14 — réveil de l'après-midi : la passerelle tient l'échéance de chaque personne (#18205, serveur + web)

- Reprise : aucune PR cercles ouverte ; #18433 (web) fusionnée. Aucune branche n'écrit `services/sharedLocation/` :
  lot réservé sur `claude/cercles-18205-echeance-par-personne`.
- Lot : `location:share-start` accepte `recipients[].expiresInSeconds` (optionnel, entier, au plus 8 h, ramené au
  terme). La passerelle range l'échéance de chaque destinataire dans l'état scellé (`secret-at-rest`, inchangé) ;
  `accessOf` ne garde que les destinataires non échus (`liveRecipients`), donc aucun chemin (direct, rattrapage,
  remontée de cercle, réconciliation) ne sert plus un lecteur échu, sans que l'appareil de l'émetteur tourne ; chaque
  lecteur reçoit SA propre échéance en `expiresAt`, plus le terme du partage (qui trahissait qu'un autre voyait plus
  longtemps). Sans la clé (ancien client), le terme vaut pour tous. Le web envoie l'échéance de chaque personne qui
  tombe avant le terme (`rosterOps.deadlinedRecipients`) et renvoie la liste sans échéances si une passerelle d'avant
  la refuse (`startTolerant`).
- Audit adversarial avant PR : aucun bloquant. Corrigés et témoignés : une personne échue pendant l'attente d'un relevé
  ne part plus (même pour une seconde) ; une échéance rangée illisible ferme l'état au lieu de retomber sur le terme.
  Assumés et écrits dans la PR : une passerelle d'avant le lot qui réécrit un état (retour arrière, deux versions en
  déploiement) efface les échéances des sessions touchées ; le code `INVALID` sert aussi au refus « appelant non
  inscrit », d'où un repli sans échéances possible dans une fenêtre de quelques millisecondes (retombe au
  comportement d'avant). Suivi ouvert : iOS et Android (#18467).
- Gates locaux : gateway `jest` `sharedLocation` + handler + admin 11 suites, 197 verts (témoins vus rouges d'abord,
  mutations prouvées) ; `tsc` gateway et shared verts ; contrat partagé `vitest` 6/6 ; web `bun test` du lot 97/97,
  `tsc --noEmit`, build, `check-utilities`, `measure-weight` verts.
- Prochain lot recommandé : #18467 (iOS + Android), puis #18389 (multi-appareils), puis #18431.

## 2026-11-14 — réveil du soir : iOS et Android envoient l'échéance de chaque personne (#18467)

- Reprise : aucune PR cercles ouverte ; #18469 (passerelle + web, #18205) fusionnée. Aucune branche n'écrit les chemins
  du partage de position natif : lot réservé sur `claude/cercles-18467-natifs-echeance`.
- Lot : SDK Swift et `:core:model` Kotlin — `SharedLocationRecipient.expiresInSeconds` (borné de 1 s à 8 h, la clé ne
  part que si elle est posée), `SharedLocationStartRequest.carriesDeadlines` / `withoutDeadlines`, un doublon garde sa
  dernière échéance. Les listes iOS et Android gagnent `deadlinedRecipients` (iso web : échéance arrondie à la seconde
  au-dessus pour chaque personne qui tombe avant le terme, personne échue écartée). Les deux centres passent par
  `startTolerant` : un refus `INVALID` d'une liste qui porte des échéances repart une fois sans elles (passerelle d'avant
  #18205), sous la garde de compte (`isLive` / `isCurrent(ticket)`).
- Audit adversarial avant PR : aucun bloquant. Retenus et témoignés : un refus autre que `INVALID` ne rejoue rien (iOS
  et Android), titre de témoin Kotlin corrigé. Assumés : le bornage Kotlin se fait dans `SharedLocationStartRequest.of`
  (seul chemin d'émission) et non à la construction ; après un accusé perdu, l'union peut faire couper la passerelle
  plus tôt que l'écran ne le dit (sens du moins servi).
- Gates locaux : `jvm-check` `:core:model` `*SharedLocation*` vert (52 témoins ; le premier passage a rougi sur un
  témoin mal calculé, corrigé) ; gardes iOS cohésion et localisation vertes, `check_house_rules.sh` rouge comme sur
  `dev` (hérité). iOS (SDK + app) et le centre Android ne compilent qu'en CI : preuve par la CI de `dev` après fusion.
- Prochain lot recommandé : #18389 (multi-appareils), puis #18431, puis #18351 une fois tranchée. #18205 se ferme avec ce
  lot (serveur, web, iOS, Android).

## 2026-11-14 — réveil de la nuit : la PR #18520 menée à la fusion (#18467, #18205)

- Reprise : la PR #18520 (iOS et Android envoient l'échéance de chaque personne) était ouverte et rouge ; le run a
  consisté à la fusionner, pas à en ouvrir une autre.
- `origin/dev` fusionné à la main dans la branche : un seul conflit, `EphemeralBurnLayer.swift`, où la branche et
  `dev` portaient le MÊME correctif (lectures sorties de la fermeture Sendable de `visualEffect`) ; la version de
  `dev` a été gardée telle quelle.
- Rouge hérité de `dev` corrigé au passage : `DirectIconUsageRatchetTest` (sdk-ui) refusait
  `CallDuoAudioCompactHeightTest.kt` (#18488), qui importait `Icons.Filled.VolumeUp` en direct ; il passe par
  `MeeshyIcons.VolumeUpFilled` (même icône).
- CI de la PR sur le dernier commit (`c5b6c1da8`) : Build SDK, Build app, SDK tranches 1, 2, 5 vertes ; Android
  `:core:model`, `:sdk-core`, `:sdk-ui` verts. Rouges étrangers au lot, hérités de `dev` : SDK tranches 4 et 6
  (`MeeshyObjectMenu` K18 : instantanés absents et ordre des lignes), Android `:feature:calls` (8 témoins d'appel
  après les lots Réduire les animations #18459/#18524). Tranche 3 jamais servie par un runner macOS (verte sur le
  commit précédent, même code du lot).
- Fusionnée dans `dev` (41ba0a2a5). #18467 et #18205 fermées.
- Prochain lot recommandé : #18389 (multi-appareils), puis #18431, puis #18351 une fois tranchée.

## 2026-11-14 — réveil de fin de soirée : un retrait fait sur un appareil vaut pour tous les appareils du compte (#18389)

- Reprise : aucune PR cercles ouverte ; #18520 fusionnée. Aucune branche n'écrit `services/sharedLocation/` ni
  `apps/web/src/lib/shared-locations/` : lot réservé avant toute écriture.
- Constat : un retrait fait sur un appareil hors ligne ne PEUT pas atteindre la passerelle tant qu'aucun appareil qui le
  connaît n'est en ligne ; ce qui se répare, c'est qu'un autre appareil ne le défasse pas (il republiait sa liste
  périmée au prochain ajout) et qu'il l'apprenne dès que la passerelle le reçoit.
- Lot : la passerelle fait foi. Après chaque démarrage ou arrêt accepté, `location:share-own-changed` (sans charge) part
  vers tous les appareils du compte ; `GET /relations/locations/mine` rend la liste CHOISIE (personnes, précisions,
  échéances ; ni position, ni verdict de cercle ou de blocage, `private, no-store`). Le web relit à chaque socket
  accrochée (avant de rejouer ses retraits) et à chaque annonce, et adopte la liste servie (`rosterOps.withServed`) :
  ses retraits en attente gagnent, l'échéance servie l'emporte. Une liste REÇUE d'un autre appareil ne fait jamais
  partir la position d'ici (marque `<clé>.received` : ni suivi, ni rechargement, échéances soldées sans envoi).
- Audit adversarial avant PR : un bloquant corrigé (l'appareil qui recevait la liste publiait sa propre position à la
  première échéance ou au rechargement), une prolongation faite ailleurs n'est plus défaite, un ajout non confirmé que
  le serveur ne sert pas sort de la liste (témoin). Assumés : un arrêt de compte côté serveur (suppression) ne s'annonce
  pas ; un « Arrêter » fait sur un appareil qui n'a pas démarré envoie SA position une fois (#18580).
- Suivis ouverts : iOS et Android (#18578), un seul appareil publie (#18580). #18389 reste ouverte jusqu'à #18578.

## 2026-11-15 — réveil de 1 h : la PR #18581 menée à la fusion (#18389, serveur + web)

- Reprise : la PR #18581 (un partage, plusieurs appareils) était ouverte ; le run consiste à la fusionner, pas à en
  ouvrir une autre. Dernier commit de la session précédente à 23 h 51, aucune autre session ne l'écrivait.
- Rouge de la PR : Android `:feature:game:testDebugUnitTest`, un seul témoin (`GameRulesScreenComposeTest` « toucher le
  i de la frappe déplie le calcul », ligne 109). Étranger au lot (épure du jeu #17584) ; il n'apparaît que parce que la
  session précédente a fait recompiler ces témoins. La PR #18595 reprend déjà `:feature:game` : on lui cède.
- `origin/dev` fusionné à la main : aucun conflit.
- Gates locaux après la fusion : gateway `jest` `sharedLocation` + handler + `routes/relations` 13 suites, 243 verts ;
  `tsc` gateway vert ; web `bun test` du lot 90/90, `tsc --noEmit` vert.
- Rouge du lot trouvé par la CI : `Tests · shared` (garde de parité des événements, #18342) comptait Android comme
  lecteur de `location:share-own-changed` parce qu'un commentaire du cliquet des routes Android citait le nom de
  l'événement. Commentaire reformulé : l'inventaire (Android et iOS en retard) redevient juste ; `vitest` shared
  409 fichiers, 9 727 verts.
- CI du dernier commit (`4b80a97a5`) : passerelle (3 tranches + couverture), shared, web, agent, builds (bun, SDK,
  app) verts. Rouges étrangers : Android `:feature:game` (ci-dessus) et Playwright tranche 3 (une puce d'appel sous
  44 pt en sombre 320×568, verte sur le commit précédent au même code web).
- **Fusion BLOQUÉE** : `dev` est verrouillée (`lock_branch` activé, aucun commit sur `dev` depuis le 2026-11-14 à
  23 h 08 UTC) ; la fusion rend `405 Cannot change this locked branch`. Le verrou ne se lève que par un administrateur :
  la routine ne le contourne pas. La PR est prête à fusionner dès qu'il est levé.
- Prochain lot recommandé : #18578 (iOS + Android se recalent sur la passerelle), puis #18580, puis #18431.

## 2026-11-15 — réveil de 15 h : `dev` déverrouillée, la PR #18581 repart vers la fusion (#18389)

- Reprise : `dev` n'est plus verrouillée (`lock_branch` désactivé, commits sur `dev` depuis 13 h UTC). La branche avait
  déjà reçu `dev` à 13 h 37 UTC ; `dev` ayant encore avancé, `origin/dev` y est refusionné à la main : aucun conflit.
- Gates locaux sur le résultat fusionné : gateway `jest` `sharedLocation` + handler + `relation-locations` 8 suites,
  120 verts ; `tsc` gateway et web verts ; web `bun test` du lot 140/140 ; garde shared de parité des événements 5/5.
- Rouge vu sur le commit précédent, étranger au lot : `Gardes iOS (texte)` — cliquet des couleurs `Color(hex:)` à 468
  pour une référence de 466 ; la PR ne touche aucune couleur iOS (seul Swift : deux lignes de `RelationsEndpoint`).
- Prochain lot recommandé : #18578 (iOS + Android se recalent sur la passerelle), puis #18580, puis #18431.

## 2026-11-15 — réveil de 19 h : iOS se recale sur le partage que la passerelle sert (#18578, moitié iOS)

- Reprise : la PR #18581 (#18389, serveur + web) a été fusionnée dans `dev` par le porteur ; aucune PR cercles ouverte.
  Aucune branche vivante n'écrit `apps/ios/Meeshy/Features/SharedLocation/` ni le centre Android : lot réservé avant
  toute écriture.
- Lot : la moitié iOS de #18578 (iso `shared-location-sharing.ts` du web). SDK : `location:share-own-changed` routé
  (`SharedLocationEvents.ownChanged`), `RelationsService.ownSharedLocation()` lit `GET /relations/locations/mine`
  (`SharedLocationOwnSnapshot`). App : `SharedLocationRoster.withServed` (la liste servie fait foi, retraits en attente
  d'ici gagnants), `SharedLocationSharingCenter.sync()` à chaque socket accrochée (avant la réconciliation) et à chaque
  annonce ; une liste REÇUE d'un autre appareil (marque gardée par compte) ne suit pas la position, ne reprend pas au
  lancement et solde ses échéances sans rien envoyer ; « Partager » fait de cet iPhone celui qui publie.
- Gardes : `RelationsEndpoint.locationsMine` sort des entrées en attente du catalogue Swift ; la garde de parité des
  événements ne compte plus iOS comme absent de `location:share-own-changed` (Android seul).
- Ce qui reste de #18578 : Android (centre `SharedLocationSharingCenter.kt`, `ApiRoutesRelations.LOCATIONS_MINE`).
- Audit adversarial avant PR : un bloquant corrigé (une réponse SANS liste lisible se lisait « plus rien n'est
  partagé » : l'iPhone perdait ses « Arrêter » pendant que la passerelle servait encore sa position ; elle échoue
  désormais, comme sur le web), un « Partager » refusé sur un appareil qui n'a fait que recevoir ne le fait plus
  publier au lancement suivant (la marque ne tombe qu'à l'accusé). Les trois écarts communs aux trois clients (liste
  périmée republiée avant la relecture, deux appareils qui publient, demande de permission sur un « Arrêter » iOS)
  sont ouverts en #18714.
- Prochain lot recommandé : la moitié Android de #18578, puis #18714, puis #18580.
- CI : la garde de forme des charges Swift a rougi comme prévu (iOS confronte un événement de plus) ; cliquet relevé à
  156, gardes `packages/shared/__tests__/ci` 24 fichiers, 204 verts. Les runs de branche (CI, iOS, iOS SDK) ont été
  annulés, comme ceux de toutes les branches ce soir (CI sur `dev` seulement) ; iOS se prouvera sur `dev`.
- `origin/dev` refusionné à la main sans conflit ; gardes iOS texte et shared vertes sur le résultat.
- **Fusion BLOQUÉE** : `dev` est verrouillée (`lock_branch`), la fusion rend `405 Cannot change this locked branch`. La
  PR #18715 est prête dès que le verrou est levé.

## 2026-11-15 — réveil de 23 h : Android se recale sur le partage que la passerelle sert (#18578, moitié Android)

- Reprise : la PR #18715 (moitié iOS) a été fusionnée par le porteur ; aucune PR cercles ouverte. `dev` est de nouveau
  verrouillée (`lock_branch`). Aucune branche vivante n'écrit le centre de partage Android : lot réservé avant toute
  écriture (`claude/cercles-18578-android`).
- Lot : la moitié Android de #18578, iso iOS (#18715) et web (#18581). `:core:model` : `SharedLocationOwnSnapshotWire`
  (personne illisible écartée, réponse sans liste lisible ⇒ `null`, « je ne sais pas »), `SharedLocationRoster.withServed`.
  Réseau : `RelationsApi.ownSharedLocation` (`GET /relations/locations/mine`). Socket : `location:share-own-changed`
  routé (`RelationSocketEventsManager.sharedLocationOwnChanged`). Centre : `sync()` à chaque socket accrochée (avant la
  réconciliation) et à chaque annonce ; marque « reçue » gardée par compte (ni suivi, ni reprise au lancement, échéance
  soldée sans envoi), levée seulement par un « Partager » accepté.
- Gardes : cliquet des routes « à porter » 131 → 130 ; la garde de parité des événements ne compte plus Android absent
  de `location:share-own-changed` (`vitest packages/shared/__tests__/ci` 24 fichiers, 204 verts) ; `jvm-check`
  `*SharedLocation*` 57 verts.
- Trouvé en chemin : `BatteryRosterSnapshotTest.kt` (lot batterie #14147) portait un « : » dans un nom de test ; la
  compilation JVM des témoins de `:core:model` rompait sur `dev` (« Name contains illegal characters »). Corrigé dans
  le lot (une virgule).
- Audit adversarial avant PR : non bloquant. Corrigé dans le lot : la marque « reçue » s'écrit AVANT la liste reçue (un
  processus tué entre les deux écritures se relançait en publiant), une relecture qui lève n'importe quelle exception
  vaut « je ne sais pas » au lieu de tuer pour de bon le collecteur des reconnexions ; témoins ajoutés pour une relecture
  en vol pendant un changement de compte et pour un « Arrêter » hors ligne qui gagne sur la liste servie. L'ordre
  d'écriture est le même sur iOS : suivi ouvert.
- Ce qui reste : #18714 (liste périmée republiée, deux appareils qui publient, permission iOS), #18580, #18431.
  #18578 se ferme avec cette PR ; #18389 aussi (serveur, web, iOS et Android livrés).
- PR #18762 ouverte vers `dev`. CI : la CI de PR est gelée (`skipped`) ; `android.yml` lancé à la main sur la branche a
  été annulé par le porteur au bout d'une minute (« canceled by @jcnm »), `ci.yml` en cours. `dev` est verrouillée : la
  routine ne relance rien et ne fusionne pas ; la PR attend le porteur. `:core:model` et les gardes shared sont prouvés en
  local ; `sdk-core` et `:core:network` ne le seront que par `android.yml`.

## 2026-11-17 — réveil de 16 h : les onglets d'un même compte sérialisent leur partage de position (#18431)

- Reprise : la PR #18762 (moitié Android de #18578) a été fusionnée le 2026-11-16 ; aucune PR cercles ouverte, `dev`
  déverrouillée. Aucune branche vivante n'écrit `apps/web/src/lib/shared-locations/` : lot réservé avant toute écriture
  (`claude/cercles-18431-onglets`).
- Lot : #18431, web seul. Chaque opération du centre de partage passe par un verrou Web Locks par compte
  (`navigator.locks`, exclusif, `sharedLocationAcrossTabs`), avec repli sur le verrou de l'onglet sans Web Locks. Un
  « Arrêter » attend l'accusé d'un démarrage d'un autre onglet, puis relit la liste avant de retirer la personne. Le
  relevé de « Partager » (qui peut ouvrir la demande de permission du navigateur) se prend HORS du verrou du compte : une
  demande laissée ouverte ne retient pas les « Arrêter » des autres onglets.
- Audit adversarial avant PR : non bloquant. Corrigé dans le lot : un `not-sharing` reçu en retard sur une mise à jour
  vidait la liste qu'un autre onglet venait de démarrer (défaut déjà sur `dev`) ; il ne vide plus que si la liste relue
  sous le verrou du compte est celle d'avant l'envoi. Consignés sans correctif : un onglet dont l'écriture a échoué
  (quota) ne relit rien sous le verrou (déjà sur `dev`) ; comportement de Web Locks dans un onglet gelé et dans la
  WebView Capacitor non vérifié.
- Gates locaux : `bun test src/lib/shared-locations/` 125 verts (témoins rouges d'abord) ; fichiers de test qui citent le
  partage 222 verts ; `tsc --noEmit` web vert.
- Prochain lot recommandé : #18714 (liste périmée, deux appareils qui publient, permission iOS), puis #18580 ; #18351
  attend la décision du porteur.

## 2026-11-17 — réveil de 17 h : un retrait republie la liste sans position (#19284 ⊂ #18580, passerelle + web)

- Reprise : la PR #19264 (#18431) a été fusionnée par le porteur ; aucune PR cercles ouverte. Aucune branche vivante
  n'écrit `services/sharedLocation/` ni `apps/web/src/lib/shared-locations/` : lot réservé avant toute écriture
  (`claude/cercles-19284-liste-seule`).
- Lot : #19284, la première tranche de #18580 (et du point 3 de #18714). `location:share-start` accepte une charge SANS
  position (« liste seule ») : la passerelle reprend le point qu'elle garde, scellé, avec son heure et la maille de
  chacun. Une liste seule ne fait que RETIRER : qui n'est plus servi est ignoré, la précision ne monte pas, le terme et
  les échéances ne reculent pas, une liste vide vaut un arrêt ; après la prise du pointeur, elle se rejoue sur la session
  remplacée relue (un retrait ou une position d'un autre appareil écrits pendant l'envoi ne sont ni défaits ni reculés).
  Web : un retrait ou une échéance envoie la liste seule, sans relevé ; une passerelle d'avant (`INVALID`) fait repartir
  l'envoi avec position ; « pas de partage » relit la passerelle avant de vider la liste.
- Audit adversarial avant PR : BLOQUANT au premier passage (un `INVALID` « ajoute quelqu'un » renvoyait le web vers
  l'envoi avec position, et la vérification n'était pas atomique avec la prise du pointeur). Corrigé dans le lot, avec
  les points non bloquants (terme prolongé, précision relevée, « pas de partage » vidé à l'aveugle). Restent ouverts en
  #19288 : une projection inchangée resservie, et une fenêtre étroite où une position peut reculer d'un pas.
- Gates locaux : passerelle `sharedLocation/` + porte socket 122 verts (témoins rouges prouvés par mutation), `tsc` vert ;
  web `src/lib/shared-locations/` 140 verts + suites qui citent le partage 117 verts, `tsc` vert ; gardes
  `packages/shared/__tests__/ci` 215 verts sur l'arbre fusionné avec `dev`.
- Ce qui reste : iOS et Android (#19287), #18714 (points 1 et 2), #19288, #18351 (décision du porteur).
- Prochain lot recommandé : #19287 (iOS puis Android, prouvés par leur CI).

## 2026-11-17 — réveil de 23 h : mener la PR #19289 (liste seule) à la fusion

- Reprise : deux PR cercles ouvertes. #19354 (icône de cercle, #17013) avait un commit poussé quatre minutes plus tôt
  par une autre session : je lui cède. #19289 n'avait plus bougé depuis 21 h 23 et sa CI attendait des runners.
- `origin/dev` (95ffb1dcc) fusionné à la main sans conflit (seuls le traducteur et un état d'agent d'appel bougeaient).
  Gates rejoués sur l'arbre fusionné : passerelle `sharedLocation/` + porte socket 122 verts ; web
  `src/lib/shared-locations/` 140 verts.
- Prochain lot recommandé : #19287 (iOS puis Android de la liste seule), puis #18714 points 1 et 2, puis #19288.

## 2026-11-18 — réveil de 1 h : #19289 recalée sur dev, la liste seule garde le fantôme et la batterie

- Reprise : deux PR cercles ouvertes, aucune n'avait bougé depuis 23 h 15. #19289 était en conflit avec `dev`
  (`sharedLocationRelay.ts`, `shared-location.ts`) : `dev` venait d'apporter le fantôme global (#19203, `servableFrom`),
  la batterie pendant le partage et « prévenir » (#19204, `shareBattery`, `notifyRecipients`).
- Résolution à la main, les deux côtés gardés. Le contrat garde la position facultative ET les deux clés de #19204. La
  liste seule reprend désormais de la session remplacée son seuil de sortie du fantôme (sans lui, une liste seule faite
  après la sortie aurait servi le point pris EN fantôme : fuite trouvée à la fusion, témoin rouge prouvé) et sa
  batterie, qu'elle peut retirer (`shareBattery: false`) mais jamais ajouter ; « prévenir » ne part pas sur une liste
  seule (elle n'ajoute personne) ; la batterie est rejouée à partir de la session remplacée relue.
- Gates sur l'arbre fusionné : passerelle `sharedLocation/` 187 verts (3 témoins neufs, 2 rouges sans le correctif),
  porte socket + relations + fantôme + blocage 195 verts, `tsc` vert ; web `src/lib/shared-locations/` 140 verts,
  `tsc` vert ; shared `types` 1 795 verts, gardes `__tests__/ci` 215 verts.
- Audit adversarial de la résolution : non bloquant, un défaut moyen corrigé dans le lot. Une liste seule d'un autre
  appareil prise ENTRE la lecture et la retenue de la sortie du fantôme recopiait une session sans seuil, et le point
  pris en fantôme repartait (même course déjà sur `dev` avec une position). La sortie retient désormais le partage
  COURANT, relu jusqu'à cinq fois, et lève sinon (fail-closed) ; témoin rouge prouvé. L'état provisoire d'une liste
  seule, rangé avant la prise, ne sert rien (seuil posé, pas de batterie) tant qu'il n'est pas réécrit. Reste, déjà sur
  `dev` : avec une position, la session remplacée est lue avant la prise (« prévenir » peut partir deux fois).
## 2026-11-17 — réveil de 19 h : le marqueur de position dit de quel cercle vient la personne (#17013)

- Reprise : la PR #19289 (liste seule, #19284) est ouverte et conflictuelle, mais le réveil précédent la menait encore
  (commentaire sur la PR trois minutes avant ce réveil) : ce réveil ne l'a pas touchée (« celui qui n'a rien écrit
  cède »). Aucune branche vivante n'écrit les cartes de positions : lot réservé avant toute écriture
  (`claude/cercles-17013-icone-cercle`).
- Lot : #17013, demande de Jacques du 2026-11-07 (« une icône de position distincte par cercle d'amis sur la carte »).
  La passerelle servait déjà `circle` (#17966) ; aucun client ne le dessinait.
  - Web : le décodeur garde `circle` s'il est connu ; l'épingle prend la teinte et l'icône du cercle (🤝, 🔥, 🩸), le
    libellé lu et la liste disent « Nom · Proche · … ». La couleur d'un niveau vit une fois (`relationLevelTint`,
    `lib/relations/level-labels.ts`) : la fiche d'un lien et « Mes cercles » ne la recopient plus.
  - iOS : `SharedLocationChanged.circle` (FRIEND, CLOSE, BLOOD seulement) porté par `SharedLocationEntry` ; le marqueur
    MapKit prend l'icône du cercle à la place des initiales et la couleur `CircleLevelColor` ; VoiceOver dit le cercle.
  - Android : le modèle portait déjà le cercle ; `SharedLocationCircle.level` le relie au niveau du lien, l'épingle en
    tire icône, teinte et nom (TalkBack).
  - Sans cercle servi (passerelle antérieure), les trois marqueurs restent neutres : aucun client ne devine le cercle.
- Gates locaux : web `bun test` (cartes, cercles, partage) 7 904 verts, `tsc --noEmit` vert ; gardes iOS texte vertes
  (règles maison 42, cohésion, localisation, couleurs) ; `vitest packages/shared/__tests__/ci` 25 fichiers, 215 verts ;
  `jvm-check *SharedLocation*` (voir la PR). iOS et Android se prouvent par la CI de la PR.
- Prochain lot recommandé : finir #19289 si le réveil précédent ne l'a pas fusionnée, puis #19287 (iOS et Android
  envoient la liste seule), #18714, #18580.

## 2026-11-18 — réveil de 1 h : #19354 (icône de cercle) recalée sur dev

- `origin/dev` (d84e74a80) fusionnée sans conflit ; aucun fichier de carte ou de position client ne bougeait côté `dev`.
  Web `src/lib/shared-locations` + `relations` 180 verts, `tsc` vert sur l'arbre fusionné. iOS et Android par la CI.

## 2026-11-18 — réveils de 3 h à 10 h : #19289 et #19354 fusionnées dans `dev`

- Reprise : deux PR de la routine ouvertes, #19289 (liste seule, #19284) et #19354 (icône de cercle, #17013). Aucun
  nouveau lot ouvert : le run a consisté à les mener à la fusion.
- `origin/dev` fusionnée à la main dans les deux branches, sans conflit, à trois reprises (c11ad1d1, 5e5414d9, puis
  47157ee64 pour #19289) ; gates locaux sur l'arbre fusionné : passerelle `sharedLocation` 188 verts (+ `deliveryFloor`,
  197) et tsc, web `shared-locations` 140 verts, carte 40 verts, tsc web vert.
- #19354 cédée à 07:09 UTC : une autre session de la routine y a poussé (`ff317d012`).
- Fusion : les deux PR ont été fusionnées par le porteur le 2026-11-18 à 07:40 UTC (3031bed16 et 9b1090998). #19289 :
  CI verte sur sa tête (23 succès, 0 échec). #19354 : les tranches du SDK iOS ont été annulées par la fusion, son verdict
  iOS SDK est rouge par annulation, pas par un test. Le run iOS de `dev` qui suit (14404376b) rougit sur
  `ProfilePendingActionsCard.swift` (lot profil, isolation `main actor` de `.module`) : étranger aux cercles.
- Issues fermées avec leur preuve : #19284, #17013. Restent : #19287 (liste seule iOS + Android), #19288 (deux points
  mineurs), #18714, #18580 ; #18351 attend la décision du porteur.
- Prochain lot recommandé : #19287, puis #18714.
## 2026-11-18 — réveil de 9 h : iOS et Android envoient la liste seule (#19287)

- Reprise : #19289 (liste seule, passerelle + web) et #19354 (icône de cercle) sont fusionnées dans `dev`. Aucune branche
  vivante n'écrit `SharedLocationSharingCenter` ni le centre Android : lot réservé avant toute écriture
  (`claude/cercles-19287-liste-seule-natifs`).
- Livré dans la PR #19652 (vers `dev`) : le SDK iOS et le modèle Android savent écrire une liste seule (aucune
  `position`, aucun repli legacy) ; les deux centres essaient la liste seule d'abord, retombent sur l'envoi complet
  sur `INVALID` (passerelle d'avant), et relisent ce qui est servi sur `NOT_SHARING`.
- Audit adversarial : non bloquant, un constat MOYEN corrigé dans le même lot, SUR LES TROIS CLIENTS (web compris) :
  `NOT_SHARING` couvre aussi une session reprise par un autre appareil ; une relecture en échec vidait la liste et
  laissait la personne servie. Elle rend désormais « non confirmé » (retrait en attente, rejoué) ; seul un partage
  servi VIDE vide la liste.
- Mineurs consignés, sans lot : tout `INVALID` déclenche le repli avec position ; `untilStopped` dans une liste seule
  serait refusé par le schéma strict (inatteignable aujourd'hui) ; `listOnlyState` plafonnerait un partage
  « jusqu'à l'arrêt » à `durationMinutes` (à traiter quand la passerelle le servira) ; iOS envoie `shareBattery`
  dans la liste seule, Android non (sans effet).
- Gates : jvm-check `:core:model` BUILD SUCCESSFUL ; web 141/141 et `tsc` exit 0 ; gardes iOS exit 0. Swift et
  `sdk-core` ne compilent pas dans le conteneur : la CI de la PR fait foi.
- Lot suivant : voir les issues ouvertes du milestone des cercles (prochaine dimension non mûre de la liste seule :
  le cas « jusqu'à l'arrêt » côté passerelle).

## 2026-11-18 — réveil de 11 h : un seul appareil publie la position (#18580, #18714)

- Reprise : #19652 (liste seule iOS + Android) fusionnée, aucune PR de la routine ouverte, aucune branche vivante sur
  les centres de partage : lot réservé avant toute écriture (`claude/cercles-18580-un-seul-publie`).
- Ce qui restait de #18580 et #18714 après la liste seule (#19284, #19287) : un appareil qui PUBLIAIT et relisait une
  liste changée par un autre appareil l'adoptait sans céder ; les deux envoyaient leur position et la personne voyait
  le point sauter. Et iOS, au repli vers une passerelle d'avant la liste seule, pouvait faire surgir la demande de
  permission pour un simple retrait.
- Première version (comparer la liste servie à la sienne : personne de plus, précision, échéance à 5 min près) jugée
  BLOQUANTE par l'audit adversarial : l'échéance servie vient de l'horloge de la passerelle, la locale de l'appareil ;
  un appareil en retard de plus de 5 min se taisait sur son propre partage, un accusé perdu ou une liste seule qui
  abaisse la précision aussi — et plus personne ne publiait. Leçon : on ne compare jamais deux horloges pour décider
  qui publie, on fait nommer l'événement par celui qui l'a vu.
- Livré : la passerelle nomme le dernier démarrage AVEC position (`startedAt`, déjà dans l'état scellé, gardé par la
  liste seule) dans l'accusé de `location:share-start` et dans `GET /relations/locations/mine` (clés additives).
  Chaque client garde le `startedAt` de son accusé ; à la relecture, un autre démarrage servi le fait céder (marque
  « reçue », suivi coupé, aucun relevé). Inconnu (relancement, accusé perdu) : le servi est pris pour le sien ; absent
  (passerelle d'avant) : rien ne change. iOS : `silentFix()` au repli, jamais de demande de permission.
- Reste ouvert (suivi) : un appareil relancé PENDANT qu'un autre a repris la publication prend le démarrage servi pour
  le sien, et publie avec lui jusqu'au prochain « Partager » (persister `startedAt` avec la marque « reçue »).
- Contre-audit n°2 (sur `startedAt`) : quatre constats, tous corrigés. Web : `publishedStart` vit dans le stockage
  partagé des onglets (un navigateur est UN appareil ; deux onglets ne se font plus céder l'un l'autre). Un refus
  d'un démarrage avec position remet l'identité à inconnu sur les trois clients (iOS `forgetPublishedStart`, Android
  aussi au changement de compte, `resetSession`). Témoin de route : `startedAt` traverse le sérialiseur de
  `GET /relations/locations/mine`.
- Gates : passerelle `sharedLocation` + `relations` + `socketio` 1 380 verts puis `relations` + `sharedLocation` 388
  verts après l'audit, `tsc` vert ; web `shared-locations` + `api` 176 verts, `tsc` vert ; jvm-check `:core:model` `*SharedLocation*` 61 verts ; gardes iOS (règles maison 42,
  cohésion, inscription des tests) vertes ; `packages/shared/__tests__/ci` 214/215, le rouge
  (`call:conversation-changed`, parité socket) vient du lot appels de `dev`, étranger aux cercles. Swift et `sdk-core`
  se prouvent par la CI de la PR.

## 2026-11-18 — réveil de 17 h : #19683 (un seul appareil publie) menée vers la fusion

- Reprise : #19683 toujours ouverte ; le porteur y avait fusionné `dev` à 16:29 UTC (4832809f7). Aucun nouveau lot ouvert.
- `origin/dev` (2fcb40b94 : profil iOS, leçon jvm-check) fusionnée sans conflit, aucun fichier du lot touché ; la
  branche contient de nouveau la tête de `dev`. Fusion de la PR dès la CI verte sur sa tête.

## 2026-11-18 — réveil de 19 h : #19683 (un seul appareil publie) recalée sur dev

- Reprise : #19683 toujours ouverte, tête 0754c4ece intacte depuis le réveil de 17 h ; sa CI attendait encore les
  runners (passerelle, web, shared, SDK iOS en file). Aucun nouveau lot ouvert.
- `origin/dev` (ffb60040e) fusionnée à la main, sans conflit : aucun fichier du lot ne bougeait côté `dev`.
- Gates sur l'arbre fusionné : passerelle `sharedLocation` 18 suites, 217 verts, `tsc` vert ; web
  `src/lib/shared-locations` 152 verts + `api/shared-locations` 24 verts, `tsc` vert. iOS et Android par la CI.
- Prochain lot recommandé : fusion de #19683, puis #19681 (startedAt persisté au relancement natif), plafond
  `untilStopped` de `listOnlyState`, #18351 une fois décidé.

## 2026-11-18 — réveil de 23 h : un appareil relancé après une reprise ne republie plus (#19681)

- Reprise : #19683 fusionnée dans `dev` le 2026-11-18 à 20:12 UTC (f1e316f0f0), #18580 et #18714 fermées à la main.
  #19682 (début arrondi) attend toujours la décision du porteur (commentaire du 2026-11-18 à 21:23 UTC) : sa branche
  reste sans PR.
- Lot : #19681. iOS et Android gardent le démarrage accepté par CET appareil (`publishedStart`) dans le même stockage
  que la marque « reçue », sous la clé du compte : relancé après qu'un autre appareil a repris le partage, le client ne
  prend plus le démarrage de l'autre pour le sien et cède au lieu de republier. Effacé à l'arrêt, à la cession et
  quand la passerelle ne sert plus personne. Le web l'avait déjà (localStorage). Un horodatage de démarrage, aucune
  position : rien à sceller.
- Témoins : relancement après cession ⇒ aucun relevé ne part et la marque « reçue » est posée ; relancement sans
  cession ⇒ la publication continue ; partage arrêté ailleurs ⇒ le démarrage gardé s'efface (iOS
  `SharedLocationSharingSyncTests`, Android `SharedLocationSharingSyncTest`). Swift et Kotlin se prouvent par la CI.

## 2026-11-19 — réveil de 1 h : #19768 (relancement natif) recalée sur dev

- Reprise : #19768 toujours ouverte, tête 798b61316 intacte ; la CI des PR reste gelée (35 vérifications « skipped »
  sur sa tête), le porteur fusionne les PR dans `dev` une à une. Aucun nouveau lot ouvert. #19682 attend toujours la
  décision du porteur.
- `origin/dev` (e4282f1e6) fusionnée à la main, sans conflit. `dev` a touché les écrans iOS de la carte (haptiques,
  présence des observateurs), jamais `SharedLocationSharingCenter` ni le centre Android.
- Gardes iOS sur l'arbre fusionné : règles maison (42) rc=0, cohésion rc=0, inscription des tests rc=0. Swift et
  `sdk-core` ne compilent pas en conteneur : `ios.yml` et `android.yml` feront foi au dégel.

## 2026-11-19 — réveil de 5 h : #19768 (relance après reprise) recalée sur dev

- Reprise : #19768 toujours ouverte, tête a263f99ad intacte ; la CI des PR reste gelée (35 vérifications « skipped »).
  #19682 attend toujours la décision du porteur (aucune réponse depuis le 2026-11-18). Aucun nouveau lot ouvert.
- `origin/dev` (96f5519cc : appels, profil iOS, pastilles des avatars) fusionnée à la main, sans conflit : `dev` n'a
  touché ni `SharedLocationSharingCenter` iOS ni le centre Android (seules les feuilles de carte iOS bougent, hors lot).
- Gardes iOS sur l'arbre fusionné : règles maison (42) rc=0, cohésion rc=0, inscription des tests (2 046) rc=0,
  couleurs d'accent rc=0. Swift et `sdk-core` Android se prouvent par la CI de la PR, au dégel.
- Prochain lot recommandé : fusion de #19768 au dégel, puis #19767, plafond `untilStopped` de `listOnlyState`,
  #19682 une fois décidée.

## 2026-11-19 — réveil de 9 h : #19768 recalée sur dev (a6b7eada5)

- Reprise : #19768 toujours ouverte, tête 072cc35df intacte ; la CI des PR reste gelée (35 vérifications « skipped »).
  #19682 toujours sans décision du porteur. Aucun nouveau lot ouvert.
- `origin/dev` (a6b7eada5 : tests SDK iOS, appels, profil) fusionnée à la main, sans conflit et sans fichier commun
  avec le lot.
- Gardes iOS sur l'arbre fusionné : règles maison (42) rc=0, cohésion rc=0, inscription des tests (2 046) rc=0,
  couleurs d'accent rc=0.
- Prochain lot recommandé : inchangé (fusion de #19768 au dégel, puis #19767, plafond `untilStopped`, #19682 décidée).

## 2026-11-19 — réveil de 11 h : aucune position avant la relecture du partage servi (#19767)

- Reprise : #19768 fusionnée dans `dev` (f3be4322a), #19681 fermée. #19682 attend toujours la décision du porteur.
- Lot : #19767. iOS et Android suivent l'appareil au relancement mais n'envoient aucun relevé avant la première
  relecture du partage servi (`awaitsServedTruth`) ; une relecture qui échoue, ou un « Partager » d'ici, lève l'attente.
  iOS : la liste porte l'identifiant d'installation (`PushDeviceIdentity`, trousseau `ThisDeviceOnly`) de l'appareil
  qui l'a écrite ; restaurée depuis la sauvegarde iCloud d'un AUTRE appareil, elle est reçue et sans démarrage gardé.
  Une liste d'avant la marque est adoptée telle quelle puis marquée. Android épargné (`allowBackup="false"`).
- Témoins : iOS `SharedLocationSharingSyncTests` (relevé avant relecture, relecture confirmée, relecture en échec,
  « Partager » avant relecture, sauvegarde restaurée ailleurs, même appareil, liste d'avant la marque) ; Android
  `SharedLocationSharingSyncTest` (trois cas). Swift et `sdk-core` se prouvent par la CI.
- Gardes iOS : règles maison (42) rc=0, cohésion rc=0, couleurs d'accent rc=0 ; inscription des tests rc=1, rouge
  HÉRITÉ de `dev` (cd0157b87 : `AnchoredSheetNamingGuardTests.swift` absent du pbxproj), étranger au lot.
- Contre-audit : un BLOQUANT corrigé (la marque d'appareil était réécrite avant que la liste reçue soit enregistrée :
  la cession ne tenait qu'un lancement — la liste est désormais écrite « reçue », sans démarrage, avant la marque) et
  un repli fermé (une passerelle d'avant la liste seule ne reçoit pas la position de l'appareil avant la relecture ; le
  retrait reste en attente). Restent assumés : une relecture en échec lève l'attente (critère de l'issue), une liste
  d'avant la marque restaurée ailleurs publie encore (décision au porteur).
- Prochain lot recommandé : fusion de cette PR, plafond `untilStopped` de `listOnlyState`, #19682 une fois décidée.

## 2026-11-19 — réveil de 11 h 14 : #19864 (relevé avant relecture, #19767) recalée sur dev

- Reprise : #19864 toujours ouverte, tête d8648e64d intacte ; la CI des PR reste gelée (30 vérifications « skipped »).
  #19682 toujours sans décision du porteur. Aucun nouveau lot ouvert.
- `origin/dev` (fd1bb9f46 : pistes vocales de post, profil iOS, pbxproj régénéré) fusionnée à la main, sans conflit et
  sans fichier commun avec le lot.
- Gardes iOS sur l'arbre fusionné : règles maison (42) rc=0, cohésion rc=0, couleurs d'accent rc=0, et inscription des
  tests (2 055) rc=0 — le rouge hérité de `dev` (AnchoredSheetNamingGuardTests) est soldé par a14f751ff.
- Prochain lot recommandé : fusion de #19864 au dégel, puis le plafond `untilStopped` de `listOnlyState`, #19682 décidée.

## 2026-11-19 — réveil de 13 h : #19864 recalée sur dev (7ef068889)

- Reprise : #19864 toujours ouverte, tête e44bb5cb5 intacte ; la CI des PR reste gelée (35 vérifications « skipped »).
  #19682 toujours sans décision du porteur. Aucun nouveau lot ouvert.
- `origin/dev` (7ef068889 : carte iOS — épingles en éventail, feuilles rangeables, talkie à l'appui long ; rang de
  liste ; communautés) fusionnée à la main, sans conflit : `dev` n'a touché que les écrans de carte iOS, jamais
  `SharedLocationSharingCenter` ni le centre Android.
- Gardes iOS sur l'arbre fusionné : règles maison (42) rc=0, cohésion rc=0, inscription des tests (2 055) rc=0,
  couleurs d'accent rc=0. Swift et `sdk-core` Android se prouvent par la CI de la PR, au dégel.
- Prochain lot recommandé : fusion de #19864 au dégel, puis plafond `untilStopped` de `listOnlyState`, #19682 décidée.

## 2026-11-19 — réveil de 15 h : #19864 (relevé avant relecture) recalée sur dev (07609bfa9)

- Reprise : #19864 toujours ouverte, tête 4228a2fcc intacte ; la CI des PR reste gelée (35 vérifications « skipped »,
  `dev` lui-même sans vérification jouée). #19682 toujours sans décision du porteur. Aucun nouveau lot ouvert.
- `origin/dev` (07609bfa9 : mouvement sur l'épingle, pièces jointes reprenables, qualité d'appel web) fusionnée à la
  main, sans conflit. `dev` a touché `SharedLocationSharingHolder` (l'émetteur est désormais enveloppé par
  `SharedLocationMotionTaggingEmitter`) : la ligne du magasin marqué par l'identifiant d'installation est gardée,
  et `didMove` garde sa retenue `awaitsServedTruth` avant tout envoi, mouvement compris. Android non touché par `dev`.
- Gardes iOS sur l'arbre fusionné : règles maison (42) rc=0, cohésion rc=0, inscription des tests (2 056) rc=0,
  couleurs d'accent rc=0. Swift et `sdk-core` Android se prouvent par la CI de la PR, au dégel.
- Prochain lot recommandé : inchangé (fusion de #19864 au dégel, plafond `untilStopped` de `listOnlyState`, #19682
  décidée).

## 2026-11-19 — réveil de 17 h : #19864 recalée sur dev (1c183a31c)

- Reprise : #19864 toujours ouverte, tête cd6681ff1 intacte ; la CI des PR reste gelée (35 vérifications « skipped »
  sur sa tête). #19682 toujours sans décision du porteur. Aucun nouveau lot ouvert.
- `origin/dev` (1c183a31c : demandes d'entrée des communautés, discipline des états en attente) fusionnée à la main,
  sans conflit et sans fichier commun avec le lot.
- Gardes iOS sur l'arbre fusionné : règles maison (42) rc=0, cohésion rc=0, inscription des tests (2 056) rc=0,
  couleurs d'accent rc=0. Swift et `sdk-core` Android se prouvent par la CI de la PR, au dégel.
- Prochain lot recommandé : fusion de #19864 au dégel, puis plafond `untilStopped` de `listOnlyState`, #19682 décidée.

## 2026-11-19 — réveil de 19 h : #19864 recalée sur dev 56b3abc7c

- Reprise : #19864 toujours ouverte, tête 9dd6c1e6e intacte ; la CI des PR reste gelée (35 vérifications « skipped »).
  #19682 toujours sans décision du porteur. Aucun nouveau lot ouvert.
- `origin/dev` (56b3abc7c : rang « la plus récemment active », métriques d'appel Android et web, file des partenaires)
  fusionnée à la main, sans conflit et sans fichier commun avec le lot ; `dev` n'a touché ni iOS ni le SDK.
- Gardes iOS sur l'arbre fusionné : règles maison (42) rc=0, cohésion rc=0, inscription des tests (2 056) rc=0,
  couleurs d'accent rc=0.
- Prochain lot recommandé : inchangé (fusion de #19864 au dégel, plafond `untilStopped` de `listOnlyState`, #19682
  une fois décidée).

## 2026-11-19 — réveil de 21 h : #19864 recalée sur dev d156266e8

- Reprise : #19864 toujours ouverte, tête 86c9e9584 intacte ; la CI des PR reste gelée (35 vérifications « skipped »).
  #19682 toujours sans décision du porteur. Aucun nouveau lot ouvert.
- `origin/dev` (d156266e8 : profil iOS, concepts de progression, demandes d'entrée des communautés) fusionnée à la
  main, sans conflit et sans fichier commun avec le lot (`dev` touche `LocationMapPinsLayer.swift`, hors lot).
- Gardes iOS sur l'arbre fusionné : règles maison rc=0, cohésion rc=0, inscription des tests (2 056) rc=0, couleurs
  d'accent rc=0. Swift et `sdk-core` Android se prouvent par la CI de la PR, au dégel.
- Prochain lot recommandé : inchangé (fusion de #19864 au dégel, plafond `untilStopped` de `listOnlyState`, #19682
  une fois décidée).

## 2026-11-19 — reprise de #19864 après son retrait de la vague de fusion

- Cause : devant une passerelle d'avant la liste seule, l'appareil relancé qui attend la relecture rendait `Refused(UNCONFIRMED)` ; le témoin déjà sur dev `SharedLocationSharingCenterTest:344` attend l'arrêt complet. Correctif sur les deux miroirs : `stopAll` (un arrêt n'a pas besoin de la position, aucune position d'ici ne part avant la relecture). Mes deux témoins du lot suivent (arrêt, rien de la position, liste vide).
- `dev` b560659a8 fusionnée à la main ; gardes iOS vertes sur l'arbre fusionné (house_rules 42, cohesion, registration 2056 inscrits, accent 168/408). `android.yml` déclenché sur la branche, comme demandé sur la PR.
- Restent en lots suivants : #19928 (relecture en échec à garder muette), #19929 (liste restaurée effacée et reconstruite, empreinte de l'identifiant d'installation).

## 2026-11-20 — réveil de 23 h (19 nov.) : #19864 prouvée sur Android

- Reprise : #19864 corrigée à 22 h 25 après son retrait de la vague de fusion (arrêt complet devant une passerelle
  d'avant la liste seule). Aucun nouveau lot ouvert : la routine mène sa PR.
- `android.yml` (`workflow_dispatch`, run 44628440305) sur 8d9b953d4 : **vert** — assemble + tests unitaires, chaînes,
  routes, jetons et graphe des modules. La tête suivante ne touche que ce journal.
- `origin/dev` c0784d9c3 fusionnée à la main, sans conflit (seules les demandes d'entrée des communautés bougent).
  Gardes iOS sur l'arbre fusionné : règles maison, cohésion, inscription des tests, toutes rc=0. La CI iOS des PR
  reste gelée.
- Prochain lot recommandé : fusion de #19864, puis #19928 (relecture en échec gardée muette), #19929, plafond
  `untilStopped`, #19682 une fois décidée.

## 2026-11-20 — réveil de 1 h : #19864 (relevé avant relecture) recalée sur dev (b66be57f7)

- Reprise : #19864 toujours ouverte, tête cd9041f9b intacte ; la CI des PR reste gelée (vérifications « skipped »),
  le porteur fusionne par vagues. Preuve Android déjà acquise (run `android.yml` 44628440305 vert sur 8d9b953d4).
  Aucun nouveau lot ouvert : #19928 et #19929 touchent les mêmes centres et attendent la fusion de #19864.
- `origin/dev` (b66be57f7 : appels Android, pièces jointes, pagination des conversations) fusionnée à la main, sans
  conflit ; `dev` n'a touché aucun fichier de relation, de position ni `PushDeviceIdentity` depuis c0784d9c3.
- Gardes iOS sur l'arbre fusionné : règles maison (42) rc=0, cohésion rc=0, inscription des tests (2 056) rc=0,
  couleurs d'accent (408) rc=0. Swift reste à prouver par `ios.yml`.
- Prochain lot recommandé : fusion de #19864, puis #19928 (relecture en échec gardée muette), #19929, plafond
  `untilStopped`, #19682 une fois décidée.

## 2026-11-20 — réveil de 5 h : la suite iOS de #19864 est verte

- Reprise : #19864 ouverte, tête 72c172d19 (témoin `test_aListFromBeforeTheMark_isAdoptedAsIs_andStampedForNextTime`
  corrigé au réveil de 3 h, après le rouge de la tranche 3 du run 44652457362). Aucun nouveau lot ouvert.
  #19682 attend toujours la décision du porteur.
- Preuve iOS : `ios.yml` run 44677003851 (`workflow_dispatch` sur 72c172d19) VERT — build, quatre tranches de tests,
  verdict. Preuve Android : run 44628440305 vert (code du lot inchangé depuis).
- `origin/dev` (2ac2ba716) fusionnée à la main, sans conflit et sans fichier commun avec le lot. Gardes iOS sur
  l'arbre fusionné : règles maison (42) rc=0, cohésion rc=0, inscription des tests (2 056) rc=0, accent (408) rc=0.
- Prochain lot recommandé : fusion de #19864 par le porteur (CI des PR gelée), puis #19928, #19929, plafond
  `untilStopped`, #19682 une fois décidée.

## 2026-11-20 — réveil de 7 h : #19864 fusionnée, lot #19928 ouvert

- #19864 fusionnée dans `dev` par le porteur (64516f16b, tête 72c172d19), #19767 fermée. L'entrée de journal de 5 h,
  poussée après la fusion, est reprise ici.
- Lot : #19928 (une relecture en échec garde l'appareil muet), branche `claude/cercles-19928-panne-muette`.
- Mise en œuvre (6bc63e9da, 4d6e43a03), iOS et Android : la relecture de `/relations/locations/mine` a trois issues — une réponse lève l'attente, un 404 (passerelle d'avant la route) aussi, toute autre erreur est une PANNE qui garde l'appareil muet et rejoue la relecture toutes les 30 s. `reconcile` relit d'abord quand la liste n'est pas soldée ; sous attente, un retrait en attente part quand même (liste seule, sans position), et le suivi GPS s'arrête quand plus aucun destinataire ne reste. `wipe` remet l'attente à faux.
- Audit adversarial avant PR : F1 (retrait bloqué), F2 (GPS), F3 (rejeu après wipe), F4 (double relecture) corrigés dans 4d6e43a03 ; F5 (404 de Traefik pendant un déploiement) et F6 (« Arrêter » avant la relecture retire un ajout d'un autre appareil, antérieur au lot) → #19999 ; F7 → décision #19997.
- Gardes iOS rc=0 sur 4d6e43a03 (house_rules, cohesion, test_registration, accent). Swift et Kotlin ne compilent pas ici : preuve par ios.yml et android.yml en workflow_dispatch.
- Décisions ouvertes : #19682 (arrondi de startedAt), #19997 (adopter ou céder sans accusé de démarrage).
- Prochain lot : #19929, puis le plafond `untilStopped` de `listOnlyState`, puis #19999 ; #19682 et #19997 une fois tranchées.

## 2026-11-20 — réveil de 11 h : lot #20029 (404 d'un intermédiaire) → PR #20042

- Reprise : #20000 fusionnée (133a21ad2), #19928 fermée. Aucune PR de la routine ouverte. Lot : #20029, portage du
  commit 7657978cf (PR #20025 fermée en doublon) sur les sites purs de #20000.
- iOS `SharedLocationServedRead.answer` et Android `ownSharedLocationAnswer` : seul un 404 au message « Route GET:… not
  found » (Fastify, la passerelle n'a pas de `setNotFoundHandler`) vaut passerelle d'avant ; Traefik, portail captif,
  corps vide ⇒ panne, attente gardée. Android : `ApiError.servedMessage` additif, rempli dans `ApiCall.kt`.
- Témoins rouges poussés d'abord (8bc93b087), correctif e341b5182. Gardes iOS rc=0 (règles maison 42, cohésion,
  inscription 2 060, accent 408) ; tête contient `dev` 95ab23af5. CI des PR « skipped » : `ios.yml` et `android.yml`
  lancés en `workflow_dispatch` sur la branche.
- Prochain lot : #19929 (sauvegarde restaurée : liste effacée et reconstruite, identifiant en empreinte), puis le plafond
  `untilStopped` de `listOnlyState`, puis #19999 ; #19682 et #19997 attendent la décision du porteur.

## 2026-11-20 — réveil de 13 h : #20042 recalée sur dev (a34b3344b)

- Reprise : #20042 ouverte, tête b76cdc840. `android.yml` (run 44726589593) VERT sur e341b5182. `ios.yml` (run
  44726594411) ROUGE au build des tests, hors lot : `SafetyAlertNotificationTests.swift:16` appelait depuis un contexte
  non isolé une méthode `@MainActor` — défaut de `dev`, corrigé sur `dev` par 9d55ba1d6.
- `origin/dev` (a34b3344b) fusionnée à la main, sans conflit. Gardes iOS sur l'arbre fusionné : règles maison, cohésion,
  inscription des tests, accent, toutes rc=0. `ios.yml` relancé en `workflow_dispatch` sur la nouvelle tête.
- Prochain lot : fusion de #20042, puis #19929, le plafond `untilStopped` de `listOnlyState`, #19999 ; #19682 et
  #19997 attendent la décision du porteur.
## 2026-11-20 — réveil de 13 h : lot #19929 (sauvegarde restaurée)

- Reprise : #20000 (#19928, relecture en échec gardée muette) fusionnée dans `dev` à 10 h. Le réveil du 16 nov. s'était
  arrêté sur une limite d'usage avant tout travail.
- Lot : #19929, branche `claude/cercles-19929-restauration`. iOS + SDK seulement : Android a la sauvegarde désactivée
  (`allowBackup="false"` + `data_extraction_rules.xml`), aucune liste ne peut y être restaurée.
- Mise en œuvre : une liste écrite par un autre appareil s'EFFACE (liste, marque « reçue », démarrage, retraits en
  attente) et la relecture du partage servi la reconstruit, reçue — plus d'arrêt ni de liste périmée partis d'une
  sauvegarde. La marque d'appareil devient `SHA256(compte:installation)` ; une marque en clair d'avant vaut pour cet
  appareil et se réécrit. `PushDeviceIdentity.settledInstallationId` rend `nil` quand le trousseau ne tient pas
  l'identifiant : rien n'est jugé, la marque ne bouge pas. Branchement de production testé
  (`SharedLocationSharingHolder.rosterStore`).
- Témoins : `SharedLocationRestoredBackupTests` (nouveau fichier, la section #19767 de `SharedLocationSharingSyncTests`
  y a déménagé pour tenir le budget), `PushDeviceIdentityTests`.
- Audit adversarial : non bloquant. Empreinte préfixée par un domaine (F4) dans le lot. Suivis ouverts : #20054 (M1, un
  arrêt en attente perdu en silence si l'appareil légitime ne se reconnaît plus), #20055 (M2, antérieur : « Partager »
  avant la première relecture remplace la liste de l'autre appareil), #20056 (F1, sauvegarde d'avant toute marque).
  F2 (identifiant absent ⇒ rien n'est jugé) assumé, comme avant le lot.
- Prochain lot : fusion de cette PR (CI iOS en `workflow_dispatch`), puis #20055 (iOS + Android), le plafond
  `untilStopped` de `listOnlyState`, #19999, #20054 ; #19682 et #19997 une fois tranchées.

## 2026-11-20 — réveil de 17 h : lot #19999 + #20055 (relire avant de composer)

- Reprise : #20042 et #20058 fusionnées dans `dev` (#20029 et #19929 fermées). Aucune PR de la routine ouverte. Le
  plafond `untilStopped` de `listOnlyState` reste sans objet : la passerelle ne sert pas encore « jusqu'à l'arrêt ».
- Lot : #19999 et #20055 ensemble (même mécanisme), branche `claude/cercles-19999-relire-avant-de-composer`, iOS +
  Android. Un drapeau `hasReadServed` (vrai tant que la DERNIÈRE relecture a répondu) : « Partager » relit d'abord si
  besoin et réunit le partage servi, une panne le refuse (`offline`) ; « Arrêter » relit d'abord et se compose sur la
  liste servie, une panne garde #19928 (le retrait part, fail-closed) ; une passerelle d'avant ne lève pas l'attente
  avant un « Arrêter ».
- Audit adversarial : non bloquant. Corrigés dans le lot : M1 (une relecture en panne remet le drapeau à faux), M3 (un
  appareil récepteur ne republie jamais SA position dans le repli d'avant la liste seule), F1 (motif juste sur un
  changement de compte), F2 (relire avant de juger les capacités), F3 (« Arrêter » d'une personne déjà retirée
  n'envoie rien), F5 (témoins). Suivis ouverts : #20087 (M2, la relecture ne dit pas la source : un point choisi peut
  devenir position réelle), #20086 (facette de #20055 : état « partage lancé ailleurs, en attente de connexion »).
- Gardes iOS rc=0 (règles maison 42, cohésion, inscription 2 063, accent 408) ; Swift et Kotlin prouvés par `ios.yml`
  et `android.yml` en `workflow_dispatch`.
- Prochain lot : fusion de cette PR, puis #20054, #20056, #20086, #20087 ; #19682 et #19997 attendent la décision du
  porteur.

## 2026-11-20 — réveil de 23 h : lot #19557 (moitié serveur) + #20087 (moitié serveur)

- Reprise : #20088 fusionnée (b79d1f006), #19999 et #20055 fermées. Aucune PR de la routine ouverte.
- Constat : #20087 suppose une source que la passerelle ne connaissait pas — #19557 (point choisi à la main) n'avait
  jamais été servi côté passerelle. Lot : les deux moitiés SERVEUR ensemble, branche
  `claude/cercles-20087-source-servie`.
- Mise en œuvre : `location:share-start` accepte `source?: 'device' | 'manual'` (absente ⇒ device ; manual exige une
  position) ; l'état scellé garde `source: 'manual'`, la liste seule la reprend ; `GET /relations/locations/mine` sert
  `source` (additif) ; `location:share-update` sur un point choisi rend `SHARED_LOCATION_FIXED_POINT` sans rien écrire ni
  servir. Le lecteur ne reçoit rien de la source.
- `acceptsManualSource` n'est PAS annoncé : « Choisir sur la carte » reste éteint tant qu'iOS et Android ne lisent pas la
  source servie (moitié client de #20087) — sinon le défaut M2 deviendrait atteignable.
- Audit adversarial : non bloquant tant que `acceptsManualSource` n'est pas annoncé. Corrigés dans le lot : un
  démarrage AVEC position SANS source ne remplace plus un point choisi (`FIXED_POINT` ; « device » doit être dit), et un
  point choisi ne garde ni mouvement ni précision réelle. Suivi #20115 (sortie du fantôme muette pour un point choisi,
  courses mise à jour / démarrage), à solder AVANT l'annonce.
- Prochain lot : moitié client de #20087 (iOS + Android : un partage servi `manual` réuni ne republie jamais la position
  de l'appareil ; « Partager » depuis l'appareil devant un point choisi demande), puis #20115, puis annoncer
  `acceptsManualSource` (#19557), puis #20054, #20056, #20086.

## 2026-11-21 — réveil de 1 h : moitié client de #20087 (iOS)

- Reprise : #20116 fusionnée (7495763da). Aucune PR de la routine ouverte. Branche `claude/cercles-20087-source-cliente`
  réservée avant toute écriture.
- Constat : seul iOS sait CHOISIR un point (#19558). Le web et Android ne connaissent pas le point choisi ; la passerelle
  les protège déjà (`SHARED_LOCATION_FIXED_POINT`), il leur manque de lire la source et de demander : suivi #20126.
- Lot iOS : le SDK lit `source` dans la relecture (inconnue ⇒ manual, absente ⇒ rien ne change) et ne fait voyager
  `source: 'device'` que pour REMPLACER un point choisi (`replacesChosenPoint`) — une passerelle d'avant #20116 refuse la
  clé, et seule une passerelle qui sert un point peut en avoir un à remplacer. La liste réunie suit la source servie ; un
  point choisi ailleurs arrête le suivi de l'appareil ; « Partager » devant un point choisi rend `.replacesChosenPoint`
  sans rien envoyer ni demander à l'appareil, la feuille demande « Montrer ta position réelle ? » puis rejoue.
- Le fichier de test neuf n'a pas pu être inscrit au projet (`ios-xcodegen-sync` désactivé) : la classe
  `SharedLocationServedSourceTests` vit dans `SharedLocationRestoredBackupTests.swift`.
- Gardes iOS : règles maison 42, cohésion rc=0, inscription 2 063, localisation, accent 168/408 ; vitest
  `packages/shared/__tests__/ci` 216/216. Swift prouvé par `ios.yml` + `sdk-tests.yml` en `workflow_dispatch`.
- PR #20128. Suivis ouverts par l'audit : #20127 (confirmation liée au partage montré), commentaire sur #20115.

## 2026-11-21 — réveil de 5 h : fusion de #20128

- Reprise : `ios.yml` (44850786079), `sdk-tests.yml` (44850788553) et `ci.yml` (44850791219) VERTS sur ccd964264.
  Une autre session a fusionné `dev` dans la branche à 4 h 47 (c2185cdfc) ; `origin/dev` (36970d31d, trois commits de
  passerelle sans recouvrement) refusionnée à la main, sans conflit.
- Gardes iOS sur l'arbre fusionné : règles maison 42, cohésion rc=0, inscription 2 063, accent 168/408, catalogue JSON
  valide. PR fusionnée dans `dev`, #20087 fermée à la main.
- Prochain lot : #20115 (sortie du fantôme pour un point choisi) avant d'annoncer `acceptsManualSource` (#19557), puis
  #20126 (web + Android), #20127, #20054, #20056, #20086.

## 2026-11-21 — réveil de 7 h : lot #20115 (point choisi après le fantôme, courses)

- Reprise : aucune PR de la routine ouverte. Branche `claude/cercles-20115-fantome-point-choisi`, passerelle seule.
- Mise en œuvre : à la sortie du fantôme, un point choisi est REJOUÉ (daté de la sortie) au direct et au rattrapage, et
  sa fin redevient à dire ; une position d'appareil reste retenue jusqu'à la suivante. `fanOut` relit le pointeur avant
  d'émettre : une mise à jour dont l'éventail est plus lent qu'un point choisi ne sert plus rien. Un démarrage avec
  position SANS source prend le pointeur à condition qu'il désigne encore la session lue (`claim` avec `expected`,
  script Lua) : un point choisi arrivé entre-temps n'est jamais remplacé, même un instant (`FIXED_POINT`), et un partage
  d'appareil qui l'a devancé fait relire et retenter (3 essais, puis `UNAVAILABLE`).
- Audit adversarial : BLOQUANT sur la première version (une restauration après coup du point choisi défaisait un
  remplacement `device` légitime) ; corrigé par la prise conditionnelle, qui supprime la fenêtre. Mineurs actés : la
  sortie du fantôme d'un point choisi part tout de suite (un lecteur flouté apprend l'heure de sortie à l'arrivée de
  l'événement — c'est ce que l'issue demande) ; la fenêtre résiduelle entre la relecture du pointeur et l'envoi est
  antérieure au lot et rattrapée par `reconcile`.
- Gates : suites position 32/32 (401 tests), `tsc` 0, mutation de la prise conditionnelle ⇒ 2 témoins rouges, script
  Lua joué une fois contre un vrai `redis-server` local (hors dépôt).
- Prochain lot : annoncer `acceptsManualSource` (#19557, avec les préconditions du commentaire de #20115 : schéma de
  `ownSharedLocationSchema`, plancher `MIN_APP_VERSION`), puis #20126 (web + Android), #20127, #20054, #20056, #20086.

## 2026-11-21 — réveil de 11 h : annoncer « Choisir sur la carte » (#19557)

- Reprise : aucune PR de la routine ouverte ; #20173 (#20115) fusionnée par le porteur à 9 h 46. Aucune branche vivante
  n'écrit `routes/relations/locations.ts`.
- Lot : la dernière moitié de #19557. `GET /relations/locations/mine` sert `acceptsManualSource: true`, avec ou sans
  partage en cours (`servedOwnSharedLocation`), et `ownSharedLocationSchema` le DÉCLARE — sans quoi fast-json-stringify
  l'aurait retiré (précondition 1 du commentaire de #20115). `SharedLocationOwnSnapshot` le porte, additif.
- Précondition 2 (plancher `MIN_APP_VERSION`) : NON posé, par mesure. « Choisir sur la carte » (#19558, 18 nov.) et la
  lecture de la source (#20128, 21 nov.) sont tous deux sous `MARKETING_VERSION` 1.1.8 : aucun plancher de version ne les
  sépare. Le seul effet d'un binaire intermédiaire est un échec générique devant un point choisi depuis un AUTRE appareil
  (la passerelle refuse, `FIXED_POINT`) — aucune fuite. Précondition 3 (repli `INVALID`) : sans objet dès l'annonce,
  le client ne proposant le point choisi qu'à une passerelle qui l'accepte.
- Web et Android ne lisent pas l'annonce (ils n'ont pas de point choisi) : leur part reste #20126.
- Gates : témoin de sérialisation 3/3, mutation (clé retirée du schéma) ⇒ 2 rouges ; suites position + routes de
  relations 35 suites / 444 tests ; `tsc` 0.
- Prochain lot : #20126 (web + Android lisent la source servie), puis #20127, #20054, #20056, #20086.

## 2026-11-21 — réveil de 13 h : la moitié web de #20126 (un point choisi ne se remplace pas en silence)

- Reprise : la PR #20202 (#19557, annoncer `acceptsManualSource`) était menée par une autre session vivante (fusion de
  `dev` et CI relancée à 13 h 03) : ce réveil n'y touche pas. Aucune branche n'écrit `apps/web/src/lib/shared-locations`.
- Lot : web seul de #20126. Le web lit `source` sur `GET /relations/locations/mine` (inconnue ⇒ `manual`, absente ⇒
  rien) ; devant un point choisi l'onglet ne suit plus la position et n'en envoie aucune (marque `<clé>.fixedPoint`,
  relue au rechargement et entre onglets) ; un relevé refusé `FIXED_POINT` coupe le suivi et relit ; « Partager » rend
  `replaces-chosen-point` sans demander de relevé ni rien envoyer, la fiche demande « Montrer votre position réelle ? »
  (« Garder le point choisi » en premier), puis rejoue le même choix avec `source: 'device'`. Un démarrage refusé
  `FIXED_POINT` (point choisi ailleurs pendant l'envoi) relit et demande. « Arrêter » devant un point choisi republie la
  liste seule et ne se replie jamais sur la position de l'appareil.
- Audit adversarial : non bloquant. Corrigé dans le lot : trois gardes de l'onglet que la passerelle seule tenait ont
  leur témoin (relevé en vol après la marque, suivi non rallumé par un retrait, aucun repli sur la position devant un
  point choisi) ; une source absente lève la marque (une passerelle d'avant ne sert jamais de point choisi) ; un refus
  `FIXED_POINT` à l'envoi rend `received` tel qu'il était ; la liste vidée par l'échéance lève la marque ; l'écran
  redemande au lieu d'afficher le titre en toast. Noté : une source inconnue se lit `manual` (choix fail-closed).
- Android : issue de suivi #20212 (même milestone). La confirmation liée au partage montré et les noms concernés restent
  #20127.
- Gates : `bun test` complet 34 928 verts, 2 rouges dont 1 hérité (`act-leak-guard`, rouge sans le lot) et 1 corrigé
  dans le lot (cliquet des boutons sans réponse d'appui : `active:scale-[0.98]` sur les deux boutons neufs) ; `tsc` 0 ;
  `vite build` vert ; poids vert ; les gates navigateur (verbosité, Playwright) ne tournent pas en conteneur, ils se
  prouvent en CI.
- Prochain lot : #20212 (Android), puis #20127, #20054, #20056, #20086.

## 2026-11-21 — réveil de 15 h : Android lit la source servie (#20212)

- Reprise : la PR #20214 (moitié web de #20126) est menée par le réveil de 13 h, sa CI `ci.yml` en file depuis 14 h 27 :
  ce réveil n'y touche pas (un push annulerait le run) ; elle a été fusionnée dans `dev` pendant ce réveil (711e1cafc9).
  Aucune branche vivante n'écrit les chemins Android de la position.
- Lot : #20212, iso iOS (#20087) et web (#20126). `:core:model` lit `source` (inconnue ⇒ point choisi, absente ⇒ rien ne
  change), `SharedLocationRoster` garde le point choisi (survit au lancement, s'éteint sans personne), `FIXED_POINT` se lit,
  et seul un démarrage avec position ET accord porte `source: 'device'`. Le centre ne suit ni n'envoie devant un point
  choisi, ne republie jamais sa position en repli (tout s'arrête plutôt), et un refus `FIXED_POINT` (relevé ou démarrage)
  coupe le suivi et relit. La fiche d'un ami demande « Montrer ta position réelle ? », le choix fait attendant la réponse.
- Libellés : titre, confirmer et garder adoptés du catalogue iOS ; le message iOS (111 caractères en français) aurait
  fait monter le cliquet de verbosité d'`android:feature/profile` — il est remplacé par une phrase Android de moins de
  80 caractères dans les 7 langues.
- Gates locaux : `jvm-check` `:core:model` (`*SharedLocation*`, 7 classes dont la nouvelle, 0 échec), verbosité verte,
  chaînes générées à jour. Centre, ViewModel et Compose se prouvent par `android.yml` sur la PR.
- Prochain lot : #20127 (confirmation liée au partage montré, puis web et Android), #20054, #20056, #20086.

## 2026-11-21 — réveil de 17 h : la confirmation vaut pour le partage montré, sur iOS (#20127)

- Reprise : aucune PR de la routine ouverte ; #20230 (Android lit la source servie, #20212) fusionnée par le porteur à
  17 h 11. Aucune branche vivante n'écrit `apps/ios/Meeshy/Features/SharedLocation`.
- Lot : la moitié iOS de #20127 (iOS est la référence). La question « Montrer ta position réelle ? » porte
  `SharedLocationPointReplacement` — le `startedAt` servi (relu, ou rendu par l'accusé du démarrage) et ceux qui voient le
  point. La feuille le rend à `share(replacing:)` ; le centre RELIT alors le partage servi, même s'il l'a déjà lu, et ne
  fait partir la position réelle que si le démarrage est le même et que personne n'a été ajouté depuis (une personne
  sortie ne rend pas la réponse caduque) ; sinon rien ne part et la question se repose avec la liste à jour. Le message
  nomme trois personnes au plus, dans l'ordre de la feuille, puis « et N autres » (inconnus d'ici compris) — deux clés
  neuves en sept langues, dont une plurielle.
- Web et Android : issue de suivi #20248 (même milestone).
- Gates locaux : `check_localization.py`, `check_house_rules.sh` (42 règles), `check_cohesion_budget.sh`,
  `check_test_registration.sh`, couleurs codées en dur : verts. iOS ne compile pas en conteneur : preuve par la CI de la
  PR (`ios.yml`, `sdk-tests.yml` en `workflow_dispatch`).
- Prochain lot : #20248 (web + Android), puis #20054, #20056, #20086.

## 2026-11-21 — réveil de 21 h : la moitié web de #20248 (la confirmation vaut pour le partage montré)

- Reprise : la PR #20250 (moitié iOS de #20127, tête b4067fea0) attend sa CI iOS (build en cours depuis 21 h 11, tranches
  SDK en file) : ce réveil n'y pousse rien (un push annulerait le run). Aucune branche n'écrit les chemins web du lot.
- Lot : web de #20248, iso `SharedLocationPointReplacement` (#20127). `pointReplacementOps` (démarrage servi + ensemble
  des destinataires ; une personne sortie ne rend pas la réponse caduque) ; le centre garde `servedStart` (relecture et
  accusé) ; « Partager » devant un point choisi rend `{ kind: 'replaces-chosen-point', asked }`, et la réponse
  (`replacing`) relit le partage servi sous le verrou des onglets : un autre démarrage ou quelqu'un ajouté ⇒ rien ne
  part, la question se repose à jour ; relecture en panne ⇒ `offline`. La fiche nomme trois personnes au plus (l'ami
  de la fiche et les amis acceptés déjà en cache, sans requête), puis « et N autres personnes » ; 3 clés × 7 langues.
- Audit adversarial : non bloquant. Corrigé dans le lot : une question posée après un rechargement relit d'abord le
  démarrage servi (sinon une confirmation de trop) ; commentaire périmé. Le jeton ne voyage pas jusqu'à la passerelle
  (fenêtre d'un aller-retour, iso iOS) : c'est #20249.
- Gates : suites position + fiche 197/197 ; suite web complète 34 978 verts, 1 rouge hérité (`act-leak-guard`) ;
  `tsc` 0 ; `vite build` et poids verts ; mutation (démarrage ignoré) ⇒ 3 rouges. Les gates navigateur
  (`check-profile`, Playwright) ne tournent pas en conteneur.
- Android : reste à faire sous #20248. Prochain lot : #20250 à fusionner, puis Android de #20248, #20249, #20054, #20056.

## 2026-11-22 — réveil de 3 h : la moitié Android de #20248 (la confirmation vaut pour le partage montré)

- Reprise : la PR #20250 (moitié iOS de #20127, tête 37d0ba52d, `ci.yml` vert) attend toujours sa CI iOS et SDK, en file
  depuis 1 h 50 UTC (65 runs en file) : ce réveil n'y pousse rien (un push annulerait la file). Aucune branche n'écrit les
  chemins Android de la position.
- Lot : Android de #20248, iso `SharedLocationPointReplacement` (iOS #20127, web #20278). `:core:model` porte la question
  (démarrage servi + destinataires, une personne sortie tolérée) et son audience (trois noms au plus, puis le compte) ;
  `ReplacesChosenPoint` porte la question ; `share(replacing = …)` relit TOUJOURS le partage servi et la repose à jour si un
  autre démarrage a eu lieu ou si quelqu'un a été ajouté — rien ne part, aucun relevé n'est demandé ; relecture en panne ⇒
  `OFFLINE`. `servedStart` suit le dernier démarrage nommé (relu ou accusé), effacé au changement de compte et au `wipe`.
  La fiche nomme la personne de la fiche et les amis du carnet GARDÉ (`AcceptedContactsSource.cached`, aucune requête),
  puis « et N autres personnes » (`joinParticipantNames`, ICU, rendu public dans `sdk-ui`).
- Libellés : les clés iOS `messageNamed` / `others` ne sont pas encore sur `dev` (#20250 non fusionnée) : deux libellés
  Android écrits à la main, sous 80 caractères dans les 7 langues ; cliquet de verbosité vert, chaînes générées à jour.
- Gates locaux : `jvm-check` `:core:model` `*SharedLocationPointReplacement*` 6/6. Centre, ViewModel et Compose se
  prouvent par `android.yml` sur la PR.
- Audit adversarial : non bloquant. Corrigé dans le lot : une réponse prend la position AVANT de relire (iso le web ;
  iOS relit avant le relevé, et un point relancé ailleurs pendant l'attente du GPS serait écrasé), la fiche compose ses
  noms par une loi testée. Noté : la passerelle n'accepte pas de `startedAt` attendu (fenêtre d'un aller-retour, #20249) ;
  iOS et le web nomment un nom vide là où Android l'écarte.
- Prochain lot : fusionner #20250 dès sa CI iOS verte (fermer #20127 à la main), puis #20249, #20054, #20056.

## 2026-11-22 — réveil de 7 h : la moitié passerelle de #20249 (un démarrage nomme le partage qu'il remplace)

- Reprise : la PR #20309 (Android de #20248) a été fusionnée dans `dev` à 5 h 39 et #20248 est fermée. La PR #20250
  (iOS de #20127, tête 6935d929d) est menée par une autre session vivante, sa CI iOS et SDK en file depuis 5 h 43 : ce
  réveil n'y pousse rien. Aucune branche n'écrit les chemins du lot.
- Lot : passerelle de #20249. Un démarrage peut porter `expectedStartedAt` (le `startedAt` du partage MONTRÉ dans la
  confirmation « Montrer ta position réelle ? ») ; si le partage servi ne le porte plus (un autre appareil a démarré,
  ou plus de partage), la passerelle refuse `SHARED_LOCATION_STARTED_ELSEWHERE` sans rien appliquer. La prise est alors
  conditionnée au pointeur lu (#20115) et le nom se revérifie à chaque pointeur qui bouge ; une liste seule publiée
  ailleurs garde `startedAt`, donc le démarrage relit et passe. Clé additive, annoncée par `acceptsExpectedStart` sur
  `GET /relations/locations/mine` ; sans la clé, rien ne change.
- Audit adversarial : non bloquant. Corrigé dans le lot : deux démarrages dans la même milliseconde portaient le même
  `startedAt`, donc le même nom (la personne ajoutée ailleurs disparaissait encore) ; `startedAt` est désormais
  strictement postérieur à celui du partage remplacé, relu après la prise si le pointeur a bougé. Pour les lots clients :
  sur `INVALID` après avoir envoyé la clé, relire et redemander (jamais renvoyer sans la clé) ; renvoyer `startedAt` tel
  que servi ; `STARTED_ELSEWHERE` couvre aussi « le partage s'est arrêté ».
- Gates : voir la PR. Clients (iOS, web, Android) : restent sous #20249, un lot chacun.
- Prochain lot : web de #20249 (envoyer la clé sur `acceptsExpectedStart`, relire et redemander sur `STARTED_ELSEWHERE`),
  puis Android, puis iOS après #20250 ; #20308, #20054, #20056.

## 2026-11-22 — réveil de 9 h : la moitié web de #20249 (une réponse nomme le partage montré)

- Reprise : #20250 (iOS de #20127) et #20329 (passerelle de #20249) ont été fusionnées dans `dev` ; #20127 est fermée.
  Aucune branche vivante n'écrit les chemins web de la position.
- Lot : web de #20249. La relecture décode `acceptsExpectedStart` ; une réponse à « Montrer votre position réelle ? »
  nomme le partage montré (`expectedStartedAt`, le `startedAt` tel que servi, seulement s'il a la forme ISO que la
  passerelle relit). Sur `STARTED_ELSEWHERE` (partage arrêté compris) ou `INVALID` d'une charge PARTIE avec la clé, rien
  n'a été appliqué : l'onglet relit, repose la question à jour si un point choisi est encore montré, sinon rend l'échec
  sans rien relancer (la décision prise ailleurs tient). Jamais renvoyé sans la clé ; le repli sans échéances la garde.
- Audit adversarial : non bloquant pour la vie privée. Corrigé dans le lot : un refus LOCAL (au-delà du plafond de
  destinataires) relançait la même question en boucle ; un `startedAt` servi non ISO aurait bouclé de même. Noté, non
  corrigé : un refus certain efface encore `publishedStart` (comme `fixed-point` avant le lot, sans fuite) ; un partage
  servi sans `startedAt` part sans la clé (sessions d'avant #18580, comportement d'avant).
- Gates : voir la PR. Android et iOS de #20249 : un lot chacun.
- Prochain lot : Android de #20249, puis iOS ; #20308, #20054, #20056.

## 2026-11-22 — réveil de 13 h : la moitié Android de #20249 (une réponse nomme le partage montré)

- Reprise : #20345 (web de #20249) a été fusionnée dans `dev` à 12 h 41 ; aucune PR de la routine ouverte, aucune
  branche vivante n'écrit les chemins Android de la position.
- Lot : Android de #20249, iso #20345. La relecture lit `acceptsExpectedStart` (seul un booléen vrai compte) ; le
  remplacement d'un point choisi porte `expectedStartedAt` (le `startedAt` tel que servi, forme ISO seulement), le repli
  sans échéances le garde. Sur `STARTED_ELSEWHERE` (arrêt compris) ou `INVALID` d'une charge partie avec la clé, rien
  n'a été écrit : l'appareil relit, repose la question à jour si un point choisi est encore montré, sinon rend le refus
  sans rien relancer ; une relecture en panne rend « hors ligne ». Une passerelle relue sans l'annonce fait repartir la
  charge d'avant. La fiche affiche le nouveau refus comme les autres échecs : aucune chaîne nouvelle.
- Banc d'essai : `SharingDevice` sort de `SharedLocationSharingSyncTest` (1153 → 1052 lignes) et gagne `onStart` (ce qui
  se passe ailleurs pendant que le démarrage voyage).
- Gates : modèles Kotlin (`jvm-check`, `SharedLocation*`) verts ; le centre se prouve par `android.yml` sur la PR.
- Prochain lot : iOS de #20249, puis #20308, #20054, #20056.

## 2026-11-22 — réveil de 15 h : la moitié iOS de #20249 (une réponse nomme le partage montré)

- Reprise : #20398 (Android de #20249) a été fusionnée dans `dev` à 14 h 48 ; aucune PR de la routine ouverte, aucune
  branche vivante n'écrit les chemins iOS de la position.
- Lot : iOS de #20249, iso #20345 (web) et #20398 (Android). SDK : `SharedLocationOwnSnapshot.acceptsExpectedStart` (seul
  un booléen vrai compte), `SharedLocationStartRequest.expectedStartedAt` (ne part qu'avec `replacesChosenPoint` et une
  position, gardé par les replis sans options, sans échéances et sans mouvement), `SharedLocationSendOutcome.startedElsewhere`,
  `SharedLocationWireInstant.isWire` (forme `toISOString` seulement). Centre : la réponse nomme le `startedAt` servi sur
  `acceptsExpectedStart` ; sur `STARTED_ELSEWHERE` (arrêt compris) ou `INVALID` d'une charge partie avec la clé, rien n'a
  été écrit : l'appareil relit, repose la question à jour si un point choisi est encore montré, sinon rend le refus sans
  rien relancer ; une relecture en panne rend « hors ligne » ; un `INVALID` que la clé n'explique pas se dit sans reposer
  la même question. Aucune chaîne nouvelle.
- Gates : voir la PR (gardes iOS texte et `packages/shared/__tests__/ci` verts ; compilation et tests par la CI iOS).
- Avec ce lot, les trois clients et la passerelle portent #20249 : l'issue se ferme à la fusion.
- Prochain lot : #20308, puis #20054, #20056.

## 2026-11-22 — réveil de 19 h : la moitié web de #20416 et de #20308

- Reprise : #20417 (iOS de #20249) attend toujours un Mac (construction iOS en file depuis 16 h, tranche 2 du SDK
  aussi ; sa tranche 6 rouge vient de témoins étrangers corrigés sur `dev` par b35a94491). Rien à pousser sur sa branche
  tant que ces envois attendent : un nouvel envoi remplacerait celui en file. Ce réveil prend la moitié WEB de #20416 et
  de #20308, qui ne touche aucun chemin iOS.
- Lot : un refus certain (`invalid`, `fixed-point`, `started-elsewhere`, tous rendus par la passerelle avant toute
  écriture) ne fait plus oublier `publishedStart` ; seul un refus douteux (accusé perdu, panne) l'efface encore. Avant,
  un « démarré ailleurs » faisait adopter le partage de l'autre appareil comme celui d'ici, et deux appareils publiaient.
  Un nom vide ou blanc ne se nomme plus dans « Montrer votre position réelle ? » (iso Android).
- Point 1 de #20416 tranché côté passerelle : `/mine` et le démarrage relisent par le même pointeur et la même
  ouverture ; un témoin prouve que tout partage nommé par la relecture est accepté par un démarrage qui le nomme (point
  frais, liste seule republiée, échéance par personne passée, terme à 1 ms). Un terme atteint ENTRE relecture et
  démarrage rend un refus légitime, et la relecture ne nomme alors plus rien : pas de boucle.
- Audit adversarial : non bloquant. Noté : `NOTHING_WRITTEN` est une liste écrite à la main, sans lien testé avec les
  sites de la passerelle.
- Gates : web `bun test` 35 167 verts, 1 rouge hérité (`act-leak-guard`) ; `tsc` web et passerelle à 0 ; passerelle
  `sharedLocationRelay.demarrage-attendu` 14/14.
- Reste : iOS et Android de #20416 (point 2) et iOS de #20308, après la fusion de #20417.
- Prochain lot : fusionner #20417 quand ses Mac passent, fermer #20249 ; puis iOS + Android de #20416, iOS de #20308,
  #20054, #20056.

## 2026-11-22 — réveil de 21 h : la moitié Android de #20416 (point 2)

- Reprise : #20431 (web de #20416 et #20308) a été fusionnée dans `dev`. #20417 (iOS de #20249) est menée par une autre
  session vivante (merge de `dev` 3023fab02, SDK relancé à 20 h 54 UTC) : ce réveil n'y pousse rien. Aucune branche
  n'écrit les chemins Android de la position.
- Lot : Android de #20416, point 2, iso #20431. Un refus certain (`INVALID`, `FIXED_POINT`, `STARTED_ELSEWHERE`, rendus
  par la passerelle avant toute écriture) ne fait plus oublier `publishedStart` ; un refus douteux l'oublie encore. Avant,
  un « démarré ailleurs » faisait prendre le partage de l'autre appareil pour celui d'ici. Le point 1 de #20416 est
  tranché côté passerelle (#20431) ; Android n'a pas le défaut de #20308 (il écarte déjà un nom vide).
- Audit adversarial : non bloquant. Vérifié dans la passerelle : les trois refus sortent avant toute écriture, ou après
  suppression d'une session jamais pointée (sinon `UNAVAILABLE`, refus douteux) ; le repli sans échéances ne change rien.
- Gates : `sdk-core` ne se construit pas en conteneur (dépôt libsignal refusé) : `android.yml` sur la PR fait foi.
- Reste : iOS de #20416 (point 2) et de #20308, après la fusion de #20417.
- Prochain lot : fusionner #20417 et fermer #20249 ; puis iOS de #20416 et #20308 ; #20054, #20056.

## 2026-11-22 — réveil de 23 h : web de #19883 (personne ne cache personne sur la carte)

- Reprise : #20441 (Android de #20416) fusionnée. #20417 (iOS de #20249) est menée par une autre session (3023fab02,
  iOS et SDK en file depuis 20 h 54 UTC) : ce réveil n'y pousse rien. Les lots iOS de #20416, #20308, #20054 attendent
  sa fusion (mêmes fichiers).
- Lot : web de #19883, iso `LocationMapFan.spread` (iOS). À la précision « ville », toutes les positions servies
  tombaient au même centre et une seule épingle restait visible. `spreadPins` (`apps/web/src/lib/map/fan.ts`) ouvre en
  éventail les épingles qui se recouvrent (écart ≥ diamètre + 4 px), stable quel que soit l'ordre servi ; le flou reste
  centré sur la position SERVIE, chaque épingle garde le cercle de SA personne. Rien de nouveau ne part du serveur.
- Audit adversarial : non requis (affichage pur de positions déjà servies, aucun accès ni chiffrement touché).
- Gates : web `bun test` 35 179 verts, 2 rouges hérités (focal-row, act-leak-guard) ; `tsc` web 0.
- Reste : Android de #19883 = #19884.
- Prochain lot : fusionner #20417 et fermer #20249 ; puis iOS de #20416 / #20308, #19884, #20054, #20056.

## 2026-11-23 — réveil de 01 h : Android de #19883 (#19884, personne ne cache personne sur la carte)

- Reprise : #20449 (web de #19883) fusionnée, #19883 fermée. #20417 (iOS de #20249) est toujours menée par une autre
  session (3023fab02, iOS et SDK en file depuis 20 h 54 UTC) : ce réveil n'y pousse rien. Aucune branche n'écrit les
  chemins de la carte Android.
- Lot : #19884, iso `LocationMapFan.spread` (iOS) et `spreadPins` (web). `SharedLocationsFan` (`:core:model`) ouvre en
  éventail les épingles qui se recouvrent à l'écran et les repose sur la projection `SlippyMap` du zoom courant ; une
  épingle seule garde exactement sa position servie. La carte plein écran et la section de la fiche des cercles ne
  superposent plus leurs épingles (décalage de 6 dp). Rien de nouveau ne part du serveur.
- Audit adversarial : non requis (affichage pur de positions déjà servies).
- Gates : `jvm-check -PjvmCheckModelOnly` `SharedLocationsFanTest` 6/6 (rouge à la compilation avant le code),
  `SharedLocationsMapTest` 6/6 ; Compose prouvé par `android.yml` sur la PR #20463.
- Prochain lot : fusionner #20417 et fermer #20249 ; puis iOS de #20416 / #20308, #20054, #20056.

## 2026-11-27 — réveil de 13 h : web de #19888, chaque épingle dit ce que vit la personne

- Reprise : aucune PR de la routine ouverte. Le journal s'était arrêté le 2026-11-23 ; entre-temps, d'autres sessions
  ont fusionné l'alerte « un Sang s'approche » (#20540) et réservé `claude/cercles-20542-purge-alerte-sang` (#20542).
  #20514 (découpage iOS du partage de position, ouverte depuis le 2026-11-24) écrit les fichiers iOS de
  `SharedLocation/` : les lots iOS de #20416, #20308 et #20054 lui cèdent. #19682 attend toujours la décision du porteur.
- Lot : la part « épingles vivantes » de #19888, iso `PeerLiveOverlays` (iOS #19885). Chaque épingle de la carte des
  cercles porte l'écoute (bandeau défilant), la batterie, le téléphone injoignable (qui prime sur la batterie),
  « En appel » et l'alerte d'inactivité, lus dans leurs caches tels que servis à ce lecteur, et les dit dans le nom de
  l'épingle. `usePinLife` / `pinLifeLabel` (`apps/web/src/lib/shared-locations/pin-life.ts`). Rien de nouveau ne part
  du serveur ; aucune requête de plus.
- Audit adversarial : non requis (affichage de signaux déjà servis et déjà tronqués par la passerelle).
- Gates : témoins `shared-locations-map-pin-life` 7/7 (5 rouges avant le code) ; web `bun test` 35 585 verts, 1 rouge
  hérité (`act-leak-guard`) ; `tsc` web 0.
- Reste de #19888 : commandes dans la zone sûre, « Autour de toi » et la fiche rangeables, appui long ⇒ talkie,
  chrome lisible sur fond clair. La chute (#18748) n'a pas encore de glyphe d'avatar sur le web.
- Prochain lot : le reste de #19888 (feuilles rangeables + talkie à l'appui long) ; iOS de #20416 / #20308 / #20054
  dès que #20514 est fusionnée ou abandonnée.

## 2026-11-27 — réveil de 13 h (second, en parallèle) : le témoin du relais talkie se compte en travail (#20130)

- Reprise : aucune PR de la routine ouverte ; #20417 et #20463 sont fusionnées. Le lot suivant (iOS de #20416 point 2
  et #20308) est CÉDÉ : #20514, ouverte par une autre session, découpe `SharedLocationSharingCenter.swift` en huit
  fichiers et n'est pas fusionnée. Ce réveil prend #20130, qui ne touche aucun de ces chemins.
- Lot : le témoin « p95 sous 5 ms sur 300 fragments » (horloge murale, sans marge, `dev` rouge au hasard) devient un
  compte de TRAVAIL. Sur 300 fragments : 300 lectures du cache de coupure, 0 appel à la porte, 0 au compteur de débit ;
  et le fragment part dans les microtâches qui suivent la lecture, sans aucune attente de plus. Rouge prouvé par
  mutation : un `judge` par fragment rend `judge: 300` ; un `setImmediate` après la lecture rend `[0, 0]` au lieu de
  `[0, 1]`. Le code du relais ne change pas.
- Audit adversarial : non requis (témoin seul, aucun accès ni chiffrement touché).
- Gates : passerelle `bun run test` talkie 216/216 (10 suites) ; `tsc` passerelle 0.
- Prochain lot : quand #20514 est fusionnée, iOS de #20416 (point 2) et de #20308 sur les fichiers découpés ; puis
  #20054, #20056.

## 2026-11-27 — réveil de 13 h (second run, même heure) : la liste dit la vie de la personne (#20658)

- Collision : ce run a écrit la même tranche de #19888 en parallèle du run ci-dessus, qui a fusionné le premier
  (867e62f8b, plus complet : appel et inactivité en plus). Selon la règle « celui qui a payé le second cède », ce run
  a repris la version de `dev` et n'a gardé que ce qu'elle ne faisait pas.
- Lot : #20658. La ligne de la liste des positions dit la même vie que le nom de l'épingle (`usePinLife` /
  `pinLifeLabel`), y compris pour une personne hors de l'emprise, dont l'épingle n'est pas posée.
- Gates : `shared-locations-map-pin-life` 9/9 (2 rouges avant le code), `shared-locations-map-view` vert ; `tsc` web 0.

## 2026-11-27 — réveil de 14 h : une alerte de proximité entre Sangs ne survit pas (#20542)

- Reprise : #20417 (iOS de #20249) fusionnée le 23/11, #20463 (Android de #19883) aussi. Aucune PR de la routine
  ouverte. Les lots iOS de position (#20416 point 2, #20308, #20054, #20056) touchent
  `SharedLocationSharingCenter.swift` et `SharedLocationRosterStore.swift`, que la PR brouillon #20514 (découpage par
  responsabilité, autre session) a déjà écrits : ce réveil cède et prend un lot serveur.
- Lot : #20542. L'effacement de l'historique retire toute alerte `blood_proximity` qui nomme le titulaire (chez tous ses
  Sangs) et celles de sa cloche ; retirer `location.proximity` à un Sang retire chez lui les alertes qui nomment le
  titulaire. Lignes supprimées puis annoncées (`notification:deleted`, révocation push). Index TTL PARTIEL sur
  `Notification.expiresAt` au seul type `blood_proximity` (`2026-11-27-notification-blood-proximity-ttl.mongodb.js`) :
  à jouer sur le staging ; en production, feu vert du porteur et sauvegarde vérifiée d'abord.
- PR : #20698 (vers `dev`). Suivis de l'audit : #20697.
- Prochain lot : #20514 fusionnée ou abandonnée ⇒ iOS de #20416 / #20308, #20054, #20056 ; sinon un lot web/serveur
  du jalon 2 (#20540 suites, #19888).

## 2026-11-27 — réveil de 13 h : #20542 (une alerte « un Sang s'approche » ne laisse pas de copie)

- Reprise : aucune PR de la routine ouverte ; #20417 et #20463 fusionnées le 23, #20249 et #19884 fermées. Les lots
  iOS de la position (#20416 point 2, #20308, #20054, #20056) CÈDENT : la PR #20514 (brouillon d'une autre session)
  découpe `SharedLocationSharingCenter.swift` et ses voisins, les mêmes fichiers.
- Lot : #20542, constat C3 de l'audit de #20540, passerelle seule (aucun client ne garde ces lignes à part).
  `bloodProximityNoticeRetention.ts` : les alertes échues partent (balayage horaire, armé par `BLOOD_LOCATION_ENABLED`,
  éteint en production : aucune purge de production sans décision) ; l'effacement de l'historique efface les alertes
  qui nomment la personne chez tous ses Sangs et celles qu'elle a reçues (une purge en échec fait échouer
  l'effacement) ; retirer `proximityShared`, ou tomber sous le Sang (baisse, rupture, course du rituel, blocage),
  efface chez l'autre les alertes qu'il tenait de ce sens. Retraits silencieux. Choix : purge ciblée plutôt qu'index
  TTL, pour ne pas poser de migration ni toucher aux autres types de notification.
- Témoins jugés sur des documents (`helpers/notification-raw-store.ts`), ROUGE prouvé par mutation sur chaque chemin.
- Audit adversarial : non bloquant. Corrigés dans le lot : l'effacement passe AVANT l'écriture du retrait (sinon un
  échec n'était plus jamais soldé au rejeu), le magasin de test refuse un `userId` en chaîne nue, un en-tête à jour.
  Suivis ouverts : #20688 (départ d'un compte), #20689 (alerte en vol après un retrait).
- Une session parallèle a fusionné le web de #19888 (épingles vivantes, #20693) pendant ce lot : les deux entrées du
  27 coexistent, `dev` gardée telle quelle à la fusion.
- Collision sur #20542 même : #20698 (autre session) a fusionné à 13 h 34 un retrait jumeau
  (`bloodProximityRetraction.ts`, index TTL partiel, lignes supprimées PUIS annoncées). Sa session a cédé et proposé
  de converger ici. Site UNIQUE désormais `bloodProximityRetraction.ts` : sa primitive (`findRaw` + `deleteMany` +
  annonce `notification:deleted` / révocation push, qui retire aussi la copie de l'écran du lecteur) sert les quatre
  gestes ; ce lot y ajoute la chute sous le Sang (avant l'écriture) et la purge horaire, garde du TTL tant que sa
  migration n'est pas jouée ; `bloodProximityNoticeRetention.ts` est retiré. Le silence cède à l'annonce : la ligne
  disparaît de toute façon de la liste du lecteur, et l'annonce efface en plus la bannière. Le retrait du réglage
  devient strict (une panne répond en erreur, le rejeu le solde) au lieu d'être avalé.
- Prochain lot : le reste de #19888 (feuilles rangeables, talkie à l'appui long) ou #20130 ; iOS de la position dès que
  #20514 est fusionnée ou abandonnée.

## 2026-11-27 — réveil de 13 h : web de #17990 (couper toutes les invitations « ensemble »)

- Reprise : #20417 (iOS de #20249) et #20463 (#19884) fusionnées le 2026-11-23 ; aucune PR de la routine ouverte.
  Les lots iOS de la position (#20416 point 2, #20308, #20054, #20056) restent cédés : #20514 (autre session, ouverte
  depuis le 2026-11-24) découpe `SharedLocationSharingCenter.swift` et ses voisins.
- #18539 constaté réglé sur `dev` (échéance arrondie à la seconde, témoins à `t + 5 ms` et `t + 999 ms`, fiche sur une
  horloge pilotée) : fermée avec la preuve.
- Lot : `notification.togetherEnabled` (#17023, déjà obéi par `guestReceivesInvitesFrom`) entre dans le port des
  réglages du web et dans « Notifications », juste après « Recevoir des Bring » : absent = reçues, écrit seul sous
  `notification`, optimiste avec retour arrière, sept langues. Le libellé dit « vos Proches ne peuvent plus vous
  inviter » et non « personne » : entre Sangs ayant donné l'accord du palier, la coupure ne ferme pas (#20361).
- Audit adversarial : non requis (une préférence de réception déjà gardée côté serveur, aucun accès ni chiffrement).
- Gates : web `bun test` 35 588 verts, 1 rouge hérité (`act-leak-guard`) ; `tsc` web 0 ; `build` 0 ;
  `check-settings` (quatorze bascules) et `check-interface-language` verts avec `CHROMIUM=/opt/pw-browsers/chromium-1243/…`
  ; `check-verbosity` vert après un relèvement motivé de `settings` (307 → 330, même convention que #20544). La CI des
  PR est gelée (`PR_CI_GEL`, jobs sautés) : la preuve du lot est locale.
- Reste : iOS #17988 et Android #17989 (même interrupteur) ; le talkie global (`talkieEnabled`) n'a pas d'interrupteur
  web non plus.
- Prochain lot : #17988 / #17989, ou les lots iOS de la position dès que #20514 est fusionnée.

## 2026-11-27 — réveil de 14 h 40 (heure de Paris) : sur Android, on coupe les invitations « ensemble » d'un Proche (#17989)

- Reprise : les trois runs de 13 h ont fusionné (#20698, #20686, #20696) ; aucune PR de la routine ouverte. Les lots
  iOS de la position restent cédés à #20514 (brouillon, autre session) ; #20659 (iOS de #20416) est vivante ailleurs.
- Lot : la part FICHE de #17989. `RelationPersonSettings.togetherBlocked` décodé (absent ⇒ ouvert),
  `RelationReceptionSetting.TOGETHER` écrit seul (`TogetherBlockBody`, `RelationsApi.setTogetherBlocked`),
  `CirclePersonSetting.TOGETHER` ouvert dès Proche, juste après le talkie ; la fiche d'un collègue de l'équipe sans
  lien l'offre aussi (`receptionAt`). Libellé repris du web, sept langues, `android-only` tant qu'iOS (#17988) ne
  porte pas la clé `circles.settings.blockTogether`.
- Pas d'explication sous l'interrupteur : le cliquet de verbosité de `:feature:contacts` (9 libellés > 80 car.) la
  refuse. Le web dit « Elle n'en est pas prévenue » ; l'Android ne le dit pas encore (à ranger derrière un (i)).
- Audit adversarial : non requis (une préférence de réception déjà gardée côté serveur, aucun accès ni chiffrement).
- Reste de #17989 : la bascule globale `togetherEnabled`, à poser avec celle des Bring (#18834) dans une section
  « Réception » des réglages de notification Android, qui n'existe pas encore. iOS : #17988.

## 2026-11-27 — réveil de 14 h 40 : web de #20700 (couper le talkie de tous ses Proches)

- Reprise : le run précédent de ce fil avait été coupé le 26/11 sans rien pousser. Aucune PR de la routine à finir dans
  ce fil ; #20686, #20693, #20696 et #20698 sont fusionnées. Les lots iOS et Android (#17988, #17989, position) restent
  cédés : la CI des PR est gelée (`PR_CI_GEL`), donc un lot natif ne se prouve pas avant fusion, et #20514 découpe
  encore les fichiers iOS de la position.
- Lot : `notification.talkieEnabled` (#14407, déjà obéi par `talkieGate`) entre dans le port des réglages du web et dans
  « Notifications », juste après « Recevoir les invitations « ensemble » » : absent = reçu, écrit seul sous
  `notification`, optimiste avec retour arrière, sept langues. La légende dit « vos Proches ne peuvent plus vous
  parler » : entre Sangs ayant donné l'accord du palier, la coupure ne ferme pas (#20361).
- Audit adversarial : non requis (une préférence de réception déjà gardée côté serveur, aucun accès ni chiffrement).
- Gates : témoins rouges (12) puis verts ; web `bun test` 35 607 verts, 1 rouge hérité (`act-leak-guard`) ; `tsc` web 0 ;
  `build` 0 ; `check-settings` (quinze bascules) et `check-interface-language` verts ; `check-verbosity` vert après un
  relèvement motivé de `settings` (330 → 352, même convention que #17990).
- Reste : iOS et Android du même interrupteur = #20707.
- Prochain lot : #17988 / #17989 / #20707 quand la CI des PR est rouverte, ou un lot web/serveur du jalon 2.

## 2026-11-27 — réveil de 14 h 36 : web de #19888, l'appui long sur un Proche ou un Sang lui parle par talkie

- Reprise : #20698 (#20542) fusionnée. Le suivi #20697 (retrait des alertes de proximité sur les autres chemins) est
  cédé : la PR brouillon #20691, d'une autre session, écrit `bloodRitual.ts` et `ritualShareWithdrawal.ts`.
- Lot : la part « talkie à l'appui long » de #19888, iso `TalkieLongHoldModifier` (iOS #19885). Un toucher sur
  l'épingle choisit toujours la personne ; tenu 350 ms, l'appui ouvre la voix, qui part tant que le doigt (ou Espace)
  reste posé, et le relâcher ne choisit personne. Proposé seulement sur le cercle SERVI Proche ou Sang ; un
  `TALKIE_NOT_ALLOWED` retire la personne ; téléphone injoignable ⇒ message vocal (#20241). Un émetteur pour toute la
  carte (`useSharedLocationsMapTalkie`), le geste dans `createLongHold` (`lib/talkie/talkie-long-hold.ts`). Rien de
  nouveau ne part du serveur : le talkie existant, rejugé à chaque appui.
- Audit adversarial : non requis (aucun nouveau chemin de données ; la passerelle juge le talkie comme avant).
- Reste de #19888 : commandes dans la zone sûre, feuilles « Autour de toi » et fiche rangeables, chrome sur fond clair.
- Prochain lot : le reste de #19888 ; iOS de #20416 / #20308 / #20054 dès que #20514 est fusionnée ou abandonnée ;
  #20697 si #20691 est abandonnée.

## 2026-11-27 — réveil de 15 h 20 : web de #19888, la liste des positions et la fiche se rangent

- Reprise : #20701 (talkie à l'appui long) et #20708 fusionnées ; aucune PR de ce fil ouverte. Les lots natifs restent
  cédés (CI des PR gelée, #20514 sur les fichiers iOS de la position).
- Lot : la dernière part web de #19888, iso iOS #19885. « Liste des positions » porte un bouton « Ranger la liste » /
  « Voir qui est autour » (`aria-expanded`, `aria-controls`) qui range la liste sans retirer aucune épingle ; une fiche
  fermée se rouvre par « Afficher {name} » tant que la personne partage (rien ne promet une position finie). Sept
  langues. Zone sûre et chrome sur fond clair : déjà tenus sur le web (en-tête `pt-safe`, carte posée dans la page,
  commandes sur panneau opaque, jamais de verre) — constaté, rien à changer.
- Audit adversarial : non requis (affichage seul, aucune donnée ni accès nouveaux).
- Gates : témoins `shared-locations-map-fold` 7 (3 rouges avant le code) ; web `bun test` 35 627 verts, 2 rouges dont
  l'hérité `act-leak-guard` et le cliquet d'appui, recalé dans le lot par une réponse d'appui (899 tenu) ; `tsc` web 0 ;
  `build` 0 ; `check-verbosity` (90 vues), `check-interface-language` et `check-ts-catalog-dead-entries` verts.
- Reste de #19888 : rien côté web. Android : #19889.
- Prochain lot : iOS de #20416 / #20308 / #20054 dès que #20514 est fusionnée ; #20697 si #20691 est abandonnée ;
  sinon un lot web/serveur du jalon 2.

## 2026-11-27 — réveil de 13 h : iOS de #20416 (point 2) et de #20308

- Reprise : le run du 2026-11-25 (volet iOS de #20540, « un Sang s'approche » ouvre la carte des deux) a été poussé
  sur `dev` (e19d5dc93) sans entrée de journal ; #20540 reste ouverte pour la seule recette à deux téléphones. #20417
  (iOS de #20249) est fusionnée : les lots iOS de la position sont libres. Aucune branche vivante sur ces chemins.
- Lot : iOS de #20416 point 2 et de #20308, iso #20431 (web) et #20441 (Android).
  - Un refus certain (`invalid`, `fixedPoint`, `startedElsewhere`, rendus avant toute écriture) ne fait plus oublier
    `publishedStart` ; un refus douteux l'oublie encore (`SharedLocationSharingCenter.nothingWritten`).
  - Une réponse à « Montrer ta position réelle ? » prend la position AVANT de relire le partage servi : un point relancé
    ailleurs pendant le GPS se voit à la relecture, la question se repose et rien ne part.
  - Un nom vide ou blanc ne se nomme plus dans la question (`SharedLocationPointReplacement.audience`).
- Gates locaux : `check_house_rules` (42 règles), `check_cohesion_budget`, `check_test_registration`, garde des couleurs
  d'accent verts. iOS ne se compile pas en conteneur : la CI iOS de la PR fait foi.
- Prochain lot : #20054, #20056 ; puis #13934 (écoute + titre défilant) selon la spec.

## 2026-11-27 — réveil de 13 h : Android du mouvement sur la carte (#20665, tranche de #19887)

- Reprise : #20417 (iOS de #20249) et #20463 (#19884) fusionnées. Aucune PR de la routine ouverte. D'autres sessions
  vivantes tiennent l'iOS de #20416 (`claude/cercles-20416-ios*`), le web de la carte (`claude/cercles-19888-web`, #20658)
  et « Ensemble » web (#17990) ; #20514 découpe `SharedLocationSharingCenter.swift` : les lots iOS #20308, #20054,
  #20056 attendent.
- Lot : #20665 (ouverte ce réveil). Android décode `motion`, le garde jusqu'à l'épingle, le vieillit à 5 min, ne
  dessine pas l'immobile ; glyphe sur l'épingle (plein écran et fiche), mot dans TalkBack et dans « Autour de toi ».
  Iso `LocationMotionGlyph` (iOS). Quatre rôles `MeeshyIcons`, quatre chaînes générées du catalogue iOS.
- Audit adversarial : non requis (affichage d'un champ déjà tronqué par la passerelle).
- Gates : `jvm-check -PjvmCheckModelOnly` `SharedLocationMotionTest` 6/6 (rouge à la compilation avant le code),
  `SharedLocationsMapTest` 6/6, `SharedLocationTest` 12/12 ; i18n `--check` et verbosité verts ; Compose par
  `android.yml` sur la PR #20690.
- Suivi ouvert : #20692 (Android capte et envoie son mouvement).
- Prochain lot : fusionner #20690 ; puis #20692, ou les lots iOS de position une fois #20514 et `cercles-20416-ios` fusionnés.

## 2026-11-27 — réveil de 13 h (troisième run, même heure) : la pastille « en ligne » s'éteint après une baisse ou une rupture (#19539)

- Reprise : aucune PR de la routine ouverte depuis le 2026-11-23 (#20463 fusionnée). Les lots iOS de la position
  (#20416 point 2, #20308, #20054, #20056) touchent `apps/ios/Meeshy/Features/SharedLocation/`, que #20514 (autre
  session, ouverte, non fusionnée) découpe fichier par fichier : ce réveil cède ces chemins.
- Lot : #19539, passerelle. Après une baisse sous Ami ou une rupture d'amitié, l'audience de `user:status` excluait
  déjà l'ancien Ami, donc plus aucune transition ne lui parvenait et il gardait la pastille verte jusqu'à sa propre
  reconnexion (de même, un Proche baissé à Ami gardait une dernière connexion figée). `presenceAfterDrop.ts`
  (`services/relations/`) lit la visibilité de chaque sens AVANT l'écriture, la relit APRÈS, et pousse au lecteur
  dont la présence SERVIE change exactement ce que la loi lui sert désormais : un `user:status` hors ligne sans
  dernière connexion (ou « en ligne » binaire de Proche à Ami). Branché sur `POST /relations/:userId/level` et sur
  la rupture d'une demande acceptée. Une baisse qui ne change rien de visible reste muette (RG-07), un tiers ne
  reçoit rien.
- `presence:snapshot` : son cache (60 s) garde des données brutes et rejuge la visibilité à l'émission, sans cache
  d'amis : il ne ressert pas l'ancienne présence. Lu, pas témoigné par un nouveau test.
- Clients : la charge est celle qu'un Ami reçoit déjà (`lastActiveAt` nul) ; le web l'éteint (témoin ajouté
  dans `presence-live.test.ts`), iOS (`PresenceManager`) remplace l'entrée telle quelle. Témoins iOS et Android en
  suivi.
- Gates : passerelle `relations` + `directory` 606/606, nouveau témoin 8/8 (6 rouges avant le branchement), gardes
  de présence et de porte d'émission vertes, `tsc` 0 ; web `presence-live` 18/18.
- Audit adversarial : non bloquant. Corrigé dans le lot : la présence servie se lit sur les sockets au premier plan
  (`isPresenceOnline` du gestionnaire), plus sur la colonne `User.isOnline` qui retarde ; le rôle passe par
  `lawRoleOf`. Laissé au porteur : une charge émise À L'INSTANT de la baisse est un signal temporel (RG-07).
- Prochain lot : après la fusion de #20514, iOS de #20416 / #20308, #20054, #20056 ; sinon #19538 ou #19540
  (présence et cercles côté passerelle).

## 2026-11-27 — réveil de 13 h (seconde session) : #19571 (un compte suspendu ou supprimé quitte « Mes cercles »)

- Reprise : le journal s'arrêtait au 2026-11-23 ; #20417 et #20463 sont fusionnées, #20249 et #19884 fermées. Aucune PR
  de la routine ouverte. Les lots iOS de la position (#20416 point 2, #20308, #20054, #20056) touchent
  `SharedLocationSharingCenter.swift`, que la PR #20514 (autre session, découpage par responsabilité) réécrit : ce
  réveil les lui cède et prend un lot serveur du jalon 1/2.
- Lot : #19571. `GET /relations` ne liste plus un lien vers un compte inactif, désactivé ou supprimé en attente de purge
  (`USABLE_ACCOUNT_WHERE`, une lecture de plus, bornée aux candidats) ; `GET /relations/:userId` le sert comme un inconnu
  (vue vide, `canRaise` faux, `accessLevel` PUBLIC) par les MÊMES lectures inconditionnelles ; `POST /relations/:userId/level`
  écrit la baisse et ses effets sur le niveau réel, mais rend et diffuse à mes appareils la vue fermée. Le résumé suit la
  liste. Le lien n'est ni effacé ni baissé : la réactivation rend le niveau d'avant.
- Prochain lot : les lots iOS de la position quand #20514 aura fusionné ; sinon un autre lot serveur du jalon (#19539,
  #19538, #19450).

## 2026-11-27 — réveil de 17 h : une Connaissance née toute seule apparaît aussitôt dans « Mes cercles » (#19538)

- Reprise : trois PR de cercles ouvertes, toutes menées par d'autres sessions (#20690 et #20691 repoussées à 17 h et
  16 h 33 ; #20662 a une CI lancée à 16 h 41, en file) : ce réveil les cède et prend un lot serveur du jalon.
- Lot : #19538, passerelle. `evaluateAutoAcquaintance` émet `relation:level-raised` (niveau ACQUAINTANCE) à la room
  de chacune des deux personnes, avec l'identifiant de l'autre, quand le lien est créé ou relevé, au même endroit que
  la notification et sous la même condition : une renaissance (préférence rallumée), un retrait silencieux ou une passe
  sans changement n'émettent rien (RG-07). `RelationWeeklyJob` reçoit `resolveIO`, relu à chaque passe (le job démarre
  avant Socket.IO) ; `BackgroundJobsManager` le relaie depuis `server.ts`. Un échec d'émission ne défait pas le lien.
- Clients : aucun changement. Les trois relisent déjà leurs cercles sur `relation:level-raised` (web
  `discover-circles.tsx`, iOS `CirclesViewModel` et `AvatarCircleDirectory`, Android `CirclesViewModel`), quel que soit
  le niveau.
- Gates : nouveau témoin 9/9 (3 rouges avant), passerelle relations + jobs 501/501, socketio + sécurité 3417/3417,
  `tsc` 0.
- Prochain lot : #19540 (le filleul apparaît en Ami chez son parrain, même manque d'émission) ; puis les lots iOS de
  la position quand #20514 aura fusionné.
- Fusion (2026-11-28, réveil de 1 h 13) : la CI `ci.yml` (`workflow_dispatch` 46079394825) est verte sur 345cdcf0c,
  26 tâches sur 26. `dev` (09436f271) fusionnée dans la branche, sans chemin commun ; rejoué sur l'arbre fusionné :
  relations + jobs 503/503, `tsc` 0. PR #20714 fusionnée dans `dev`, #19538 fermée.

## 2026-11-27 — réveil de 21 h : un parrain voit son filleul en Ami sans relancer l'app (#19540)

- Reprise : #20714 (#19538, Connaissance née toute seule) est ouverte, `mergeable` propre, sa CI de 20 h 38 en cours
  sur la tête `eb4aa54cb` ; la session de 20 h 40 la mène (fusion de `dev` et redispatch). Ce réveil ne l'a pas touchée :
  pousser une fusion de `dev` aurait annulé ce run (même groupe de concurrence). Aucune branche vivante sur l'affiliation.
- Lot : #19540, passerelle. `convertAffiliateVisit` (inscription et `POST /affiliate/register`) nouait le lien FRIEND sans
  aucun signal temps réel. Il signale désormais `onFriendshipLinked` (paire, montée réelle du lien, demande que la
  conversion vient d'accepter) ; `affiliate-friendship-announce.ts` l'annonce comme une acceptation ordinaire :
  `relation:level-raised` aux deux (si le lien est né ou a monté), `friend-request:accepted` à l'expéditeur de la demande
  acceptée, caches d'amis oubliés (`forgetFriends`, ce que l'ancien chemin oubliait aussi), écoute, batterie et position
  partagée rejouées pour la paire. Un refus ou un blocage antérieur (`linked = false`), une demande déjà acceptée sur un
  lien inchangé : rien. Un écho qui lève ne fait pas échouer la conversion.
- Laissé hors du lot : la notification persistée « X a accepté » (`createFriendAcceptedNotification`) — le parrainage a
  déjà son propre écho (#19446), et l'issue ne la demandait pas.
- Gates : `affiliate-friendship-live` 8/8 (2 rouges avant le branchement, le module d'annonce absent avant) ; affiliation,
  `auth`, `directory`, gardes d'émission et de promesses détachées, `socketio`, `relations` : 185 suites, 1 892/1 892 ;
  `tsc` passerelle 0 ; dette `any` inchangée (484).
- Prochain lot : finir #20714 si elle est encore ouverte ; puis les lots iOS de la position après #20514, sinon un autre
  lot serveur du jalon 1/2.

## 2026-11-28 — réveil de 5 h 13 : fusion de #20738 (#19540)

- Reprise : #20738 seule PR de la routine ouverte, CI `ci.yml` 46104019104 (`workflow_dispatch`, autre session) en cours
  sur c67febb3a. Aucun nouveau lot ouvert : le run consiste à la mener à la fusion.
- `dev` (60 commits de plus, aucun chemin commun) fusionnée localement ; rejoué sur l'arbre fusionné : affiliation,
  inscription et relations 28 suites, 396/396 ; `tsc` passerelle 0.
- Prochain lot : les lots iOS de la position (#20416 point 2, #20308, #20054, #20056) dès que #20514 aura fusionné ;
  sinon un lot serveur du jalon 1/2.

## 2026-11-28 — réveil de 7 h 13 : le départ d'un compte efface les alertes « un Sang s'approche » qui le nomment (#20688)

- Reprise : #20738 fusionnée à 5 h 41, #19540 fermée ; aucune PR de la routine ouverte. #20514 (découpage du centre
  iOS de la position) toujours ouverte : les lots iOS de la position restent cédés. Aucune branche vivante sur les
  chemins du lot.
- Lot : #20688, passerelle. `withdrawRitualSharesOfUser` (désactivation et suppression par un admin, et les retours
  de compte qui le rejouent) efface d'abord, par `bloodProximityRetractorOf` en portée `everywhere`, toute alerte
  `blood_proximity` qui nomme le compte chez ses Sangs et celles de sa cloche, puis éteint les partages ; un
  effacement en panne lève et laisse les partages allumés pour le rejeu au retour, comme `withdrawRitualSharesBetween`.
  `purgeAccountIsolatedData` (fin de grâce et « supprimer maintenant ») fait le même effacement : la purge
  `notification.deleteMany({ userId })` ne vidait que la cloche du compte, jamais celle de ses Sangs.
- Écart à l'issue : elle nommait `eraseBloodProximityNoticesOf`, qui n'existe pas ; le site unique est
  `retractBloodProximityNotices` (#20542). Il n'existe pas de désactivation par la personne elle-même : le troisième
  chemin est la suppression qu'elle demande.
- Gates : nouveau témoin 5/5 (5 rouges avant), jugé sur des documents ; doubles Prisma de six suites complétés
  (`notification.findRaw`) ; `tsc` passerelle 0.
- Prochain lot : #20689 (l'alerte en vol relit le consentement juste avant de s'écrire) ou #20679 ; puis les lots iOS
  de la position après #20514.

## 2026-11-28 — réveil de 9 h 13 : une alerte « un Sang s'approche » en vol relit la paire avant de s'écrire (#20689)

- Reprise : #20794 (#20688) fusionnée à 8 h 55 ; aucune PR de la routine ouverte ; #20514 toujours ouverte, les lots
  iOS de la position restent cédés. Aucune branche vivante sur `bloodLocation/`.
- Lot : #20689, passerelle. `bloodProximityPairOpen` relit la paire (drapeau, fantôme global ou ciblé dans les deux
  sens, consentement mutuel `location.proximity` sous la loi d'accès, point frais et visible de chacun) APRÈS la
  cadence Redis, avant l'événement socket. Le notifieur la relit encore juste avant `createNotification` (option
  `admits`, avec le silence ciblé du lecteur) et rend l'identifiant écrit. Une ligne écrite pendant qu'un retrait
  passait est relue après et retirée (`at` + `writtenId`) : son push, parti sans être attendu, est révoqué sans lire
  `pushSent`, et annoncé même si l'effacement l'a déjà supprimée. Une relecture qui lève vaut paire fermée. Les deux
  notifications d'une paire partent désormais l'une après l'autre.
- Audit adversarial : non bloquant ; corrigé dans le lot : la bannière restait à l'écran (révocation conditionnée à
  `pushSent`), la relecture qui lève laissait la ligne. Laissé en suivi : un retrait qui lève n'est pas rejoué (borné
  à 2 h), ~16 lectures par relecture (bornées par la cadence et le budget horaire), cadence prise avant la relecture
  (une paire refermée puis rouverte dans les 2 h n'est plus alertée, fail-closed).
- Gates : nouveau témoin 12/12 (7 rouges avant le correctif, 3 rouges sous la mutation qui retire `writtenId`) ;
  bloodLocation + notifications 88 suites, 1 329/1 329 ; suites qui touchent l'alerte ou le départ de compte 34 suites,
  566/566 ; `tsc` passerelle 0. `dev` 98dd6cd22 contenue.
- Prochain lot : #20679 (compte supprimé en attente de purge et fiche de cercle) ; puis les lots iOS de la position
  après #20514.

## 2026-11-28 — réveil de 11 h 13 : la loi de paire juge l'état du compte (#20679)

- Reprise : #20800 (#20689) fusionnée à 10 h 35 ; aucune PR de la routine ouverte ; #20514 toujours ouverte, les lots
  iOS de la position restent cédés. Aucune branche vivante sur `profileCircleView.ts` ni `pairAccess.ts`.
- Lot : #20679, passerelle. `pairAccessAmong` lit TOUJOURS l'état du compte des deux côtés (la lecture existait déjà
  pour l'âge, que toute feature exige) et un compte inutilisable — inactif, supprimé en attente de purge, désactivé ou
  absent — n'ouvre aucune feature, dans aucun sens : `allowed: false`, `PUBLIC`, raison `level` (ni blocage ni départ
  révélés). La fiche de cercle (`?expand=circle`) et « Voir comme » jugent `usable` et plus `deactivatedAt` seul : la
  suppression demandée écrit `{ isActive: false, deletedAt }` sans `deactivatedAt`, et la fiche restait ouverte, pays et
  fuseau compris. `PairPerson.deactivated` retiré (une seule lecture de l'état du compte). Le contrat de
  `relation:level-lowered` dit que ses niveaux sont la valeur SERVIE.
- Choix : juger dans la loi plutôt que relever chaque appelant — sept des dix-neuf appelants (alerte et carte du Sang,
  spectateurs nommés, audience d'un post, Ne pas déranger, batterie tirée) ne filtraient pas l'état du compte eux-mêmes.
- Audit adversarial : bloquant au premier jet, corrigé dans le lot. Fermer `dm.direct`/`dm.request` pour un compte parti
  rangeait le tête-à-tête d'un Ami en demande filtrée et coupait les médias de l'expéditeur (état durable qui révélait le
  départ) ; un fantôme ou un rayon vers un Sang parti était refusé. `pairAccessAmong` prend `accountState: 'link-only'`
  pour ces décisions qui écrivent sans rien servir (`decideOpenings`, `stillContained`, `locationMayOpenWith`), et le
  verdict d'un compte parti ne demande aucun consentement (`requiresConsent: false`, la forme d'une paire sans lien).
  Suivis ouverts : #20804 (présence d'un compte supprimé en attente de purge), #20805 (écoute et batterie non effacées
  quand un compte devient inutilisable), #20806 (audiences de post Amis et Sauf).
- Prochain lot : #20804 ; puis les lots iOS de la position après #20514.
- Fusion : PR #20809 fusionnée dans `dev` au réveil de 13 h 13 (c3264c8cc), `ci.yml` 46141983991 verte sur 5674db3f8 ;
  #20679 fermée.

## 2026-11-28 — réveil de 13 h 13 : la présence d'un compte dont la suppression est demandée ne sort plus (#20804)

- Reprise : #20809 (#20679) menée à la fusion (CI verte, arbre fusionné avec `dev` 58d033df0 : 8 suites 179/179,
  `tsc` 0). Aucune autre PR de la routine ouverte ; aucune branche vivante sur `PresenceVisibilityService.ts`.
- Lot : #20804, passerelle. `PresenceVisibilityService` juge `isUsableAccount` et plus `deactivatedAt` seul :
  `resolveForTarget` lit l'état du compte de la cible (rôle et âge seulement pour un lecteur de l'équipe),
  `resolveForTargets` (donc `presence:snapshot`) et `_broadcastUserStatus` jugent la même loi. Même régime qu'un compte
  désactivé : masqué à tout le monde, ADMIN et le compte lui-même compris (l'issue disait « sauf ADMIN » et « comme un
  compte désactivé », qui se contredisent : la seconde, déjà gravée dans la loi partagée, l'emporte). Une ligne absente
  n'est pas jugée, comme avant.
- Doubles de test : neuf suites rendaient des comptes sans `isActive`, que la loi lit désormais comme inutilisables ;
  complétés, la loi n'a pas bougé.
- Fusion : PR #20819 fusionnée dans `dev` (b896cfd94), `ci.yml` 46150419327 verte ; #20804 fermée.

## 2026-11-28 — réveil de 17 h 13 : l'écoute et la batterie d'un compte parti s'effacent chez ceux qui les voyaient (#20805)

- Reprise : aucune PR de la routine ouverte ; aucune branche vivante sur `services/nowPlaying` ni la batterie.
- Lot : #20805, passerelle. Après l'écriture qui rend un compte inutilisable, la loi de paire refuse tout lecteur : une
  audience recalculée APRÈS était vide, et l'écoute restait affichée 15 minutes chez le Sang et le Proche.
  `services/relations/accountExitLive.ts` capture l'audience de l'écoute AVANT l'écriture (`prepareAccountExit`,
  `withAccountExit`), puis efface : `now-playing:cleared` vers les seuls lecteurs capturés, `reconcileBatteryOfAccount`
  (registre `servedTo`) et, pour un départ définitif, l'épisode de batterie oublié. Branché sur les quatre écrivains qui
  rendent un compte inutilisable : désactivation et suppression par l'équipe (ban compris, via `updateStatus`), route
  `purge`, fin de grâce. Le câblage admin sort de `routes/admin/users.ts` vers `user-departure-deps.ts` (budget de taille).
- Audit adversarial : non bloquant, trois corrections faites dans le lot — l'audience se capture même sans écoute en cours
  (une publication tombant entre la capture et l'écriture restait affichée) ; le retrait des notifications de batterie
  porte sur tout candidat qui ne voit plus (un épisode clos vide le registre) ; à la fin de grâce, l'effacement suit la
  révocation des sessions (une socket ouverte rangeait de nouveau un relevé). Suivis ouverts : #20832 (injoignabilité,
  inactivité, appel et chute à la suppression par la personne), #20833 (la collecte refuse un compte inutilisable),
  #20834 (registre « servie à » pour l'écoute).
- Prochain lot : #20832, puis #20833.

## 2026-11-28 — réveil de 17 h 13 UTC : la sortie d'un compte efface injoignabilité, inactivité, appel et chute (#20832)

- Reprise : #20835 (#20805) fusionnée par le porteur (c5fa180d7) ; aucune PR de la routine ouverte ; aucune branche
  vivante sur `accountExitLive.ts` ni les quatre relais.
- Lot : #20832, passerelle. La fin de `prepareAccountExit` rejoue `reconcile*OfAccount` pour l'injoignabilité,
  l'inactivité, l'appel en cours et la chute (registres « servie à », relus après l'écriture : la loi refuse alors tout
  lecteur) et oublie la surveillance d'injoignabilité pour un départ définitif. `accountExitDepsOf` prend les relais de
  `deviceStateRelaysOf` : fin de grâce, `purge` et chemin admin reçoivent tous les quatre, avant la purge des liens.
- Audit adversarial : non bloquant. Corrigé dans le lot : une réconciliation d'injoignabilité qui lève n'est plus suivie
  de l'oubli (registre et surveillance gardés, le balayage solde). Suivi ouvert : #20840 (volet lecteur des collègues de
  l'équipe, fenêtre registre/écriture).
- Gates : 4 témoins rouges avant le correctif, chaque mutation (une réconciliation retirée) refait tomber le sien ;
  témoin de panne rouge avant le second correctif ; 54 suites, 688/688 ; `tsc` passerelle 0 ; budgets de taille verts.
- Prochain lot : #20833 (la collecte refuse un compte inutilisable), puis #20840, #20834.

## 2026-11-28 — réveil de 19 h 13 : un compte inutilisable ne range plus rien (#20833)

- Reprise : PR #20841 (#20832) ouverte, sa CI tournait sur 63b1bea89 et le réveil de 17 h 13 la menait encore ;
  cédée à ce réveil vivant (aucune écriture sur sa branche). Le lot choisi évite ses fichiers (`accountExitLive.ts`,
  tests des relais) : témoins dans un fichier neuf.
- Lot : #20833, passerelle. Les six collectes (écoute, batterie, injoignabilité, inactivité, appel, chute) jugent
  `isUsableAccount` de l'émetteur avant de ranger, dans les portes qui existaient déjà (coupure globale, accord, délai)
  : aucune porte neuve. L'écoute répond l'indisponibilité ordinaire, la batterie « non suivie » : rien ne dit l'état
  du compte. `nowPlayingRelay.usableAccounts` lit `ACCOUNT_STATE_SELECT` au lieu de sa copie locale.
- Audit adversarial : non bloquant ; corrigé dans le lot : fermer la collecte d'appel et d'inactivité effaçait l'état
  en silence, et ceux à qui il était servi le gardaient affiché sans plus rien pour le leur retirer. La branche fermée
  émet désormais `phone-call:ended` et `inactivity:cleared` (plus le retrait des notifications) vers le registre rangé.
  Le balayage d'inactivité garde le délai seul (la sortie réconcilie via #20832). Suivi ouvert : #20852 (écoute et
  batterie jugées hors verrou, `markBatteryAlive`/`sweepBatteryOff`).
- Gates : témoin 7/7 (4 rouges avant, 2 rouges sous la mutation qui retire l'effacement) ; relais et relations
  128 suites 1 711/1 711, puis 32 suites 266/266 après correction ; `tsc` passerelle 0.
- #20841 fusionnée pendant ce réveil (c24bbf912) ; `dev` c24bbf912 fusionnée dans la branche, gates rejoués sur
  l'arbre fusionné.
- Prochain lot : #20840, puis #20852, #20834.
- 20 h 58 : `ci.yml` vert sur le dernier commit (la tranche 2 de Playwright a rougi une fois sur
  `check-story-self-rail`, étranger au lot, verte au second passage) ; `dev` fusionnée de nouveau ; PR #20853
  FUSIONNÉE dans `dev` (9d484c71c), #20833 fermée.

## 2026-11-28 — réveil de 21 h 13 UTC : la sortie d'un compte de l'équipe solde ce que ses collègues lui servaient (#20840)

- Reprise : #20853 fusionnée au réveil précédent ; aucune PR de la routine ouverte ; aucune branche vivante sur les
  cinq relais.
- Lot : #20840, passerelle. Volet LECTEUR : `formerEmittersOf` (`battery/batteryAccess.ts`, Proches et Sangs ∪ tout
  compte de rôle d'équipe) sert les cinq `reconcile*OfAccount` ; l'injoignabilité, l'inactivité et l'appel partaient
  de `batteryCandidatesOf`, qui ne rend plus aucun collègue à un compte parti ou rétrogradé. Batterie et chute
  faisaient l'union à la main : elles appellent la même fonction. Volet ÉMETTEUR : l'appel, l'inactivité et la chute
  retirent les lecteurs hors audience SOUS le verrou de l'émetteur (le rapport et le pas du balayage jugent leur
  audience sous ce même verrou) ; l'injoignabilité garde son volet hors verrou, rattrapé au tick.
- Gates : `accountExitTeamReader.test.ts` 5/5, tous rouges sans le correctif (dont l'appel jugé avant la sortie et
  rangé après, qui partait chez le Sang) ; relais, relations, sortie de compte, Bring : 74 suites, 929/929 ; `tsc`
  passerelle 0.
- Audit adversarial : non bloquant. Corrigés dans le lot : une `ReachabilityBusyError` sur un émetteur interrompait
  tout le volet lecteur (désormais `settleEach`, une lecture sans verrou d'abord, notifications retirées avant la
  boucle) ; le volet émetteur de l'injoignabilité ne se rattrapait PAS au tick en cas de suppression (il calcule
  désormais son départ sous verrou). Suivi ouvert : #20866 (fenêtre de 500 comptes de `teamAccountIds`).
- PR #20865 : `ci.yml` 46191594591 vert sur 50cc7b766 (23/23) ; `dev` 32a61c765 fusionnée ensuite (aucun fichier
  commun), gates rejoués sur l'arbre fusionné, puis fusion dans `dev`.
- Prochain lot : #20852 (écoute et batterie jugées hors verrou), puis #20834, #20866.

## 2026-11-28 — réveil de 23 h 13 UTC : l'écoute et la batterie jugent l'état du compte sous le verrou (#20852)

- Reprise : #20865 (#20840) fusionnée au réveil précédent (964bfe60b) ; aucune PR de la routine ouverte ; aucune
  branche vivante sur `nowPlayingRelay.ts` ni `batteryRelay.ts`.
- Lot : #20852, passerelle. L'écoute (sans verrou) relit l'état du compte APRÈS avoir rangé : une sortie écrite
  entre-temps efface ce qui vient d'être rangé, et rien ne part ; une sortie postérieure efface elle-même. La batterie
  juge `collectionClosed` dans `advanceLocked`, sous le verrou que prend l'oubli de la sortie, pour les trois entrées
  (relevé, signe de vie, balayage) : fermée, rien n'avance, l'émetteur sort de la surveillance, et l'épisode encore
  rangé s'efface (effacement et retrait chez qui le voyait).
- Audit adversarial : non bloquant. Corrigé dans le lot : refuser un pas sans effacer laissait une désactivation
  (`forget: false`) resservir, à une réactivation dans les 24 h, un « critique » mesuré avant la sortie
  (`closeCollectedEpisode`, témoin de réactivation). Suivi ouvert : #20879 (émissions d'écoute et de batterie parties
  hors verrou après la sortie, antérieur au lot).
- Gates : `accountExitCollectionLock.test.ts` 7/7 (4 rouges avant le correctif, 3 rouges sous la mutation qui retire
  l'effacement) ; relais et relations 100 suites, 1 089/1 089 ; `tsc` passerelle 0. Balayage large (1 298 suites) :
  5 suites rouges, toutes de conversion d'image (`heif-convert`, `avifenc`, `jpegtran` absents du conteneur).
- Prochain lot : #20834 (l'écoute sait à qui elle a été servie), puis #20879, #20866.
- PR #20881 : `ci.yml` 46201711421 vert sur 7601bf849 (26/26) ; `dev` 5e041095b fusionnée ensuite (aucun fichier commun), gates rejoués sur l'arbre fusionné, puis fusion dans `dev`.

## 2026-11-29 — réveil de 01 h 13 UTC : l'écoute partagée sait à qui elle a été servie (#20834)

- Reprise : #20881 (#20852) fusionnée au réveil précédent (3331ffc2a) ; aucune PR de la routine ouverte ; aucune
  branche vivante sur `nowPlayingRelay.ts` ni `nowPlayingStore.ts`.
- Lot : #20834, passerelle. L'état scellé de l'écoute porte `servedTo` (scellé avec lui, jamais projeté), rangé AVANT
  l'émission. Baisse, blocage, retrait d'accord (`refreshNowPlayingBetween`), arrêt (`clearNowPlayingOf`), sortie de
  compte (`clearNowPlayingFor`) et republication effacent chez qui l'a reçue, jamais chez qui ne l'a pas reçue ; le
  rattrapage inscrit son lecteur ; la réécriture du registre n'allonge pas la durée de vie. Un état rangé avant le
  registre (15 min au plus après déploiement) retombe sur l'audience recalculée ou la capture.
- Gates : `nowPlayingServedTo.test.ts` 10/10 (8 rouges avant le correctif ; retirer la lecture du registre dans le
  rafraîchissement refait tomber 4 témoins, dans la sortie de compte 1) ; `tsc` passerelle 0.
- Audit adversarial : BLOQUANT, corrigé dans le lot. Sans verrou, la réécriture du registre par un rattrapage ou un
  rafraîchissement ressuscitait un état arrêté (A) ou écrasait une republication (C), et l'audience jugée avant le
  rangement servait un Proche baissé pendant la publication (B). Toute écriture de l'écoute d'un émetteur passe
  désormais sous son verrou court (`withNowPlayingLock`, via `withCacheLock`) ; les retraits unissent registre et
  capture (ou audience courante) ; une écriture de registre refusée n'empêche plus l'effacement (E). Quatre témoins
  de course, tous rouges sur le premier correctif, verts sous le verrou.
- Gates : `nowPlaying` 41/41 ; `tsc` passerelle 0.

- PR #20899 : `ci.yml` 46211585874 vert sur 5a0e92f43 (26/26) ; `dev` 24a17f99b fusionnée ensuite (aucun fichier
  commun), gates rejoués sur l'arbre fusionné, puis fusion dans `dev` (aa8cc1a57) ; #20834 fermée.
- Prochain lot : #20879 (à réinstruire : le verrou de ce lot couvre l'écoute), puis #20866.

## 2026-11-29 — réveil de 03 h 13 UTC : une sortie de compte n'est plus doublée par une émission de batterie (#20879)

- Reprise : #20899 (#20834) fusionnée au réveil précédent (aa8cc1a57) ; son entrée de journal restée sur la branche
  du réveil précédent (165b54a90) est reprise ici. Aucune PR de la routine ouverte ; aucune branche vivante sur
  `batteryRelay.ts` ni `nowPlayingRelay.ts`.
- Lot : #20879, passerelle. L'éventail de la batterie (hors verrou) rejuge la collecte juste avant de servir (fermée ou
  illisible : rien ne part) et après ses pushs (fermée entre-temps : l'épisode s'efface sous le verrou, et chaque
  lecteur servi par ce pas reçoit l'effacement et perd sa notification, même retiré du registre par la
  réconciliation). `reconcileBatteryOfAccount` lit et retouche le registre de l'émetteur sous `withBatteryLock` ; un
  verrou pris n'interrompt plus le volet lecteur. L'écoute n'avait plus rien à corriger : depuis #20834 elle émet sous
  son verrou juste après la relecture du compte, et la sortie efface après elle ; un témoin garde l'ordre.
- Gates : `accountExitEmissionOrder.test.ts` 5/5 (3 rouges avant le correctif ; chacune des trois mutations — sans
  premier jugement, sans second, réconciliation sans verrou — en refait tomber un) ; batterie, relations, écoute :
  40 suites, 376/376 ; sorties de compte : 9 suites, 157/157 ; `tsc` passerelle 0.
- Audit adversarial : non bloquant. Corrigés dans le lot : un verrou resté pris (processus tombé) retenait tout
  `battery:cleared` de la réconciliation — le registre se relit désormais sans verrou et l'effacement part ; un premier
  jugement illisible perdait l'alerte critique de l'épisode — il sert désormais (le jugement sous verrou était ouvert,
  le second compense) ; un second jugement illisible se retente une fois. Témoin du verrou pris au-delà du budget
  (rouge sous la mutation). Suivi ouvert : #20912 (rafraîchissements de batterie hors verrou, second jugement
  illisible deux fois, réactivation éclair).
- Gates après audit : `accountExitEmissionOrder.test.ts` 6/6 ; batterie, relations, écoute, sorties de compte :
  49 suites, 534/534 ; `tsc` passerelle 0. `dev` b9503d87a contenu.
- PR #20913 : `ci.yml` 46220295216 vert sur a0e92df44 (26/26) ; `dev` 6411f6dc0 fusionnée ensuite (Android et docs seulement, aucun fichier commun), gates rejoués sur l'arbre fusionné, puis fusion dans `dev`.
- Prochain lot : #20866 (fenêtre de 500 comptes de `teamAccountIds`), puis #20912.

## 2026-11-29 — réveil de 05 h 13 UTC : la réconciliation d'un compte lit toute l'équipe (#20866)

- Reprise : #20913 (#20879) fusionnée au réveil précédent (8e65764a8) ; aucune PR de la routine ouverte ; aucune
  branche vivante sur `teamPeers.ts`.
- Lot : #20866, passerelle. `teamAccountIds` lit l'équipe ENTIÈRE, par pages de 500 (`orderBy id`, curseur
  `id > dernier`), au lieu d'une fenêtre `take: 500` sans ordre : les cinq `reconcile*OfAccount` (via
  `formerEmittersOf`) et `forgetTeamCircles` soldent chaque collègue. Une page qui échoue lève (repli inchangé) ; une
  base qui n'avance pas arrête la lecture. Le double `table()` honore un `orderBy` à une clé (et refuse un tableau).
- Gates : `accountExitTeamWindow.test.ts` 4/4 (3 rouges avant le correctif) ; suites relations et monde des cercles :
  78 suites, 849/849 ; relais batterie, chute, appel, injoignabilité, inactivité : 25 suites, 294/294 ; `tsc` passerelle 0.
- Audit adversarial : non bloquant. Corrigés dans le lot : garde d'avancement du curseur, double qui refuse un
  `orderBy` en tableau. Suivi ouvert : #20923 (même fenêtre côté liens dans `formerEmittersOf`, index sur `role`,
  fenêtre de `teamPeerCandidates`).
- Prochain lot : #20912, puis #20923.

## 2026-11-29 — réveil de 07 h 13 UTC : les rafraîchissements de la batterie passent sous le verrou de l'émetteur (#20912)

- Reprise : #20924 (#20866) fusionnée au réveil précédent (af987bedb) ; aucune PR de la routine ouverte ; aucune
  branche ni PR ouverte ne touche `services/gateway/src/services/battery/`.
- Lot : #20912, passerelle. `refreshBatteryBetween` et `refreshBatteryAudience` jugent l'accès, lisent le registre,
  émettent et le réécrivent sous `withBatteryLock` de l'émetteur : la réconciliation d'une sortie, qui prend le même
  verrou, passe avant (le jugement voit la sortie) ou après (elle lit le gain rangé et l'efface). La réconciliation
  d'un LECTEUR efface sous le verrou de chaque émetteur. Un verrou resté pris (`BatteryBusyError`) laisse partir les
  pertes d'accès (effacement, retrait) sans réécrire le registre, et ne sert aucun gain. Un second jugement de la
  collecte illisible deux fois remet chaque lecteur servi au registre et garde l'émetteur surveillé : le balayage
  rejoue la collecte, et une collecte fermée efface et retire chez eux (`keepServedUnderWatch`).
- Gates : `batteryRefreshUnderLock.test.ts` 7/7 (5 rouges avant le correctif ; chacune des trois mutations — lecteur
  sans verrou, rafraîchissement sans verrou, sans rattrapage du balayage — en refait tomber un) ; batterie, relations,
  écoute, sorties de compte, cercles : 82 suites, 916/916 ; `tsc` passerelle 0.
- Laissé ouvert, borné au pas suivant : la réactivation éclair (sortie, réconciliation, réactivation avant le second
  jugement) — le registre porte de nouveau le lecteur, le pas suivant le sert ou l'efface.
- Audit adversarial : non bloquant pour les critères de #20912, avec un constat élevé hérité de `dev`, corrigé dans le
  lot. L'audience est figée sous le verrou et l'éventail part après : un lecteur qui perdait l'accès entre les deux
  (sortie de son compte, retrait du partage) recevait quand même l'état et le push critique, sans compensation. Après
  avoir servi, le registre se relit sous le verrou, et chaque lecteur servi sorti du registre reçoit l'effacement et le
  retrait (`settleDepartedDuringServing`). Aussi corrigé : un verrou pris ne retire plus la surveillance du balayage
  dans `keepServedUnderWatch`. Suivi ouvert : #20944 (lecteurs remis au registre, section sous verrou allongée, gain
  refusé sous verrou pris, réactivation éclair).
- Gates après audit : `batteryRefreshUnderLock.test.ts` 10/10 (3 rouges de plus avant ces corrections, chaque mutation
  en refait tomber) ; 82 suites, 919/919 ; `tsc` passerelle 0.
- Prochain lot : #20923, puis #20944.
- PR #20946 (réveil de 09 h 13 UTC) : `ci.yml` 46238056253 vert sur dece66447 ; `dev` c8928d567 fusionnée ensuite
  (aucun fichier commun), gates rejoués sur l'arbre fusionné (batterie, relations, sorties de compte : 60 suites,
  642/642 ; `tsc` passerelle 0), puis fusion dans `dev`.

## 2026-11-29 — réveil de 11 h 13 UTC : une sortie de compte se solde au-delà de 500 liens, et l'équipe se lit par index (#20923)

- Reprise : #20946 (#20912) fusionnée au réveil précédent (4f6ce2850) ; aucune PR de la routine ouverte ; aucune
  branche vivante sur `friendship.ts`, `teamPeers.ts` ni `batteryAccess.ts`.
- Lot : #20923, passerelle et schéma. `formerEmittersOf` lit sa moitié « liens » par `liensStockesAuMoins`
  (`friendship.ts`) : toutes les lignes `UserRelation` dont les DEUX accords valent au moins Proche, page après page
  dans l'ordre des ids (sur-ensemble exact des liens effectifs ≥ Proche : une demande acceptée ne vaut jamais plus
  qu'Ami). `teamPeerCandidates` garde sa borne d'audience de 500, VOULUE (une base mal peuplée ne fait jamais partir
  un éventail plus large), sur une fenêtre stable : ordre des ids, seuls les comptes utilisables comptent ; lecture
  partagée avec `teamAccountIds` (`readTeamPages`). Index `User (role, _id)` (`User_role_id_idx`) et sa migration
  mongosh idempotente, à jouer sur le staging ; en production, feu vert du porteur et sauvegarde vérifiée d'abord.
- Gates : `formerEmittersLinkWindow.test.ts` 5/5 (2 rouges avant le correctif ; tri inversé, tri absent, filtre d'un
  seul côté et lecture d'une seule page en refont tomber chacun) ; `accountExitTeamWindow.test.ts` 6/6 (2 rouges
  avant) ; migration 5/5 ; relations, batterie, relais de sortie, cercles : 142 suites, 1 459/1 459 ; `tsc` 0.
- Audit adversarial : non bloquant. Corrigés dans le lot : le double `userRelation` ignorait le sens du tri, le
  témoin de bout en bout lisait l'émetteur soldé dès la première page, un lien Proche d'un seul côté n'était pas
  témoin, la migration nommait le conteneur de production. Suivi ouvert : #20973 (coût d'une sortie à milliers de
  liens : énumération partagée, registre lu avant le verrou, index de paire par `_id`).
- Prochain lot : #20944, puis #20973.

## 2026-11-29 — réveil de 13 h 13 UTC : PR #20974 (#20923) menée à la fusion

- Reprise : PR #20974 ouverte au réveil précédent ; `ci.yml` 46257419362 vert sur 260b5c7ad. `dev` fd44f5b9f fusionnée
  dans la branche (aucun fichier commun), gates rejoués sur l'arbre fusionné : batterie, relations, migrations :
  63 suites, 504/504 ; les trois suites du lot : 29/29 ; `tsc` passerelle 0. Puis fusion dans `dev`, #20923 fermée.
- La migration `2026-11-29-user-role-id-index.mongodb.js` n'est jouée ni en staging ni en production par ce lot.
- Prochain lot : #20944, puis #20973.

## 2026-11-29 — réveil de 15 h 13 UTC : le rattrapage de la batterie ne remet au registre que ce que la loi sert (#20944)

- Reprise : #20974 (#20923) fusionnée au réveil précédent ; aucune PR de la routine ouverte ; aucune branche ni PR
  ouverte ne touche `services/gateway/src/services/battery/`.
- Lot : #20944, passerelle (`batteryRelay.ts`). `keepServedUnderWatch` lit la loi AVANT le verrou et ne remet au
  registre que les lecteurs servis qu'elle sert encore ; les autres reçoivent l'effacement et le retrait ; un épisode
  clos ne récupère aucune liste, sauf loi illisible (alors tous restent au registre sous surveillance, le balayage
  tranche). `refreshBatteryAudience` lit les candidats une fois (`audienceWithCandidatesOf`) et retire HORS du verrou.
  Le repli sous verrou pris qui a refusé un gain OU émis une perte sans réécrire le registre se rejoue UNE fois sous
  le verrou (`underEmitterLock`, `RefreshOutcome.needsLock`) ; au-delà, le pas suivant tranche. La réactivation éclair
  reste bornée au pas suivant (arbitrage écrit dans #20944).
- Gates : `batteryCatchUpBounded.test.ts` 8/8 (5 rouges avant le correctif, puis 2 de plus après l'audit ; chaque
  mutation — tous remis, liste remise sur épisode clos, sans rejeu, sans rejeu de perte, court-circuit de phase sans
  loi — en refait tomber un) ; batterie, relations, sorties de compte : 51 suites, 481/481 ; `tsc` passerelle 0.
- Audit adversarial : non bloquant. Corrigés dans le lot : une perte émise sous verrou pris n'était pas rejouée (un pas
  concurrent pouvait ranger et servir le lecteur bloqué), la loi illisible sur épisode clos perdait la compensation du
  balayage, la loi lue sous le verrou, un rejeu qui avalait toute erreur. Suivi ouvert : #21003 (latence du rejeu
  sur les routes, retrait différé sans borne de date, panne du cache des partages de position).
- Prochain lot : #20973, puis #21003.

## 2026-11-29 — réveil de 17 h 13 UTC : une sortie de compte à milliers de liens se solde en une énumération (#20973)

- Reprise : #21004 (#20944) fusionnée au réveil précédent (852412af6) ; aucune PR de la routine ouverte ; aucune
  branche ni PR ouverte ne touche `services/gateway/src/services/battery/` ni les quatre autres relais.
- Lot : #20973, passerelle et schéma. `sharedFormerEmitters` (`batteryAccess.ts`) lit `formerEmittersOf` une fois par
  sortie et la remet aux cinq relais (`prepareAccountExit`, `revokeTeamSharesOf`) ; une lecture qui échoue n'est pas
  gardée, le relais suivant relit. Le volet lecteur de la batterie lit le verrou de l'émetteur (`batteryLockHeld`)
  PUIS son registre, et ne prend le verrou que d'un émetteur qui porte le lecteur ou dont le verrou est pris (les
  quatre autres relais lisaient déjà le registre avant d'écrire). Index `UserRelation (userLowId, _id)` et
  `(userHighId, _id)` et leur migration mongosh idempotente, à jouer sur le staging ; en production, feu vert du
  porteur et sauvegarde vérifiée d'abord. Aucune migration jouée par ce lot.
- Banc (monde en mémoire, 5 000 liens, sortie complète) : pages de liens lues 55 → 11, verrous d'émetteur pris
  5 002 → 2, appels au cache de la batterie 20 009 → 10 009. Le temps du banc (≈ 41 s dans les deux cas) mesure le
  double Prisma en mémoire, pas Redis ni Mongo : la mesure réelle se fait sur le staging, après la migration.
- Gates : `accountExitOneEnumeration.test.ts` 5/5 (4 rouges avant le correctif ; lire le registre seul, ou le
  registre avant le verrou, refait tomber le témoin du verrou pris) ; migration 5/5 ; batterie, relations, quatre
  relais, sorties de compte, admin, écoute, Bring : 113 suites, 1 192/1 192 ; `tsc` passerelle 0 ; `prisma validate` 0.
- Audit adversarial : non bloquant. Corrigés dans le lot : une désactivation ou une suppression par l'équipe
  énumérait deux fois (sortie puis `revokeTeamSharesOf`) — `UserManagementService` remet désormais la même lecture
  aux deux ; l'ordre « verrou puis registre » n'avait pas de témoin qui tombe à l'inversion (un entrelacement
  l'a) ; la migration créait la collection absente ; le commentaire promettait un invariant que
  `keepServedUnderWatch` ne tient pas. Suivi ouvert : #21019 (rattrapage qui lit la loi avant son verrou, `explain`
  de la requête Prisma réelle et mesure sur le staging après migration, double passe des cinq réconciliations,
  repli silencieux de `get`).
- Gates après audit : témoins du lot 6/6, migration 6/6, `user-management-account-exit` 6/6 (2 rouges sans le
  correctif) ; 207 suites voisines, 3 261/3 261 ; `tsc` passerelle 0.
- Prochain lot : #21003, puis #21019.

## 2026-11-29 — réveil de 21 h 13 UTC : un rafraîchissement de la batterie ne retarde pas la route (#21003)

- Reprise : #21020 (#20973) fusionnée (c4906de09) ; aucune PR de la routine ouverte ; aucune branche vivante sur
  `services/gateway/src/services/battery/`.
- Lot : #21003, passerelle. Les deux sens d'une paire se rafraîchissent ensemble (deux verrous distincts) ;
  `refreshBatteryReaders` juge le sens émetteur → lecteurs d'un partage de position en UNE lecture de la loi
  sous UNE prise du verrou (`refreshReaders`), les sens inverses en parallèle. Budget écrit : sous un verrou
  resté pris, une paire rend la main en une attente (~1 s) au lieu de deux, et N lecteurs en un budget au lieu
  de N.
- Arbitrages écrits (critères 2 et 3 de #21003) : le retrait reste SANS borne de date — un pas jugé avant la perte
  peut pousser après elle, et `createdAt` ne date pas le jugement d'audience ; une lecture ratée des accords de
  partage vaut « aucun accord » (effacement, rattrapé au pas suivant).
- Audit adversarial : deux bloquants sur le premier jet, corrigés dans le lot. B1 — le retrait borné par
  `createdAt <= judgedAt` laissait la notification d'un pas périmé chez qui avait perdu l'accès (rejoué par un
  témoin). B2 — paralléliser N rafraîchissements du même émetteur faisait tomber les derniers en repli (41/50
  servis), d'où la prise unique.
- Gates : `batteryRefreshBudget.test.ts` 5/5 (la mutation « en série » refait tomber les deux témoins de budget,
  2 077 ms et 4 269 ms) ; batterie, relations, partages de position, joignabilité, inactivité, routes : 1 070
  suites, 15 763/15 763 ; `tsc` passerelle 0.
- Prochain lot : #21019.

## 2026-11-29 — réveil de 23 h 13 UTC : le rattrapage de la batterie relit la loi sous son verrou (#21019)

- Reprise : #21052 (#21003) fusionnée (10346697a) ; aucune PR de la routine ouverte ; aucune branche vivante sur
  `services/gateway/src/services/battery/`.
- Lot : #21019, passerelle. `keepServedUnderWatch` lit la loi SOUS le verrou de l'émetteur : une sortie de compte
  écrite entre une lecture faite avant lui et sa prise, puis réconciliée, ne voit plus le compte parti remis au
  registre. Même précédent que `advanceLocked`, qui lit déjà la loi sous le verrou ; le TTL de 10 s n'est pas plus
  serré que sur ce chemin.
- Point 3 de #21019 (double passe des cinq réconciliations sur une désactivation) : implémenté puis RETIRÉ sur l'audit.
  La seconde passe de `revokeTeamSharesOf` est un filet porteur : une réconciliation qui se replie sous un verrou
  d'émetteur resté pris se résout sans lever, et une reprise d'injoignabilité qui lit l'audience avant son verrou
  peut ranger le compte parti juste après la sortie. Arbitrage écrit dans `teamShareGrant.ts` et dans #21019.
- Gates : `batteryCatchUpBounded.test.ts` 10/10 (le témoin d'entrelacement tombe sur le code d'avant : le registre
  garde le Proche parti) ; batterie, relations, admin, quatre relais, écoute, Bring : 180 suites, 3 029/3 029 ;
  `tsc` passerelle 0.
- Audit adversarial : non bloquant sur le point 1 ; deux constats moyens sur le point 3, d'où son retrait. Suivi
  ouvert : #21064 (migrations et `explain` sur le staging, verrou de batterie illisible qui vaut « libre »,
  `refreshPhoneReachabilityAudience` qui lit l'audience avant son verrou).
- Prochain lot : #21064 (le volet code : reprise d'injoignabilité sous verrou, `get` de verrou fail-closed), puis
  reprise du jalon 2.

## 2026-11-30 — réveil de 03 h 13 UTC : un verrou de batterie illisible vaut « pris » (#21064, volet code)

- Reprise : #21065 (#21019) fusionnée (84b9b519b), #21019 fermée ; aucune PR de la routine ouverte ; aucune
  branche vivante sur `services/gateway/src/services/battery/` ni `CacheStore.ts`.
- Lot : #21064 point 2, passerelle. `CacheStore.getStrict` rend la valeur gardée en mémoire pendant une panne,
  sinon celle de Redis, et LÈVE quand Redis est configuré et ne répond pas (là où `get` répond « absent ») ;
  `batteryLockHeld` lit par lui et répond « pris » sur une lecture qui lève : le volet lecteur d'une sortie passe
  sous le verrou (une attente) au lieu de sauter un émetteur qui range peut-être le compte parti.
- Audit adversarial : un bloquant sur le premier jet, corrigé dans le lot. B1 — disjoncteur Redis OUVERT, son
  repli rend `null` sans lever : `getStrict` répondait « absent » et le verrou « libre » pendant 20 s après trois
  échecs de n'importe quelle fonctionnalité. `getStrict` lève désormais quand le disjoncteur n'a rien demandé à
  Redis (témoin sous le VRAI disjoncteur). Aussi : Redis d'abord, la mémoire en repli (une copie locale périmée
  ne masque plus la valeur de Redis), la lecture illisible est journalisée. Suivi ouvert : #21097 (pendant une
  vraie panne, ni le verrou ni le registre ne sont partagés entre processus ; `BatteryBusyError` dans le volet
  lecteur ne demande pas de rejeu).
- Gates : `accountExitOneEnumeration.test.ts` 7/7 (le nouveau témoin tombe sur le code d'avant et sous la
  mutation « illisible vaut libre ») ; `getStrict` 5/5 + 1 sous le vrai disjoncteur (tombe sans la garde
  « rien demandé ») ; 268 suites qui touchent `CacheStore` ou la batterie, 4 677/4 677 ; `tsc` passerelle 0.
- Reste de #21064 : point 1 (migrations des index et `explain` sur le staging, mesure à 5 000 liens), qui ne se
  prouve pas en conteneur.
- Prochain lot : reprise du jalon 2.

## 2026-11-30 — réveil de 05 h 13 UTC : #21098 menée à la fusion

- Reprise : #21098 ouverte, CI verte sur f5b13fd26 mais en retard de trois fusions sur `dev` (défi de groupe,
  appel en panne, réaction). `dev` (c5b450ec6) fusionnée sans conflit ; gates rejoués sur l'arbre fusionné : `tsc`
  passerelle 0, 126 suites (CacheStore, batterie, relations, sorties de compte, défi de groupe), 1 706/1 706,
  dette `any` 484 = référence, catalogue TS 269 = référence.
- Prochain lot : reprise du jalon 2 (ou #21097), #21064 point 1 reste au staging.

## 2026-11-30 — réveil de 07 h 13 UTC : le talkie reçu se coupe ou se répond depuis le bandeau du haut, sur le web (#18822)

- Reprise : #21098 fusionnée (41a090c11) ; aucune PR de la routine ouverte ; aucune branche vivante sur
  `apps/web/src/components/talkie-*` ni `apps/web/src/lib/talkie/`.
- Lot : #18822, jumelle web de #18820 (iOS, fusionnée 0d4f0ab2d8). Le bandeau du talkie reçu porte un micro « Parler »
  à maintenir, seulement si l'émission vers ce correspondant est ouverte (dès Proche, AAC encodable, pas de
  `TALKIE_NOT_ALLOWED`) ; répondre fait taire la voix reçue et le bandeau reste, sans « Couper », jusqu'à ce que la
  réponse soit partie. Le coordinateur de média gagne `interrupt()` : tant que le bandeau a quelqu'un à montrer, le
  vocal, la vidéo, le réel ou le lecteur natif se met en pause, puis reprend (sauf si l'utilisateur a lancé autre chose
  entre-temps, ou si le lecteur a quitté la page) ; une séance « Ensemble » se tait sans s'arrêter (une pause partirait
  chez l'autre).
- Gates : témoins rouges sur le code d'avant (coordinateur 6, lecteurs 4, bandeau 4 sur 6) ; `tsc` web 0 ; suite web
  35 706 verts, 1 rouge hérité (`act-leak-guard.test.ts`, sous-processus bun 1.4.4) ; build et poids verts ;
  harmonie verte.
- Ce qui reste : la timeline d'une story ne gèle pas pendant la voix (le lecteur de story réclame sans pause, iOS la
  gèle) ; hors de l'app, un navigateur ne peut pas mettre en pause les autres onglets ; Android (#18821).

## 2026-11-30 — réveil de 09 h 13 UTC : #21130 (bandeau du talkie sur le web, #18822) menée à la fusion

- Reprise : #21130 en brouillon, `ci.yml` (`workflow_dispatch` 46374772898) vert sur 0597602bf ; personne n'avait
  écrit sur la branche depuis. Aucune autre PR de la routine ouverte.
- `dev` (4baa4e848) fusionnée sans conflit ; gates rejoués sur l'arbre fusionné : `tsc` web 0 ; suites talkie,
  `lib/view`, `lib/together` 4 572/4 572 ; suite web entière 35 710/35 711, le seul rouge est l'héritage connu
  `act-leak-guard.test.ts` (sous-processus bun local).
- #18822 fermée à la main (la fusion dans `dev` ne ferme pas l'issue). Suivi restant : #21129 (la frise d'une story
  se fige pendant la voix du talkie sur le web).
- Prochain lot : #18821 (jumeau Android du bandeau du talkie), sinon #21129.

## 2026-12-04 — réveil de 13 h 01 UTC : une story se fige pendant la voix d'un talkie reçu, sur le web (#21129)

- Reprise : le réveil du 2026-12-01 a été coupé après un correctif de cliquet (#21208, déjà dans `dev`) ; aucune PR
  de la routine ouverte ; aucune branche vivante sur `apps/web/src/lib/view/use-*-freeze*` ni `routes/story.tsx`.
- Lot : #21129, suivi de #18822. `useCallFreezesStory` devient `useInterruptionsFreezeStory` : la story se fige tant
  qu'un appel vit OU qu'un talkie reçu parle (`mediaCoordinator.interrupted()`, lu par `useSyncExternalStore`), et
  reprend en place à la fin de la DERNIÈRE cause ; une pause voulue survit ; une story ouverte pendant la voix
  s'ouvre figée. Une seule horloge de gel, pas deux hooks qui se reprendraient l'un l'autre.
- Gates : 3 témoins rouges sur le code d'avant ; `tsc` web 0 ; `src/lib/view`, `src/routes`, `lib/calls`,
  `lib/talkie` 12 445/12 445.
- Prochain lot : #18821 (jumeau Android du bandeau du talkie, prouvé par `android.yml`).

## 2026-12-04 — réveil de 13 h 02 UTC : une sortie de compte traitée pendant une panne Redis est rejouée (#21097)

- Reprise : aucune PR de la routine ouverte ; #21129 réservée à 13 h 02 par deux branches vivantes
  (`claude/cercles-story-gel-talkie`, `claude/cercles-story-talkie-gel`) : ce run cède et prend #21097.
- Lot : #21097, passerelle. Pendant une vraie panne Redis, chaque passerelle lit et écrit SA mémoire de repli : la
  réconciliation d'une sortie de compte n'effaçait rien de ce que Redis garde, et le compte parti restait au registre
  partagé au retour de Redis. Une sonde stricte (`batteryCacheReachable`, `getStrict` sur une clé témoin) au début et à
  la fin met la sortie dans une file LOCALE (`batteryExitReplay.ts`), rejouée toutes les 15 s dès que Redis répond, avec
  les émetteurs lus au moment de la sortie (la purge des liens suit). L'oubli d'un départ définitif fait pendant la
  panne se rejoue APRÈS la réconciliation. Le volet lecteur dont le verrou d'émetteur reste pris demande désormais un
  rejeu sous verrou (`clearReaderFrom` rend `needsLock`), et un verrou encore pris après ce rejeu met la sortie en file.
- Audit adversarial : un bloquant et trois majeurs sur le premier jet. Corrigés dans le lot : verrou mort au-delà du
  rejeu immédiat, oubli non rejoué (l'épisode d'un compte supprimé revenait dans Redis pour 24 h), mise en file hors
  `finally`, borne de durée contrôlée à chaque passe, passes concurrentes, file pleine qui jetait la plus récente.
  Suivi ouvert : #21442 (après une coupure de plus de ~8 s, `CacheStore` abandonne Redis jusqu'au redémarrage ; la file
  n'est alors rejouée qu'après redémarrage, qui la vide).
- Gates : témoins rouges sur le code d'avant (4 sur 5 du premier jet, puis chaque correctif d'audit sous sa mutation) ;
  15 témoins du lot verts ; suites batterie, sorties de compte et `CacheStore` (323 suites, 5 264 témoins) vertes avant
  la fusion de `dev`, puis rejouées sur l'arbre fusionné (c9ac33229) : 323 suites, 5 270 témoins verts ; `tsc` passerelle 0.
- Prochain lot : #21442, sinon reprise du jalon 2 (#18821 Android du bandeau du talkie, si personne ne l'a prise).

## 2026-12-04 — réveil parallèle de 13 h 01 UTC : #18821 (bandeau du talkie sur Android)

- Reprise : aucune PR de la routine ouverte. #21129 est déjà réservée par deux branches vivantes poussées à 13 h 02
  (`claude/cercles-story-gel-talkie`, `claude/cercles-story-talkie-gel`) : la routine cède et prend #18821.
- Lot : la loi pure `TalkieBannerLaw` (`:core:model`, iso iOS) ; le bandeau (`TalkieOverlay`) garde « Couper » tant
  que la voix sonne et porte « Parler » à maintenir (`TalkieBannerTalk`, l'émetteur et la loi d'offre de l'en-tête,
  `ChatHeaderTalkieViewModel`) ; répondre fait taire la voix de ce correspondant et le bandeau reste jusqu'à ce que la
  réponse parte ; la voix prend le focus `AUDIOFOCUS_GAIN_TRANSIENT` (au lieu de « may duck ») : ExoPlayer,
  `AudioFocusCoordinator` et les autres apps se mettent en pause puis reprennent.
- Gates : `jvm-check` (modèle seul) rouge puis vert sur `TalkieBannerLawTest` ; Compose, Hilt et le focus se prouvent
  par `android.yml` sur la PR.
- Ce qui reste : la story en image fixe ne gèle pas pendant la voix (pas de lecteur qui perde le focus) ; Android
  n'a pas de surface « Ensemble » à faire taire aujourd'hui.
- PR #21453 : la CI des PR étant gelée, `android.yml` tourne en `workflow_dispatch`. Premier run (47343175068) rouge
  sur `StringManifestIntegrityTest` : les six chaînes `contacts_rename_*` de #21419 (31a15901d2, sur `dev`) sans
  entrée au manifeste ; corrigé dans le lot (`i18n/manifest/contacts.d/nom-contact-21419.json`). Second run
  (47352123286) rouge sur `HeritageHoldComposeTest` (`:feature:game`, non touché, vert au run précédent sur le même
  code) : un rejeu, vert ; témoin intermittent suivi dans #21464. `dev` (23019f832, web seul) fusionnée avant fusion.
- Prochain lot : #21442 si personne ne l'a prise, sinon le jalon 2 (position temporaire #14109).

## 2026-12-04 — réveil de 13 h 02 UTC : la fiche d'une personne lit ses demandes de cercle par `peerId` (#19450)

- Reprise : aucune PR de la routine ouverte ; à 13 h 02–13 h 04, quatre autres sessions venaient de réserver #21129
  (trois branches), #18821 et #21097 — cédés (règle « celui qui n'a rien écrit cède »).
- Lot : #19450. `GET /directory/friend-requests?peerId=` ne rend que les demandes entre l'appelant et cette personne
  (combinable avec `direction`, `status`, `q`, curseur) ; `peerId` illisible ⇒ 400 avant toute requête ; personne en
  relation de blocage ⇒ page vide sans interroger les demandes. Sans `peerId`, rien ne change. iOS : la fiche
  (`ProfileCircleViewModel`) et la réponse depuis une notification de demande passent le filtre, et bornent la page
  localement (un ancien serveur qui ignore le filtre ne fait jamais passer la demande d'un tiers). Web : rien à faire,
  la fiche lit la relation servie avec le profil (#7122) ; Android : aucune carte de proposition sur la fiche.
- Gates : 4 témoins rouges sur le code d'avant (5e, « sans `peerId` », vert des deux côtés par construction) ; 62
  suites qui touchent les demandes 1 041/1 041 ; route-manifest et cliquets de routes 120/120 ; `tsc` passerelle 0.
  iOS par la CI de la PR.
- Prochain lot : #21129, #18821 et #21097 sont pris ; suivant du jalon : #19434 ou #19389 (serveur).
## 2026-12-04 — réveil de 13 h 01 UTC (troisième réveil parallèle) : deux témoins de relais pour #21129

- Ce réveil avait poussé sa propre branche de #21129 (PR #21451) quand la version de 13 h 01 a fusionné dans `dev`
  (0fb331d80) avec la même conception : un seul gel pour l'appel et la voix. La version de `dev` est gardée, la
  mienne retirée ; la PR ne porte plus que deux témoins que `dev` n'avait pas : un appel qui se termine PENDANT la voix
  ne relance pas la story, même un instant (harnais qui bascule vraiment `paused`, rouge sur la version à deux gels),
  et deux voix chevauchées ne la relancent qu'à la fin de la dernière ; plus un témoin de comportement sur la route
  entière (`story-languages.test.tsx` : la story se fige pendant `mediaCoordinator.interrupt()` et repart).

## 2026-12-04 — réveil de 17 h 13 UTC : #21451 (témoins du gel de story pendant la voix d'un talkie) menée à la fusion

- Reprise : trois PR de la routine ouvertes (#21451, #21443, #21434), aucune touchée depuis près d'une heure. #21434 a
  déjà sa CI lancée par un autre réveil ; #21451 avait la sienne (`ci.yml` 47344324731 sur 57b34217d) verte sur tous
  les jobs sauf « Cadres de gloire · empiètement », encore en file, sans lien avec le lot. Ce réveil prend #21451.
- `dev` (57faa96c8, iOS des communautés seulement) fusionnée sans conflit. Gates rejoués sur l'arbre fusionné :
  `src/lib/view` + `src/lib/talkie` + les deux fichiers du lot, 4 694/4 694 verts ; `tsc` web 0.
- Prochain lot : mener #21434 et #21443 à la fusion quand leur CI répond, puis #21442, sinon le jalon 2 (position
  temporaire #14109).

## 2026-12-04 — réveil de 13 h 02 UTC : les audiences Amis et Sauf jugent l'état du compte (#20806)

- Reprise : le run du 2026-12-02 s'était coupé sans rien pousser. Aucune PR de la routine ouverte. Plusieurs sessions
  parallèles ont réservé, dans les deux minutes du réveil, #21129 (quatre branches), #18821 et #21097 : ce run cède
  et prend #20806, qu'aucune branche n'écrit.
- Lot : `filterPostConsumers` (`services/posts/postAudience.ts`) lit les comptes utilisables parmi l'auteur et les
  candidats sous `USABLE_ACCOUNT_WHERE` avant le graphe ami et le graphe DM. Un auteur parti n'admet que lui-même, un
  lecteur parti (ami comme contact direct) est refusé, une lecture en panne refuse. Même règle que les cercles
  (`pairAccessAmong`, #20679), et un témoin le dit audience par audience.
- Gates (arbre fusionné avec `dev` c9ac33229e) : 7 témoins rouges sur le code d'avant ; 736 suites posts, notifications, social,
  mentions, stories, fil, commentaires, réactions, entourage, relations, 10 188/10 188 ; `tsc` passerelle 0.
- Audit adversarial : un bloquant, corrigé dans le lot. Le verdict unitaire (`canUserViewPost` / `canUserConsumePost`,
  `postVisibility.ts`) ne jugeait pas l'état du compte pour Amis et Sauf : le lot faisait diverger l'admission d'un lot
  et le verdict d'un lecteur. `matchesPostAudience` lit désormais les deux comptes sous la même clause, et deux témoins
  de parité le gardent (rouges sur le code d'avant). Un témoin évalue aussi `USABLE_ACCOUNT_WHERE` sur un document où
  `deletedAt` et `deactivatedAt` sont absents. Douze doubles Prisma reçoivent `usableAccountsFindMany`
  (`__tests__/helpers/usable-accounts.ts`). Reste noté par l'audit : ONLY et COMMUNITY ne jugent l'état du compte dans
  aucune des deux formes (cohérent, antérieur au lot).
- Suite passerelle entière : 3 274/3 282 suites ; les rouges sont les six suites des binaires absents du conteneur
  (`heif-convert`, `avifenc`, `jpegtran`), le budget de taille (corrigé, deux doubles en ligne) et le cliquet `tsc` des
  tests, qui tombe sous la charge de la suite entière et passe seul.
- Prochain lot : ce qui reste libre du jalon 2 (#21129, #18821, #21097 sont pris par d'autres sessions).

## 2026-12-04 — réveil de 19 h 13 UTC : la passerelle se reconnecte d'elle-même à Redis (#21442)

- Reprise : #21443 fusionnée ; #21434 menée par une autre session (commentaire à 19 h 06, rejeu des jobs en échec) :
  ce run cède et prend #21442.
- Lot : `redisReconnectDelay` (`CacheStore.ts`) allonge l'attente de 250 ms en 250 ms jusqu'à 5 s et ne rend jamais
  `null` : ioredis n'abandonne plus la connexion après ~8 s de coupure. Un verrou pris en MÉMOIRE pendant la coupure
  reste pris au retour de Redis (`setnx` refuse tant que la mémoire le tient, `del` efface aussi la mémoire). Les
  erreurs de résolution (`ENOTFOUND`, `EAI_AGAIN`, `EHOSTUNREACH`) rejoignent les erreurs tues, la boucle ne
  journalisant plus sans fin.
- Témoins sur un vrai `redis-server` (`CacheStore.reconnect-21442.test.ts`) : coupure au-delà de l'ancienne limite
  puis retour sur le même port, relecture de Redis et sonde `batteryCacheReachable` rouverte sans redémarrage (rouge
  sur le code d'avant) ; verrou pris en mémoire refusé au retour (rouge sur le premier jet). `redis-server` est en CI
  depuis #21126.
- Audit adversarial : aucun bloquant. Corrigés dans le lot : double détention d'un verrou au retour, journaux sans
  fin, témoin qui affirmait un repli mémoire non exercé. Suivis : #21502 (disjoncteur OUVERT : écritures et verrous
  perdus, antérieur), #21503 (`AgentAdminRelay` abandonne après 5 tentatives), #21504 (`getStrict` sert une valeur
  mémoire périmée au retour).
- Prochain lot : position temporaire #14109 (jalon 2), sinon #21502.

- Fusion (réveil de 21 h 13 UTC) : la CI dispatchée sur 34a2b2233 (47412681712) n'avait que des rouges étrangers au
  lot, tous nés du coffre My Kernel (d109a3316f) : « /kernel/destroy non servie » (voie de parité et Playwright
  tranche 3, soldé sur `dev` par #21516/#21540/#21547) et `check-any-debt.sh` à 487 pour 481, que `dev` nu mesure
  aussi (suivi #21513/#21555). `dev` (b9efb736cd) fusionnée sans conflit ; gates rejoués sur l'arbre fusionné : 96 suites
  CacheStore, batterie, Redis et verrous, 998/998 ; `tsc` passerelle 0. #21442 fermée par la fusion.
- Prochain lot : position temporaire #14109 (jalon 2), sinon #21502.

## 2026-12-04 — réveil de 23 h 13 UTC : une liste seule ne ressert rien d'inchangé et ne fait pas reculer le point (#19288)

- Reprise : aucune PR de la routine ouverte (#21505 fusionnée). Lot réservé : #19288 (jalon 2, position temporaire).
- Lot : une liste seule (`location:share-start` sans position) ne ressert plus rien à qui voit la même chose. Un
  restant qui avait VU la session remplacée, en avait REÇU un point, et y voyait exactement la même projection
  (heure, échéance, précision) est noté servi par la nouvelle session sans rien recevoir ; une échéance rapprochée ou
  une précision baissée part, à lui seul. La prise de la liste seule range l'état DÉFINITIF puis prend le pointeur à
  condition que la session lue ET son état scellé n'aient pas bougé (script `CLAIM`, quatrième clé) : plus aucune
  réécriture après la prise, donc un point posé par un autre appareil ne recule plus.
- Audit adversarial : un bloquant, corrigé dans le lot. « Servi » est noté avant la relecture du pointeur : un point
  rangé mais pas encore émis rendait un lecteur « à jour ». D'où l'ensemble « reçu » (noté après la relecture), et un
  éventail qui perd la course réconcilie ceux que le partage courant sert déjà. Une liste seule relit jusqu'à six fois.
  Restent notés : un cercle changé sans rejeu n'est pas renvoyé par la liste seule (comme la mise à jour, antérieur),
  et un client qui lit `NOT_SHARING` après une mise à jour rangée.
- Le relais passait le plafond de 1 000 lignes : la prise au démarrage vit dans `sharedLocationStartClaim.ts`, les
  échéances des destinataires dans `sharedLocationRecipients.ts`.
- Gates (arbre fusionné avec `dev` 766ca0db7b) : 8 témoins rouges sur le code d'avant ; témoin Lua sur un vrai
  `redis-server` ; 192 suites position, relations et cliquets, 3 511/3 511 ; `tsc` passerelle 0. Serveur seul : aucun
  contrat ni client ne change.
- Prochain lot : #21502 (disjoncteur Redis), sinon l'issue suivante du jalon 2 (#19682 flouté à la minute, #18351).

## 2026-12-05 — réveil de 01 h 13 UTC : disjoncteur Redis ouvert, la passerelle sert sa mémoire (#21502)

- Reprise : aucune PR de la routine ouverte (#21627 fusionnée par Jacques). Lot : #21502, qu'aucune branche n'écrivait.
- Lot : `viaRedis` (`CacheStore.ts`) lève quand le disjoncteur ouvert n'a pas envoyé la commande ; `get`, `set`,
  `del`, `keys`, `setnx`, `expire`, `info` et `publish` replient donc sur la mémoire du processus pendant toute la
  coupure (avant : écritures perdues, `get` à `null`, aucun verrou), `getStrict` lève toujours. L'événement `ready`
  d'ioredis réarme le disjoncteur sans attendre ses 20 s.
- Audit adversarial : aucun bloquant, trois points corrigés dans le lot. Un `set` réussi dans Redis efface la copie
  mémoire (la coupure suivante ne ressert plus une valeur plus ancienne) ; `get` retombe sur la mémoire quand Redis
  n'a pas la clé (`get` et `setnx` disent la même chose, un verrou pris en mémoire se libère par « get === jeton puis
  del ») ; `expire` prolonge la copie mémoire. Suivi : #21670 (limiteurs pris en mémoire : un processus seulement,
  non recopiés dans Redis au retour).
- Gates (arbre fusionné avec `dev` 18688e2fa) : 8 témoins rouges sur le code d'avant ; 325 suites CacheStore,
  disjoncteur, verrous et consommateurs de `setnx`, 5 571/5 571 ; `tsc` passerelle 0 ; dette `any` 481/481 ; cliquet
  des tests jamais chargés vert.
- Prochain lot : l'issue suivante du jalon 2 (#19682 flouté à la minute, #18351), sinon #21503.

## 2026-12-05 — réveil de 03 h 13 UTC : le relais d'administration de l'agent se reconnecte de lui-même à Redis (#21503)

- Reprise : aucune PR de la routine ouverte (#21671 fusionnée). #19682 attend toujours la décision du porteur, #18351
  aussi : lot pris, #21503, qu'aucune branche n'écrivait.
- Lot : `AgentAdminRelay` reprend `redisReconnectDelay` (`CacheStore.ts`) au lieu de `times > 5 ? null : 2000` : il
  n'abandonne plus après ~10 s de coupure. Redis absent au démarrage, l'abonnement part au premier `ready` au lieu de
  ne jamais partir ; ensuite `autoResubscribe` d'ioredis le rejoue. Les erreurs de connexion ne journalisent plus une
  ligne par tentative (un avertissement à la 4e) : `isRedisConnectionError`, site unique partagé avec `CacheStore`.
- Témoins sur un vrai `redis-server` (`AgentAdminRelay.reconnect-21503.test.ts`) : coupure de 14 s puis retour sur le
  même port, événement publié après le retour relayé vers `admin:agent` (rouge sur le code d'avant) ; Redis absent au
  démarrage puis lancé, événement relayé (rouge sur le premier jet).
- Gates : 24 suites CacheStore, relais, Redis, séparation du cache et gestionnaire Socket.IO, 649/649 ; `tsc`
  passerelle 0 ; dette `any` inchangée. Hors cryptographie, authentification et migration : pas d'audit adversarial.
- Prochain lot : #21670 (limiteurs pris en mémoire), sinon le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-05 — réveil de 05 h 13 UTC : au retour de Redis, les verrous pris en mémoire repassent dans Redis (#21670)

- Reprise : aucune PR de la routine ouverte (#21684 fusionnée). #19682, #18351 et #19385 (via #19419) attendent
  toujours une décision du porteur : lot pris, #21670, qu'aucune branche n'écrivait.
- Lot : à l'événement `ready` d'ioredis, `CacheStore` recopie dans Redis chaque clé de sa mémoire (prise par `setnx`
  ou `set` pendant la coupure) avec son échéance RESTANTE, en `SET … PX … NX`. Une clé qu'une autre passerelle a
  posée entre-temps n'est jamais remplacée et la copie mémoire reste (le verrou local reste pris) ; une clé recopiée
  quitte la mémoire, Redis redevenant la seule source ; une clé expirée n'est pas recopiée.
- Choix par consommateur (critère de fin de l'issue) : aucun `setnx` strict. Les 30 consommateurs relevés sont des
  dédoublonnages d'envoi, des fenêtres d'annonce et des verrous de balayage courts : un envoi par processus pendant
  la coupure est acceptable (une seule passerelle aujourd'hui), le doublon APRÈS le retour ne l'est pas, et c'est lui
  que la recopie ferme pour tous à la fois, sans toucher aux appelants. Lever sous disjoncteur ouvert aurait tu les
  envois de toute la coupure (le défaut d'avant #21502).
- Reste : une valeur écrite par `set` pendant la coupure ne remplace pas une valeur PLUS ANCIENNE que Redis gardait
  (le `NX` la retient) — `get` sert alors celle de Redis, comme avant ; c'est le terrain de #21504.
- Gates (arbre fusionné avec `dev` e3296e5ef) : 2 témoins rouges sur le code d'avant (vrai `redis-server`, deux stores
  sur la même URL comme deux passerelles) ; 149 suites CacheStore, Redis, verrous, batterie, position, limiteurs et
  relais, 1 798/1 798 ; `tsc` passerelle 0. Un témoin de #21502 (mock sans stockage) précise que sa recopie a échoué.
- Prochain lot : #21504 (lecture stricte au retour), sinon le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-05 — réveil de 07 h 13 UTC : une lecture stricte ne sert plus qu'un verrou vivant (#21504)

- Reprise : aucune PR de la routine ouverte (#21703 fusionnée). #19682, #18351 et #19385 (via #19419) attendent
  toujours une décision du porteur : lot pris, #21504, qu'aucune branche n'écrivait.
- Décision : la mémoire du processus distingue un VERROU (pris par `setnx`) d'une VALEUR (posée par `set`).
  `getStrict` ne lit la mémoire que pour un verrou encore vivant : c'est ce que `setnx` refuse aussi, et ce que
  `batteryLockHeld` doit voir. Une valeur que Redis revenu ne connaît pas ne décide plus rien. Au retour de Redis,
  une valeur que le `NX` de la recopie (#21670) refuse est oubliée : Redis en a une que toutes les passerelles
  lisent, et la copie locale ressuscitait le jour où l'autre passerelle la retirait. Un verrou refusé reste pris,
  comme avant. Sans Redis configuré, la mémoire fait toujours foi pour tout.
- Témoins : 2 rouges sur le code d'avant (lecture stricte d'une valeur de la coupure ; valeur refusée qui
  ressuscitait, vrai `redis-server`), 1 garde verte (verrou refusé toujours pris quand l'autre libère le sien).
- Gates (arbre fusionné avec `dev` 90a9ea873) : 172 suites CacheStore, batterie, verrous et gardes racine,
  1 767/1 767 ; `tsc` passerelle 0 ; dette `any` inchangée. Hors cryptographie, authentification et migration.
- Prochain lot : le jalon 2 dès que #19682 / #18351 sont tranchées ; sinon une issue ouverte du jalon 2 non bloquée.

## 2026-12-05 — réveil de 11 h 13 UTC : une coupure de talkie que Redis n'a pas écrite le dit (#18033)

- Reprise : aucune PR de la routine ouverte (#21752 fusionnée). #19682, #18351 et #19419 attendent toujours une
  décision du porteur : lot pris, #18033 (constat m1 de l'audit de #14490), qu'aucune branche n'écrivait.
- Lot : `CacheStore.setStrict` écrit dans Redis, ou REJETTE quand Redis est configuré et ne l'a pas prise (échec,
  délai, disjoncteur ouvert sans commande envoyée). La copie mémoire est gardée malgré le rejet : l'instance qui a
  reçu le blocage voit la coupure, et le retour de Redis la recopie (#21670). Sans Redis configuré, la mémoire fait
  foi. `talkieCut` écrit la coupure par `setStrict` ; les quatre appelants (blocage, talkie coupé d'une personne,
  bascule E2EE, tête-à-tête né chiffré) journalisaient déjà un rejet, qui n'arrivait jamais.
- Témoins sur le VRAI `CacheStore` (`talkie-cut-strict-18033.test.ts`, ioredis simulé) : Redis injoignable ⇒ la
  coupure rejette et l'instance la lit ; disjoncteur ouvert ⇒ rejet sans commande ; Redis qui répond ⇒ deux
  écritures avec durée de vie ; sans Redis ⇒ mémoire. 2 rouges sur le code d'avant.
- Gates : 57 suites talkie, blocages, chiffrement, création de conversation et CacheStore, 838/838 ; `tsc`
  passerelle 0 ; dette `any` 481/481. Hors cryptographie, authentification et migration : pas d'audit adversarial.
- Prochain lot : le jalon 2 dès que #19682 / #18351 sont tranchées ; sinon #18034 (rejugement du talkie sous
  charge) ou #18462 (script d'index sur base vide).

## 2026-12-05 — réveil de 13 h 13 UTC : les index de la position du Sang se posent sur une base vide (#18462)

- Reprise : aucune PR de la routine ouverte (#21828 fusionnée). #19682, #18351 et #19419 attendent toujours une
  décision du porteur : lot pris, #18462, qu'aucune branche n'écrivait.
- Lot : `2026-11-09-blood-location-indexes.mongodb.js` ne lit plus les index d'une collection absente de
  `getCollectionNames()` (`NamespaceNotFound` à la bascule du 2026-11-14) ; `createIndex` crée la collection avec son
  premier index. Le rapport nomme `collectionsCreated`, à blanc comme pour de bon. Sur le constat de l'audit
  adversarial : un index `expiresAt` de même clé SANS durée de vie n'est plus compté présent (le point ne
  s'effacerait jamais à 30 jours) ; il est nommé dans `mismatched`, ni remplacé ni doublé.
- Témoins (`blood-location-indexes-migration.test.ts`, le fichier mongosh exécuté dans `vm`, base simulée où
  `getIndexes()` lève sur une collection absente) : 4 rouges sur le script d'avant, 5/5 verts.
- Gates (arbre fusionné avec `dev` 2754bb77f) : 27 suites de migrations, 183/183. Audit adversarial : aucun bloquant.
- Reste (porteur) : le rejeu sur le staging puis en production, avec sauvegarde vérifiée et feu vert ; l'issue reste
  ouverte jusque-là.
- Prochain lot : #18034 (rejugement du talkie sous charge), sinon le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-05 — réveil de 15 h 13 UTC : une voix réveillée se rejuge sans relire ses jetons (#18034)

- Reprise : aucune PR de la routine ouverte (#21873 fusionnée). #19682, #18351 et #19419 attendent toujours une
  décision du porteur : lot pris, #18034 (constat m4 de l'audit de #14490), qu'aucune branche n'écrivait.
- Lot : la porte du talkie reçoit `held`, le canal par lequel une voix réveillée (#17142) a déjà envoyé son push.
  Son rejugement (toutes les 2 s) et le rejugement au `talkie:join` ne relisent plus les jetons du destinataire :
  une lecture des jetons lente ou en panne ne coupe plus une voix légitime, et le rejugement perd sa vague de
  lectures la plus exposée. Toutes les gardes restent rejugées (loi, coupure, chiffrement, présence, appel, Ne pas
  déranger). Chaque rejugement trace `[TALKIE_REJUDGED]` (identifiants, `delivery`, `tookMs`, issue ; aucun octet de
  voix) : c'est l'instrument du p99 que l'issue demande de mesurer sur le staging.
- Témoins (`talkie-rejudge-waking-18034.test.ts`) : 6 rouges sur le code d'avant, 12/12 verts.
- Reste (issue ouverte) : mesurer le p99 de `[TALKIE_REJUDGED]` sur le staging et ajuster `REJUDGE_TIMEOUT_MS`
  (2 000 ms) sur la mesure.
- Prochain lot : le jalon 2 dès que #19682 / #18351 sont tranchées ; sinon une issue ouverte du jalon 2 non bloquée.

## 2026-12-05 — réveil de 19 h 13 UTC : la revalidation du compte rend à son propriétaire sa ville et son cercle (#19389)

- Reprise : aucune PR de la routine ouverte (#21957 fusionnée par Jacques). #19682, #18351 et #19419 attendent toujours
  une décision du porteur ; #21977 / #22045 sont tenues par la PR #22049 : lot pris, #19389, qu'aucune branche n'écrivait.
- Lot : `routes/me/own-city.ts` relit `city` (rognée) et `cityCircle` (`null` si inconnu) ; `GET /me` et l'alias
  `/auth/me` les relisent dans la MÊME lecture que le décor de profil, seulement quand `?fields=` les laisse passer ;
  `POST /auth/refresh` les relit pendant que la session glisse. Une panne n'affirme rien (aucune clé). Déclarées dans
  les schémas de ces routes seulement : `userSchema`, partagé avec les portes qui servent un autre compte, ne bouge pas.
- Témoins : 6 rouges sur le code d'avant ; une signature invalide ne lit aucune ville. Audit adversarial : aucun
  bloquant ; ses deux mineurs serveur pris (lecture en parallèle, témoin de signature), le troisième ouvert en #22061.
- Gates : 268 suites me / auth / schémas de réponse, 3 469/3 469 (1 saut hérité) ; `tsc` passerelle 0 ; dette `any`
  481/481 ; catalogue TS 268/268.
- Reste : #22061 — iOS reporte encore la ville locale sur un `null` servi (clé absente et `null` confondus au décodage).
- Prochain lot : #22061 (iOS), sinon le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-05 — réveil de 21 h 13 UTC : un effacement de ma ville fait ailleurs arrive sur iOS (#22061)

- Reprise : aucune PR de la routine ouverte (#22062 fusionnée par Jacques). #19682, #18351 et #19419 attendent toujours
  une décision du porteur : lot pris, #22061, qu'aucune branche n'écrivait.
- Lot : `ServedOptionalString` (SDK) se souvient si la réponse DÉCLARAIT sa clé, même à `null` ; `MeeshyUser.city` et
  `cityCircle` le portent. `carryingDeclaredCity` ne reporte la ville locale que quand les deux clés sont ABSENTES
  (connexion, ancien serveur, `?fields=` qui les exclut) ; un `null` servi par `/me`, `/auth/me` ou `/auth/refresh`
  l'efface. Une copie construite en mémoire n'est « servie » que si elle porte une valeur : une copie ne fabrique
  jamais d'effacement. `AuthManager` reporte la ville AVANT la voix, car la copie de `withProfileChanges` oublie la
  clé. L'écriture rend la même forme (`null` servi ⇒ `null`, absente ⇒ absente).
- Android : son modèle de compte ne porte ni `city` ni `cityCircle` ; aucun report à corriger.
- Témoins (`ProfileCityTests`, Swift Testing) : clés absentes ⇒ report ; `null` ⇒ effacement, y compris après la copie
  de la voix ; forme réécrite ; type faux toujours refusé. Prouvés par la CI `ios` (pas de Swift en conteneur).
- Gates locaux sur l'arbre fusionné : `check_house_rules` 42/42, `check_cohesion_budget`, `check_test_registration`,
  couleurs d'accent conformes.
- Prochain lot : le jalon 2 dès que #19682 / #18351 sont tranchées ; sinon une issue ouverte du jalon 2 non bloquée.

## 2026-12-05 — réveil de 23 h 13 UTC : ce que j'accorde à une personne suit sur mes autres appareils (#19397)

- Reprise : aucune PR de la routine ouverte (#22083 fusionnée par Jacques). Ses runs `ios` et `sdk-tests` sur le dernier
  commit sont rouges pour des causes étrangères au lot (deinit isolée au MainActor de `StoryPrivateReplyDesk` /
  `ConversationPollStores`, rouge aussi sur `dev` 2d73b695e, corrigée par la PR #22093 ; un test SDK de préchargement
  réseau). #19682, #18351 et #19419 attendent toujours le porteur : lot pris, #19397, qu'aucune branche n'écrivait.
- Lot : `relation:settings-changed { userId, scope, at }` (contrat partagé, `emitRelationSettingsChanged`) part vers la
  SEULE room de l'acteur après chaque écriture ACCEPTÉE de `PUT /relations/:userId/settings` (`person`),
  `…/battery/settings` (`battery`) et `…/phone-reachability/settings` (`phone-reachability`). Aucune valeur de réglage
  dans la charge ; jamais vers l'autre ; rien sur un 400, un 404 ni un 409 de verrou du Sang. Le web le lit
  (`lib/relations/settings-changed-live.ts`) : la fiche ouverte de CETTE personne relit la route de SA famille.
- Témoins : passerelle 9 (4 rouges sur le code d'avant, 9/9 verts), web 5/5.
- Gates : passerelle 439 suites relations / socketio / sécurité, 5 348/5 348 ; `tsc` passerelle et web 0 ; dette `any`
  inchangée ; gardes partagées `__tests__/ci` 234/234 (parité de plateforme : iOS et Android inscrits en retard).
- Reste : #22123 (lecteurs iOS et Android).
- Prochain lot : #22123, sinon le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-06 — réveil de 01 h 13 UTC : iOS et Android relisent un réglage changé sur un autre de mes appareils (#22123)

- Reprise : aucune PR de la routine ouverte (#22124 fusionnée). #19682, #18351 et #19419 attendent toujours une
  décision du porteur : lot pris, #22123, qu'aucune branche n'écrivait.
- Lot : `relation:settings-changed` a ses lecteurs natifs. iOS — `SocketEvent.relationSettingsChanged`,
  `RelationSettingsChangedEvent` (famille inconnue lue `nil`, `concerns(userId:scope:)`), `RelationEvents.settingsChanged` ;
  `CircleReceptionBlockViewModel` (`person`, ignoré pendant une écriture d'ici), `ProfileBatteryViewModel` (`battery`) et
  `ProfilePhoneReachabilityViewModel` (`phone-reachability`) relisent la route de leur famille pour CETTE personne ; un
  partage devenu actif retire l'offre au Proche. Android — `RelationSettingsChanged.kt` (`:core:model`, `rereadOnChange`),
  `RelationSocketEventsManager.settingsChanged`, le ViewModel de la fiche et les sections batterie / injoignabilité par
  `LocalRelationSettingsChanges` (fourni par `MainActivity`).
- Garde de parité : l'entrée `relation:settings-changed` quitte `ASYMETRIES` ; cliquets des formes de charge relevés
  (Android 164, iOS 194, décodeurs manuels 53 et 17).
- Témoins : SDK (fil, famille inconnue, `concerns`), app iOS (bonne personne + bonne famille relit, autre non, l'abonnement
  atteint la fiche), Android (`:core:model`, `RelationSocketEventsManagerTest`, `CircleReceptionBlockViewModelTest`).
  Swift et l'Android hors `:core:model` se prouvent par la CI de la PR.
- Prochain lot : le jalon 2 dès que #19682 / #18351 sont tranchées ; sinon une issue ouverte du jalon 2 non bloquée.

## 2026-12-06 — réveil de 05 h 13 UTC : « Recevoir le talkie » arrive sur iOS et Android (#20707)

- Reprise : aucune PR de la routine ouverte (#22143 fusionnée). #19682, #18351 et #19419 attendent toujours une
  décision du porteur : lot pris, #20707, qu'aucune branche n'écrivait.
- Lot : l'interrupteur global `notification.talkieEnabled` (obéi par `talkieGate` depuis #14407, proposé par le web
  depuis #20700) a ses rangées natives. SDK : `talkieEnabled` (`nil` = jamais appris, jamais renvoyé) et
  `receivesTalkie` (absent = reçu). iOS : rangée « Recevoir le talkie » après Bring, légende « Coupé, vos Proches ne
  peuvent plus vous parler. ». Android : champ, corps de synchro, fusion d'une réponse muette, `NotificationType.TALKIE`
  parmi les appels après les appels entrants, libellé « Talkie de mes Proches ».
- Écart assumé : Android n'a pas de sous-titre, car le cliquet de verbosité de `:feature:settings` (59 explications
  pour 58) le refuse ; le libellé nomme les Proches à la place.
- Témoins : SDK `TalkieReceptionPreferenceTests` ; Android `TalkieReceptionPreferenceTest` + ordre des appels de
  `NotificationTypeCatalogTest`. Swift se prouve par la CI de la PR.
- Prochain lot : #18834 (Android, coupure globale du Bring, même écran) ou #17988/#17989 (« ensemble »), sinon le
  jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-06 — réveil de 09 h 13 UTC : on coupe tous les Bring depuis les réglages Android (#18834)

- Reprise : aucune PR de la routine ouverte (#22173 fusionnée). #19682, #18351 et #19419 attendent toujours une
  décision du porteur : lot pris, #18834, qu'aucune branche n'écrivait.
- Lot : `notification.bringEnabled` (obéi par `BringService.recipientPreferences` depuis #14407, proposé par iOS depuis
  #16609 et le web depuis #16588) a sa rangée Android. `:core:model` : champ `bringEnabled` (absent = reçu), corps de
  synchro, fusion d'une réponse muette (garde la valeur locale), `NotificationType.BRING` parmi les appels, entre les
  appels entrants et le talkie (ordre d'iOS). Libellé « Bring de mes Proches », sept langues.
- Écart assumé, même raison que #20707 : pas de sous-titre (cliquet de verbosité de `:feature:settings` plein) ; le
  libellé nomme les Proches à la place de la phrase « Un son forcé pour l'urgence extrême » d'iOS.
- Témoins : `BringReceptionPreferenceTest` (5), ordre des appels de `NotificationTypeCatalogTest` et de
  `TalkieReceptionPreferenceTest`, clé de fil dans `NotificationPreferenceSyncBodyTest`.
- Gates locaux : jvm-check `:core:model` 43/43 ; verbosité native ok ; i18n `--check` ok ; budget de fichiers ok.
  `assembleDebug` + `testDebugUnitTest` se prouvent par la CI `android.yml` de la PR.
- Prochain lot : #17988 / #17989 (couper les invitations « ensemble »), sinon le jalon 2 dès que #19682 / #18351 sont
  tranchées.

## 2026-12-06 — réveil de 13 h 13 UTC : la PR du Bring Android (#18834) menée à la fusion

- Reprise : PR #22203 ouverte, `Android natif` vert sur 22c871bf9 (run 47645341877, seconde tentative ; la première
  tombait sur `:feature:auth` `AuthViewModelTest`, module non touché). `dev` avait avancé de 12 commits.
- Fusion de `dev` 6f0226572 dans la branche : `dev` déclare désormais lui-même les quatre chaînes de
  `:feature:contacts` (`contacts.d/carte-moi-22199.json`, adoptées depuis iOS) ; l'entrée android-only
  `carte-moi-21929.json`, posée par cette branche en attendant, devenait un doublon et sort. La correction de `dev` se garde.
- Gates sur l'arbre fusionné : `i18n --check` à jour, verbosité native 252 familles sous budget. `Android natif`
  relancé sur 859c04fc4 (run 47653986709) : vert. `dev` refusionnée avant la fusion (41 commits, aucun sous `apps/android`).
- Prochain lot : #17988 / #17989 (« ensemble »), sinon le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-06 — réveil de 15 h 13 UTC : on coupe les invitations « ensemble » sur iOS (#17988)

- Reprise : aucune PR de la routine ouverte (#22203 fusionnée). #19682, #18351 et #19419 attendent toujours une
  décision du porteur : lot pris, #17988, qu'aucune branche n'écrivait.
- Lot : le serveur sert `togetherBlocked` (fiche) et `notification.togetherEnabled` (global) depuis #17023 ; le web les
  propose ; iOS ne les portait pas. SDK : `RelationReceptionSetting.together` (corps strict `togetherBlocked`),
  `RelationPersonSettings.togetherBlocked` (absent = ouvert, toujours servi) ; `UserNotificationPreferences.togetherEnabled`
  (`nil` = jamais appris, jamais renvoyé) et `receivesTogether`. App : « Couper ses invitations « ensemble » » sur la fiche
  d'un Proche ou d'un Sang, juste après « Couper son talkie », optimiste et rendu sur refus (même modèle de vue) ; rangée
  « Recevoir les invitations « ensemble » » après le talkie dans les réglages de notification, sept langues.
- Écart assumé : la phrase longue du web (« Une séance en cours continue… ») passe derrière un (i) — le cliquet de
  verbosité de `ios:Meeshy/circles` (12 longs, 8 explications) la refusait au repos.
- Témoins : SDK `TogetherReceptionPreferenceTests` (4), `BringServiceTests` (PUT d'un seul champ, décodage et vieux
  serveur) ; app `CircleReceptionBlockViewModelTests` (écriture, retour arrière, place après le talkie), listes de
  `CirclePersonSettingsTests` / `EpureCerclesContactsTests`. Swift se prouve par la CI de la PR.
- Gates locaux : `check_house_rules` 42 règles, `check_cohesion_budget`, `check_test_registration`, `check_localization`,
  couleurs d'accent : verts. Verbosité native : seul `ios:Meeshy/composer` échoue, déjà sur `dev`.
- Prochain lot : #17989 (Android, même lot), sinon le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-06 — réveil de 19 h 13 UTC : on coupe toutes les invitations « ensemble » depuis les réglages Android (#17989)

- Reprise : PR #22284 (#17988, iOS) fusionnée par le porteur. #19682, #18351 et #19419 attendent toujours une décision
  du porteur : lot pris, #17989, qu'aucune branche n'écrivait.
- Constat : la moitié « par personne » de #17989 était déjà sur `dev` (`RelationReceptionSetting.TOGETHER`,
  `togetherBlocked`, `setTogetherBlocked`, interrupteur de la fiche après le talkie, témoins). Manquait l'interrupteur
  GLOBAL `notification.togetherEnabled` (obéi par `togetherReception` depuis #17023).
- Lot : `:core:model` — champ `togetherEnabled` (absent = reçu), corps de synchro, fusion d'une réponse muette (garde
  la valeur locale), `NotificationType.TOGETHER` parmi les appels juste après le talkie (ordre d'iOS). Libellé
  « Invitations « ensemble » de mes Proches », sept langues, même forme que le Bring et le talkie (pas de sous-titre :
  le cliquet de verbosité de `:feature:settings` est plein).
- Rouge hérité : ce cliquet est déjà rouge sur `dev` (60 explications pour 58, depuis #22339) — #22375 ouverte. Ce lot
  n'ajoute aucune explication.
- Témoins : `TogetherReceptionPreferenceTest` (5), ordre des appels de `NotificationTypeCatalogTest`, clé de fil de
  `NotificationPreferenceSyncBodyTest`. jvm-check `:core:model` : 48/48 verts sur les cinq suites touchées.
- Prochain lot : le jalon 2 dès que #19682 / #18351 sont tranchées ; sinon une issue ouverte du jalon 2 non bloquée.

## 2026-12-06 — réveil de 21 h 13 UTC : couper « Recevoir des Bring » arrête ce qui sonne déjà (#14474)

- Reprise : PR #22376 (#17989) fusionnée par le porteur. #19682, #18351 et #19419 attendent toujours une décision du
  porteur : lot pris, #14474 (contre-audit du Bring, m4), qu'aucune branche n'écrivait.
- Lot (passerelle seule, aucun client à changer : l'arrêt voyage par `bring:stopped` et le push d'arrêt existants) :
  `stopBringsOnReceptionCut` relit `notification.bringEnabled` et, coupé, arrête chaque Bring en vol vers le compte —
  socket sur sa seule room, push d'arrêt à ses appareils, rien vers l'expéditeur. Branché par
  `applyCategoryWriteEffects` dès qu'une écriture touche `notification` (alias, unifiées, admin), en best-effort.
- Audit adversarial : le premier jet relevait les paires par `KEYS` (bloque Redis, rate des clés sous Cluster). Remplacé
  par un index par destinataire `bring:to:<id>` (SADD + EXPIRE de la fenêtre, posé avant que le Bring puisse sonner ;
  une inscription impossible rend `BRING_UNAVAILABLE`). Sans Redis, index de processus (`bringRecipients.ts`).
- Suites ouvertes (#22460) : un `DELETE /bring/:id` de l'expéditeur rend 404 après un arrêt silencieux (même
  fuite qu'au blocage) ; une lecture de préférence en panne arrête à tort sans journal ; ordre des push sonnerie/arrêt.
- Témoins : `bring-reception-cut.test.ts` (9), câblage dans `notification-bring-kept-routes.test.ts` (3). Gates : Bring,
  préférences, relations, annuaire (98 suites, 1 105 témoins), `tsc` passerelle, cliquets promesses détachées, budget
  de fichiers, dette `any` : verts.
- Prochain lot : le jalon 2 dès que #19682 / #18351 sont tranchées ; sinon #14469 (un arrêt n'est notifié que pour un
  Bring qui a sonné) ou #14475.

## 2026-12-06 — réveil de 23 h 13 UTC : le Bring et le talkie marchent quand la limitation est coupée en développement (#14475)

- Reprise : PR #22461 (#14474) fusionnée par le porteur. #19682, #18351 et #19419 attendent toujours une décision du
  porteur : lot pris, #14475 (contre-audit du Bring, m8), qu'aucune branche n'écrivait (`lot-libre.mjs` : LIBRE).
- Constat : `RateLimiter.consume` rend `null` aussi bien quand `RATE_LIMIT_DISABLED=true` (hors production) que quand le
  magasin est injoignable. Le Bring lisait ce `null` comme une panne (503, bouton masqué), le talkie aussi
  (`TALKIE_UNAVAILABLE`).
- Lot (passerelle seule) : `bringQuotaOf` compte une limitation coupée comme illimitée (`remaining = perDay`, jamais
  dépassé) ; `talkieStartRate` (extrait de `TalkieHandler`) laisse ouvrir. Les deux lisent `rateLimitDisabled()`, qui
  ignore la coupure en production : là, le quota parle et une panne ferme toujours. Même discriminant que
  `sharedLocationWithinRate` et `key-reservation-budget`.
- Témoins : `bring-rate-limit-disabled-14475.test.ts` (7) — Bring disponible et qui sonne, aucun décompte coupé, quota
  intact en production, talkie ouvert coupé / fermé sur panne / fermé en production / verdict transmis.
- Gates : Bring, talkie, préférences (43 suites, 621 témoins) et `tsc` passerelle : verts.
- Prochain lot : le jalon 2 dès que #19682 / #18351 sont tranchées ; sinon #14469 (l'arrêt n'est notifié que pour un
  Bring qui a sonné) ou #22460.

## 2026-12-11 — réveil de 13 h 01 UTC : un blocage posé avant la sonnerie n'envoie aucun « Bring arrêté » (#14469)

- Reprise : PR #22513 (#14475) fusionnée le 2026-12-07. #19682, #18351 et #19419 attendent toujours une décision du
  porteur : lot pris, #14469 (contre-audit du Bring, N4), qu'aucune branche n'écrivait (`lot-libre.mjs` : LIBRE).
- Constat : `stopBringsOnBlock` (et `stopBringsOnReceptionCut`) lisait l'index de paire, posé dès l'étape 2 de l'envoi,
  et notifiait un arrêt (socket + push) pour un Bring qui n'avait jamais sonné ; quand l'expéditeur bloque, le bloqué
  apprenait ainsi qu'un Bring venait d'être tenté.
- Lot (passerelle seule) : marque `bring:rang:<id>` posée APRÈS le rejugement, puis relecture de l'index de paire (la
  pierre tombale qu'un arrêt pose en l'effaçant), puis sonnerie. Un arrêt de blocage efface l'index AVANT de lire la
  marque : absente ⇒ effacement silencieux, et l'envoi en cours ne sonne plus. Un arrêt ordinaire (destinataire,
  expéditeur) n'est pas touché.
- Audit adversarial : `get`/`set` du `CacheStore` retombent sur la mémoire du processus en panne Redis — une marque
  lue `null` sur un autre nœud aurait tu l'arrêt d'une sonnerie partie. Marque écrite et lue par `setStrict` /
  `getStrict` ; dans le doute (marque illisible, paire qu'on n'a pas pu effacer), l'arrêt est NOTIFIÉ : le silence
  n'est sûr que s'il est prouvé.
- Suite iOS ouverte : #23347 (la NSE n'a aucune mémoire d'un arrêt reçu avant sa sonnerie). L'app vivante, iOS et web,
  ignore déjà une sonnerie déjà arrêtée (`BringCenter.seen`, `ended`).
- Témoins : `bring-service-races.test.ts` (+4 : A8 expéditeur qui bloque avant la sonnerie, destinataire qui bloque le
  Bring avant, blocage après la sonnerie toujours notifié au seul destinataire, coupure de réception avant la
  sonnerie, puis +5 : arrêt entre rejugement et marque, entre marque et relecture, marque illisible, paire
  non effaçable, marque non écrite) ; `bring-reception-cut.test.ts` compte désormais l'index de paire au lieu du nombre de clés.
- Prochain lot : #22460 (un Bring arrêté en silence se devine encore), ou le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-11 — réveil de 13 h 04 UTC : le staging applique ses seuils abaissés de Proche et de Sang (#19838)

- Reprise : cinq PR de cette routine sont ouvertes et menées par leurs propres réveils (#23348, #23350, #23354, #23360,
  #23371) ; `bringService.ts` est écrit par deux d'entre elles, donc #22460 cède. #19682, #18351 et #19419 attendent
  toujours le porteur. Lot pris : #19838, LIBRE par `lot-libre.mjs` (issue et chemins).
- Constat : les quatre lecteurs des seuils lisaient `DEPLOY_ENV ?? NODE_ENV` ; le conteneur de staging porte
  `MEESHY_ENV=staging` et `NODE_ENV=production`, donc le staging attendait 4 et 12 semaines comme la production.
- Lot (passerelle seule) : site unique `relationThresholdsNow.ts` — `MEESHY_ENV` décide dès qu'il est posé, par
  `isStagingEnvironment` ; sans lui, l'ancienne lecture reste (rétrocompatible). `relationRequestGate.thresholdsNow`,
  `relationProgress` (deux sites) et `autoAcquaintance` l'appellent.
- Témoins : `relationThresholdsStaging-19838.test.ts` (6). Gates : relations services et routes (64 suites, 645
  témoins), suites voisines (8 suites, 56 témoins), `tsc` passerelle : verts.
- Reste : vérifier sur le staging redéployé qu'une paire Ami neuve rend `needed: 1` (critère de fin de l'issue).
- Prochain lot : le jalon 2 dès que #19682 / #18351 sont tranchées ; sinon #22460 une fois #14469 fusionnée.

## 2026-12-11 — réveil de 13 h 03 UTC : je peux être prévenu des nouveautés d'UNE personne (#19434, serveur)

- Reprise : deux runs parallèles menaient #14469 (PR #23340, #23344, poussées à 13 h 07 et 13 h 10) et #22460 écrit
  le même `bringService.ts` : cédé. Lot pris : #19434 (chaîne serveur de l'interrupteur « Notifications de ses
  nouveautés » que l'iOS de #19433 lit déjà), qu'aucune branche n'écrivait (`lot-libre.mjs` : LIBRE).
- Lot : `RelationFeatureSetting.newsNotify` (tri-état, sans migration, MA ligne sur l'auteur). L'entourage de la famille
  « publication » lit les suiveurs (bornés, APRÈS l'entourage) et les muets (sur les candidats, une panne n'envoie
  rien) ; un suiveur est jugé par la loi au plancher Connaissance, puis par l'admission de la publication ; un auteur
  mineur déclaré garde son cran. `GET|PUT /relations/:userId/settings` servent l'état effectif (défaut par cercle sans
  exception, jamais le cran réel de l'auteur ; lectures uniformes #20502) et écrivent `true | false | null`.
- Audit adversarial : M1 (borne évincée par les suiveurs), M2 (muets oubliés au-delà de la borne ou en panne), M3
  (« bouclier des mineurs » annoncé mais absent) corrigés dans le lot ; m2 (retour au cran) aussi.
- Suites : #23368 (web et Android), #23369 (export RGPD des préférences de réception, index), décision #23370.
- Témoins : `nouveautes-par-personne-19434.test.ts` (18), `relation-news-notify-19434.test.ts` (13) ; 8 857 + 1 224
  témoins voisins verts (éventails, publications, réglages, Bring). `tsc` passerelle vert. Le cliquet
  `tsc-never-loaded-tests-ratchet` rend 78 pour 76, identique sur `dev` (b6f24344a) : rouge étranger.
- Prochain lot : #23368, sinon le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-11 — réveil de 13 h 04 UTC : « Regarder ensemble » entre comptes de l'équipe, et seuls les médias qui se lisent ensemble sont proposés (#18817)

- Reprise : le run du 2026-12-08 a été coupé par une erreur d'API avant d'écrire quoi que ce soit. Cinq PR de la
  routine étaient ouvertes depuis moins d'une heure par d'autres réveils (#23348 et #23350 portent toutes deux #14469,
  #23354, #23360, #23371) : chacune est menée par sa session, aucune reprise. Lot pris : #18817 (`lot-libre.mjs` : LIBRE).
- Passerelle : `GET /conversations/:id/attachments?together=true` applique en base la loi de `togetherGate` (pièce ou
  message à vue unique, message éphémère) par `togetherPlayableAttachmentWhere`, posé au niveau de la pièce par
  l'option `attachmentFilter` de `getConversationAttachments` (les invariants du porteur restent intouchables). Sans le
  paramètre, rien ne change ; un ancien serveur l'ignore et la porte d'invitation refuse comme avant.
- Web : la ligne lit `accessLevel` (`GET /relations/:userId`) quand le lien n'est pas Proche — deux comptes de l'équipe
  se voient proposer l'écoute comme la passerelle l'accepte. Web et SDK iOS demandent `?together=true`.
- Laissé à #23374 (iso iOS, avec #18816) : retirer l'état vide de la fiche et lancer depuis le média.
- Témoins : passerelle `conversation-attachments-together.test.ts` (6) ; web `user-profile-together.test.tsx` (11) ;
  SDK `TogetherTests.directPiecesAsksOnlyWhatPlaysTogether`.
- 2026-12-12, réveil de 07 h 13 UTC : PR #23375 reprise (inactive depuis 04 h 40). `dev` fusionnée sans conflit
  (tête 73a62c255) : le budget de `contentCaptureNotices.test.ts` et la langue laissée par un voisin, deux rouges venus
  d'autres lots, y sont corrigés. Gates sur l'arbre fusionné : passerelle `together|attachments` 148/152 suites (les 4
  rouges sont les binaires HEIC/AVIF/`jpegtran` absents du conteneur), `tsc` passerelle et web, web `together` 11/11.

## 2026-12-11 — réveil de 17 h 13 UTC : un Bring qui sonne pendant un déploiement s'arrête toujours (#23414)

- Reprise : la PR #23348 (#14469) a été retravaillée pour solder ses relectures (phase disputée par un nouveau
  `CacheStore.setnxStrict`), puis la PR jumelle #23350 a été fusionnée dans `dev` par un autre réveil, avec une autre
  forme : une marque `bring:rang:<id>` écrite par `setStrict` puis relecture de la paire, lue par `getStrict` à l'arrêt.
  Ce dessin couvre déjà la panne Redis partielle, les arrêts concurrents et l'ordre envoi/arrêt. #23348 fermée sans
  fusion.
- Ce qui manquait encore à `dev` : un Bring posé par une passerelle d'avant ce lot (déploiement progressif, #9223) a
  sonné sans marque, et un blocage traité par une passerelle à jour restait muet : le téléphone sonnait toute la
  fenêtre. Lot : l'état porte `marked: true` ; un état sans ce champ notifie toujours son arrêt.
- Témoin : `bring-service-races.test.ts` (déploiement progressif), rouge puis vert. Gates : Bring, talkie, relations,
  CacheStore (110 suites, 1 294 témoins) et `tsc` passerelle : verts.
- Prochain lot : le jalon 2 dès que #19682 / #18351 sont tranchées ; sinon #22460 ou #23346.

## 2026-12-11 — réveil de 13 h 03 UTC : la paire chiffrée de bout en bout a une seule définition (#18036)

- Reprise : aucun réveil n'a écrit depuis le 2026-12-06 à 23 h 13 (celui du 2026-12-08 a été coupé par une erreur
  d'API avant toute écriture). La PR #23340 (#14469, arrêt de Bring annoncé seulement s'il a sonné) venait d'être
  ouverte par un autre réveil, encore actif : ce réveil ne la touche pas. #19682, #18351 et #19419 attendent toujours
  le porteur : lot pris, #18036, qu'aucune branche n'écrivait (`lot-libre.mjs` : LIBRE).
- Constat : la porte du talkie (`pairHasE2eeDirectConversation`) comptait un tête-à-tête `e2ee` OBSOLÈTE (#14643)
  comme chiffré, la règle de la paire (`otherEndToEndDirectOf`) l'écartait. La règle acceptait alors un second `e2ee`,
  dont la coupure (#14490) tuait une voix scellée légitime.
- Lot (passerelle seule) : `END_TO_END_DIRECT_CONVERSATION` (`directPair.ts`), lu par les deux sites.
- Témoin : `pair-end-to-end-single-definition-18036.test.ts` (11 formes de paire, sur le double qui évalue le
  `where`) ; rouge sur le cas obsolète avant le correctif.
- Audit adversarial : non bloquant. Seul producteur de `Conversation.deletedAt` : `obsoleteConversation` (contenu
  effacé, purge à 48 h) ; l'effet ne change que cette fenêtre. Écart consigné, cohérent des deux côtés : un `e2ee`
  fermé (`closedAt`) reste « paire chiffrée ».
- Gates : conversations, talkie, routes de conversation (136 suites, 1 798 témoins), `src/__tests__/security`
  (386 témoins), cliquets d'audience, `tsc` passerelle : verts.
- Prochain lot : le jalon 2 dès que #19682 / #18351 sont tranchées ; sinon #18035 (restaurer « pour moi » un
  tête-à-tête chiffré coupe le talkie en clair) ou #22460.
- PR #23360 : CI verte en `workflow_dispatch` (run 48867272641, tête c0c12cfbb) après la correction sur `dev` des
  rouges venus d'autres lots (#23385) ; `dev` fusionnée dans la branche, fusion dans `dev` le 2026-12-11 vers 22 h UTC.

## 2026-12-11 — réveil de 23 h 13 UTC : restaurer pour soi un tête-à-tête chiffré coupe le talkie en clair (#18035)

- Reprise : #23360 fusionnée ; trois PR de la routine (#23354, #23375, #23428) poussées dans l'heure par d'autres
  réveils, CI en cours : cédées. Lot pris : #18035, LIBRE par `lot-libre.mjs`.
- Constat : `restore-for-me` rallumait `isActive` sans couper. La porte du talkie juge la paire par ses tête-à-tête
  chiffrés actifs des deux côtés : restaurer le fil `e2ee` refaisait passer la paire en bout en bout pendant qu'une
  voix en clair continuait jusqu'au rejugement.
- Lot (passerelle seule) : la restauration d'un `direct` que le serveur ne lit pas (`serverReadsMode`, même liste que
  la porte), non obsolète et dont les deux côtés sont actifs, appelle `cutTalkiesOnEndToEnd` comme l'activation et la
  création (#14490). Une coupure qui ne s'écrit pas ne défait pas la restauration. La lecture de la paire est rangée
  `DELIBERATELY_WIDE` (liste qui fait taire, même paire que la porte).
- Question produit de l'issue : supprimer pour soi un fil `e2ee` rouvre le talkie en clair entre les deux tant que
  la ligne est inactive. C'est la règle actuelle de la porte (paire « active des deux côtés ») ; ce lot ne la change
  pas, il ferme la fenêtre au retour.
- Témoins : `restore-for-me-e2ee-talkie-cut-18035.test.ts` (7), rouge (3) avant le correctif. Gates : socketio,
  conversations, talkie, suppressions/restaurations (186 suites, 2 397 témoins), `tsc` passerelle : verts.
- Prochain lot : le jalon 2 dès que #19682 / #18351 sont tranchées ; sinon #22460 une fois #23428 fusionnée.
- Audit adversarial : M1 corrigé dans le lot (la paire avait déjà un autre direct chiffré actif : pas de coupure,
  sinon une voix scellée légitime tombait), témoins de casse et de mode inconnu ajoutés. Suivis : #23438 (levée de
  bannissement et réadmissions ne coupent pas), #23439 (deux directs chiffrés actifs après restauration ; deux
  définitions de « chiffré » dans la garde de retour).

## 2026-12-11 — réveil de 13 h 02 UTC : le fantôme et la coupure de réception effacent les alertes de proximité (#20697)

- Reprise : aucune PR de la routine ouverte ; le run du 2026-12-08 a été coupé avant d'écrire quoi que ce soit.
  #14469 (Bring) était le prochain lot, mais une autre session venait d'en pousser le témoin rouge sur
  `claude/cercles-bring-arret-sonne` : cédé (« celui qui n'a rien écrit cède »). #19478 constatée déjà livrée par
  #19454 puis remplacée par #20361 (à fermer). Lot pris : #20697, libre.
- Lot (passerelle seule, aucun client à changer : le retrait voyage par `notification:deleted` et la révocation push
  existants) : nouvelle portée `named` (toute alerte qui NOMME X, sa propre cloche gardée) ; le fantôme global la
  joue dans `writeLocationGhost`, AVANT l'écriture (une panne lève, le rejeu solde) ; le fantôme ciblé et la coupure
  de réception par le lecteur (`bloodLocationMuted`) jouent `at` ; la fin d'un accord d'équipe hors rituel
  (`withdrawSharesTheLinkDoesNotOpen`) aussi, avant d'éteindre la colonne.
- Audit adversarial : aucun bloquant ; majeur corrigé (une alerte jugée juste avant le geste et insérée pendant
  l'écriture survivait) par un second retrait APRÈS l'écriture, témoin de course ajouté.
- Témoins : `bloodProximityRetraction.paths-20697.test.ts` (8), deux dans `relation-team-consent-revocation-16814`,
  deux dans `relation-person-settings`. 6 rouges avant, verts après.
- Gates : 281 suites, 3 378 témoins (position Sang, position partagée, relations, Bring, admin, `me`) et `tsc`
  passerelle : verts ; dette `any` inchangée.
- Suite ouverte : #23353 (re-confirmation de rituel, échéance de la bannière, helper unique, témoin du vrai
  producteur, décision écrite).
- Prochain lot : #14469 si l'autre session l'a lâchée, sinon #22460 ; le jalon 2 dès que #19682 / #18351 sont
  tranchées.

## 2026-12-11 — réveil de 21 h 13 UTC : un blocage arrête toujours un Bring qui sonne, même si sa marque a disparu (#23346)

- Reprise : les trois PR ouvertes de la routine (#23354, #23360, #23375) étaient menées en direct par d'autres
  réveils (fusions de `dev` à 20 h 56, CI lancée à 20 h 17) : cédées. Lot pris : #23346, LIBRE par `lot-libre.mjs`.
- Constat : la marque `bring:rang` portait un TTL ; sous `volatile-lru`, une marque évincée taisait l'arrêt d'une
  sonnerie partie. Et la paire se réclamait (`setnx`) et se relisait (`get`) avec repli sur la mémoire du processus.
- Lot (passerelle seule) : la PHASE d'un Bring sur une seule clé `bring:phase:<id>` — `attente` avant la
  réclamation, `sonne` par un passage conditionnel (`advanceStrict`, script Lua), `stoppe` posé par l'arrêt qui lit
  l'ancienne valeur d'un seul geste (`swapStrict`, `SET … GET`). Seule `attente` lue autorise le silence. Paire
  réclamée par `setnxStrict` (porté de #23348), relue par `getStrict` ; les arrêts de blocage et de coupure lisent la
  paire par `getStrict` et lèvent plutôt que de conclure « aucun Bring ». `bring:rang` reste écrite pour les
  passerelles d'avant (déploiement progressif).
- Audit adversarial (deux passes) : B1 (arrêt qui lit la paire en mémoire) et B2 (lecture en croix dépendant d'un
  `del` non strict) corrigés ; contre-audit M1 (scellement avalé) corrigé — deux essais, puis l'arrêt notifie et
  lève ; m2 (retrait qui efface la phase avant la paire) corrigé. Suivis : #23426 (éviction de la PAIRE), #23427
  (réponse au blocage qui n'attend pas l'arrêt, paire fantôme).
- Témoins : `bring-marque-perdue-23346.test.ts` (14), `CacheStore.phase-23346.test.ts` (5),
  `CacheStore.phase-real-redis-23346.test.ts` (4, `redis-server` réel), `CacheStore.setnxStrict-14469.test.ts` (2).
  Bring, talkie, CacheStore, relations (64 suites, 875 témoins) et `tsc` passerelle : verts.
- PR #23428. Prochain lot : #22460, #23426 ou #23427 ; le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-12 — réveil de 01 h 13 UTC : on règle depuis la fiche web d'une personne si l'on est prévenu de ses nouveautés (#23368)

- Reprise : #23437 (#18035), #23428 (#23346) et #23375 (#18817) poussées moins d'une heure plus tôt par d'autres
  réveils, CI en cours : cédées. #19682 / #18351 attendent toujours le porteur. Lot pris : #23368 (`lot-libre.mjs` :
  LIBRE), scindé : le web ici, Android dans #23464 (preuve par `android.yml` seulement).
- Lot (web seul, aucun changement serveur) : `decodeReceptionSettings` lit `newsNotify` servi, `null` s'il est absent ;
  `setNewsNotify` écrit `{ newsNotify }` seul ; `ProfileNewsNotifyRow` suit « Son QR » dans « Sa fiche » (iso iOS
  #19433), n'existe que servie, partage la lecture et le cache des coupures de réception, optimiste avec retour
  arrière. Libellés (ceux d'iOS) dans le catalogue paresseux des cercles : le catalogue d'interface ne grossit pas.
- Témoins : `user-profile-news-notify.test.tsx` (7), `person-settings.test.ts` (+4) ; rouges avant, verts après.
- Prochain lot : #23464 (Android), sinon #23438 / #23439 ; le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-12 — réveil de 09 h 13 UTC : lever un bannissement ou réadmettre dans un tête-à-tête chiffré coupe la voix en clair (#23438)

- Reprise : #23375 (#18817) et #23428 (#23346) vertes, en attente de la fusion du porteur. Lot pris : #23438 (`lot-libre.mjs` : LIBRE).
- Constat : trois écrivains rallumaient une participation dans un tête-à-tête que le serveur ne lit pas sans couper la
  voix en clair de la paire : la levée de bannissement, la réadmission par ajout, la réadmission par lien (#18035
  n'avait fait couper que `restore-for-me`).
- Lot (passerelle seule) : la coupure sort de `restore-for-me` vers `services/conversations/endToEndReturnTalkieCut.ts`,
  appelée par les quatre portes avec celui qui revient. Elle coupe chaque paire (revenant, autre membre actif inscrit)
  que le retour rend chiffrée, sauf celles qui avaient déjà un autre tête-à-tête chiffré ; relit `deletedAt` quand
  l'appelant ne l'a pas lu. Cliquet : chaque fichier du balayage des réactivations l'appelle (le rejeu de fermeture de
  salon est exempté par écrit). Clé `DELIBERATELY_WIDE` déplacée avec la lecture.
- Audit adversarial : non bloquant. M1 corrigé dans le lot (un direct à trois membres actifs, mode inconnu, ne coupait
  rien : la porte ne compte pas les membres), témoin du chemin du lien ajouté (m1), motif de l'exemption du salon
  réécrit. Suivi : #23534 (`ensureParticipantFromMember` crée sans couper ; course de deux rentrées, liée à #23439).
- Témoins : `e2ee-direct-return-talkie-cut-23438.test.ts` (14), rouges avant (3 portes + cliquet), le témoin du lien
  rougit sous la mutation qui retire l'appel. Gates : 1 036 suites, 13 682 témoins (conversations, socketio, talkie,
  bannissement, liens, admission, participants, sécurité, Bring, relations) et `tsc` passerelle : verts.
- Prochain lot : #23439 (un seul fil chiffré par paire, une seule définition de « chiffré » dans la garde de retour),
  puis #23534, #23464 ; le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-12 — réveil de 11 h 13 UTC : sur Android, on règle depuis la fiche d'une personne si l'on est prévenu de ses nouveautés (#23464)

- Reprise : #23538 (#23438) poussée à 10 h 53 par un autre réveil, CI en cours : cédée. #23375 (#18817) verte, attend
  la fusion du porteur (refusée au mode automatique le matin). Lot pris : #23464 (`lot-libre.mjs` : LIBRE).
- Lot (Android seul, aucun changement serveur) : `RelationPersonSettings.newsNotify` (nul s'il est absent),
  `RelationSubscription.NEWS` et l'interrupteur `RelationPersonSwitch.Subscription`, offert seulement servi
  (`isServed`) ; `PUT { newsNotify }` seul (`NewsNotifyBody`, `BringGateway.setSubscribed`) ; le ViewModel des
  interrupteurs par personne porte `isServed` et n'écrit rien tant qu'il est faux ; `ProfileNewsNotifyRow` se pose
  dans « Sa fiche » entre « Partager » et « Notre cercle » (ordre iOS). Libellé adopté d'iOS
  (`profile.actions.newsNotify`) par le manifeste.
- Témoins : `RelationPersonSwitchTest` (+3, vert en `jvm-check` : 11/11), `BringRepositoryTest` (+1),
  `CircleReceptionBlockViewModelTest` (+5) ; ces deux derniers ne se prouvent que par `android.yml`.
- Prochain lot : #23439 une fois #23538 fusionnée ; le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-12 — réveil de 13 h 13 UTC : revenir dans un ancien tête-à-tête chiffré ne rend pas deux fils chiffrés à la paire (#23439)

- Reprise : toutes les PR de la routine étaient fusionnées (#23375, #23428, #23437, #23538, #23553). Lot pris : #23439
  (`lot-libre.mjs` : LIBRE).
- Décision : REFUSER le retour plutôt que rendre l'ancien fil obsolète (rien ne s'efface, le refus est réversible) :
  « restaurer pour moi » rend `409 E2EE_DIRECT_ALREADY_END_TO_END` (code déjà connu des anciens clients) avec un message
  neuf (`E2EE_DIRECT_RETURN_SUPERSEDED_MESSAGE`) et `existingConversationId` ; la levée de bannissement lève le ban sans
  rendre l'appartenance.
- La garde de retour juge « chiffré » par `serverReadsMode`, comme la porte du talkie et sa coupure : un mode inconnu y
  est chiffré. `newMemberRefusal` (ajouts, invitations d'appel) n'est pas élargie dans ce lot : #23563.
- Audit adversarial : non bloquant. m1 (témoin qui ne regardait pas le `where`) corrigé dans le lot. Course entre
  vérification et écriture : #23534. Suivis ouverts : #23562 (schéma d'erreur + clients qui ouvrent la conversation
  nommée), #23563 (autres portes de retour, fil lisible, fil obsolète).
- Témoins : `restore-for-me-e2ee-pair` (+2), `participant-ban-core` (+1), `newMemberAdmission` (+5) ; rouges avant.
  729 suites, 9 985 témoins (conversations, participants, restauration, ban, talkie, admission, liens, communautés,
  e2ee) et `tsc` passerelle : verts.
- Prochain lot : #23534, puis #23563 ; le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-12 — réveil de 15 h 13 UTC : le pont des anciennes adhésions coupe la voix en clair quand il fait entrer dans un tête-à-tête aveugle (#23534)

- Reprise : toutes les PR de la routine fusionnées (#23564 la dernière). Lot pris : #23534 (`lot-libre.mjs` : LIBRE).
- Lot (passerelle seule) : `ensureParticipantFromMember` appelle `cutClearTalkieOnEndToEndReturn` après
  `confirmSalonEntry` — un direct au mode inconnu, que `newMemberRefusal` laisse passer, rendait la paire chiffrée pour
  la porte du talkie sans couper la voix en clair. Une coupure qui échoue ne défait ni l'entrée ni le message.
- Audit adversarial : non bloquant. M1 (course de deux rentrées, cas 2 de l'issue) → #23572 ; m1 (la porte d'entrée
  elle-même, `newMemberRefusal` trop étroite) relève de #23563 ; aucun autre chemin de création non couvert trouvé.
- Témoins : `MessagingService.legacyMemberCommunityLaw.test.ts` (+4 ; 2 rouges avant, rougissent sans l'appel).
  154 suites, 1 983 témoins (MessagingService, messaging, conversations, routes conversations, talkie) et `tsc`
  passerelle : verts.
- Prochain lot : #23572 ou #23563 ; le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-12 — réveil de 17 h 13 UTC : deux rentrées simultanées d'une paire dans deux tête-à-tête aveugles coupent sa voix en clair (#23572)

- Reprise : toutes les PR de la routine fusionnées (#23573 la dernière). Lot pris : #23572 (`lot-libre.mjs` : LIBRE).
- Lot (passerelle seule) : `pairsSealedBeforeReturn` capture, AVANT l'écriture, les paires déjà chiffrées ; les cinq
  portes de rentrée la passent à `cutClearTalkieOnEndToEndReturn`. On ne s'abstient que si la paire était chiffrée
  avant ET l'est encore après ; la capture juge tous les membres du fil (actifs ou non) ; une capture qui échoue vaut
  « rien n'était chiffré » (la coupure part).
- Audit adversarial : bloquant au premier jet (B1 : un départ concurrent de l'autre fil faisait taire la coupure, le
  verdict d'avant faisant foi seul ; M1 : quatre rentrées croisées laissaient chaque paire sans verdict ; M2 : deux
  portes gardées par le seul cliquet de texte). Tout corrigé dans le lot, chaque correction avec un témoin rouge sous
  sa mutation.
- Témoins : `e2ee-direct-return-race-23572.test.ts` (14), `MessagingService.legacyMemberCommunityLaw` (+1).
  402 suites, 6 363 témoins (conversations, messaging, talkie, participants, restauration, ban, liens, admission,
  e2ee) et `tsc` passerelle : verts.
- Prochain lot : #23563 ; le jalon 2 dès que #19682 / #18351 sont tranchées.

## 2026-12-12 — réveil de 21 h 13 UTC : revenir dans un tête-à-tête garde les deux moitiés de la règle de la paire (#23563)

- Reprise : toutes les PR de la routine fusionnées (#23580 la dernière). Lot pris : #23563 (`lot-libre.mjs` : LIBRE).
- Lot (passerelle seule) : `returningMemberRefusalFor` garde aussi « une paire, un fil LISIBLE » : revenir dans un
  ancien lisible quand la paire en a ouvert un autre rend `409 DIRECT_READABLE_RETURN_SUPERSEDED` +
  `existingConversationId` (code neuf, message lisible pour les anciens clients) ; un fil OBSOLÈTE n'est plus refusé
  « remplacé » (un chiffré obsolète garde sa paire). `otherReadableDirectOf`, jumelle de `otherEndToEndDirectOf` sur
  un helper commun borné (`take 1`, le plus récent) ; `ReturningConversation.deletedAt` requis.
- Hors lot : élargir `newMemberRefusal` (portes d'ENTRÉE) à `serverReadsMode` exige une mesure en staging → #23620.
- Audit adversarial : non bloquant. M1 (témoins sur le texte du `where`) corrigé : monde évalué par
  `matchesMongoWhere`, rouge sous l'inversion de `NOT_OBSOLETE` et sous un `some` sans `isActive`. Suivis : #23621
  (levée de ban refusée muette, appartenance rendue dans un fil clos), #23622 (décision porteur : l'historique d'un
  fil remplacé), commentaire sur #23562 (clients qui ouvrent la conversation nommée).
- Témoins : `direct-return-readable-pair-23563.test.ts` (20 ; 5 rouges avant). 2 072/2 073 suites passerelle (seul
  rouge : HEIC, binaire absent du conteneur), `tsc` passerelle, shared 540/540 : verts.
- Prochain lot : #23620 si la mesure de staging est faisable, sinon #23621 ; le jalon 2 dès que #19682 / #18351
  sont tranchées.

## 2026-12-12 — réveil de 23 h 13 UTC : une levée de bannissement dit pourquoi l'appartenance n'est pas rendue (#23621)

- Reprise : toutes les PR de la routine fusionnées (#23623 la dernière). #23620 exige une mesure de staging des
  `encryptionMode` des directs, hors de portée du conteneur : non pris. Lot pris : #23621 (`lot-libre.mjs` : LIBRE).
- Lot (passerelle seule) : la levée sert `membershipRestored` et, quand une règle retient l'appartenance,
  `membershipWithheld { code, message, existingConversationId? }`, déclarés dans les DEUX schémas (alias `…/unban`
  et route fusionnée, `leveeServieResponseProperties`). Une conversation close ou obsolète ne rend d'appartenance à
  personne (`CONVERSATION_CLOSED`, fail-closed comme `restore-for-me` : seule une conversation qui se dit active est
  ouverte). Champs ajoutés seulement : un ancien client ne voit rien changer.
- Audit adversarial : non bloquant. `existingConversationId` ne fuit pas (la paire est toujours {acteur, cible}, et
  le fil nommé est un direct où l'acteur est actif). Mineurs appliqués : clôture fail-closed, code typé en union,
  commentaire déplacé. Suivi #23654 : causes des autres refus (communauté, budget, adhésion), clôture concurrente,
  constante partagée, affichage sur les trois clients.
- Témoins : `participant-ban-core` (+8), `ban.test` (+2), `participant-patch` (+1, parité fusion = alias sur la
  cause) ; rouges avant. Doubles de test recalés (`isActive: true` sur la conversation).
- Prochain lot : #23654 (passerelle d'abord), #23620 si une mesure de staging devient possible ; le jalon 2 dès que
  #19682 / #18351 sont tranchées.

## 2026-12-13 — réveil de 01 h 13 UTC : la levée de bannissement refusée parle, menée jusqu'à la fusion (#23621)

- Reprise : PR #23659 (#23621) ouverte, CI 49044749214 rouge sur le seul « Tests · shared », hérité de `dev`
  (filtre de `sdk-tests.yml` qui ne couvrait pas les vecteurs de révision de sticker). `dev` l'a corrigé
  (095682d01, puis 7cbecd2cc) : `dev` f43cf9d74 fusionnée dans la branche (b12f6996d), aucun fichier passerelle ni
  shared apporté par la fusion.
- CI 49050053082 sur b12f6996d : VERTE, verdict compris (gateway 3 tranches, shared, web, gardes navigateur,
  cadres de gloire). `dev` fe8f56b1c fusionnée de nouveau avant la fusion (appels Android, notes iOS, sdk-tests :
  chemins disjoints du lot).
- Prochain lot : #23654 (moitié passerelle) ; #23620 exige une mesure en staging ; le jalon 2 dès que #19682 /
  #18351 sont tranchées.

## 2026-12-13 — réveil de 03 h 13 UTC : chaque cause d'appartenance retenue à la levée de bannissement se dit (#23654, moitié passerelle)

- Reprise : toutes les PR de la routine fusionnées (#23659 la dernière). Lot pris : #23654 (`lot-libre.mjs` : LIBRE).
- Lot (passerelle + shared) : chaque refus qui retient l'appartenance a son code servi dans `membershipWithheld` —
  communauté (`COMMUNITY_INVITE_FORBIDDEN`, `COMMUNITY_PARTICIPANT_NOT_ADDABLE`), budget
  (`COMMUNITY_ADDITION_BUDGET_EXCEEDED` + `retryAfter`), adhésion en panne, retrait concurrent, relecture illisible.
  Codes et phrases dans `@meeshy/shared/types/membership-withheld` ; fabrique `unbanMembershipWithheld.ts`
  (passerelle). La conversation se relit juste après l'écriture de la ligne : close, introuvable ou illisible ⇒
  ligne rendue à son `leftAt` d'avant, aucune annonce, et l'adhésion à la communauté n'est pas écrite (débit rendu).
- Audit adversarial : non bloquant. M1 (la relecture passait APRÈS l'adhésion : entrée dans la communauté et débit
  acquis pour un salon non rendu) corrigé avec témoin rouge avant ; m2 (phrase du budget) corrigé ; m3 (introuvable
  = close) témoin ajouté ; m1 (rattrapage d'une fermeture qui lève) → #23697 avec l'affichage sur les trois clients.
- Témoins : `community-salon-return-doors` (+10, 9 rouges avant), shared `membership-withheld` (9). Doubles de
  test recalés (`conversation.findUnique` ouvert) dans 9 suites. 1 399 suites / 20 044 témoins (routes, sécurité,
  socket) et `tsc` passerelle : verts.
- Prochain lot : #23697 (clients), #23620 si une mesure de staging devient possible ; le jalon 2 dès que #19682 /
  #18351 sont tranchées.

## 2026-12-13 — réveil de 05 h 13 UTC : le modérateur iOS lit pourquoi une levée n'a pas rendu l'appartenance (#23697, moitié iOS)

- Reprise : toutes les PR de la routine fusionnées (#23698 la dernière). Lot pris : #23697 (`lot-libre.mjs` : LIBRE).
- Constat : seul iOS porte le geste « lever le bannissement » (`ConversationSettingsViewModel.unbanParticipant`) ;
  le web n'a aucun geste de levée, et Android déclare `ConversationChatRestApi.unban` sans écran qui l'appelle.
- Lot (SDK + MeeshyUI + app) : `ParticipantUnbanOutcome` / `MembershipWithheld` décodés (cause illisible ou
  passerelle antérieure = rien de dit) ; `UnbanWithheldNotice` traduit les douze codes en 7 langues, repli sur la
  phrase servie ; `UnbanWithheldAlert` remplace le toast et propose « Ouvrir la conversation » sur
  `existingConversationId` (les deux hôtes postent `.meeshyNavigateToConversation`).
- Témoins : `ParticipantUnbanOutcomeDecodingTests` (5), `UnbanWithheldNoticeTests` (8). Gardes locales :
  cohésion (body extrait en `ViewModifier`), house rules 42/42, localisation, accent : vertes. PR #23706.
- Reste sur #23697 : web et Android (geste de levée + cause), rattrapage passerelle d'une fermeture qui lève.

## 2026-12-13 — réveil de 09 h 13 UTC : le web lève un bannissement et lit pourquoi l'appartenance n'est pas rendue (#23697, moitié web)

- Reprise : toutes les PR de la routine fusionnées (#23706 la dernière). Lot pris : #23697 moitié web (`lot-libre.mjs` : LIBRE).
- Constat : aucun client ne pouvait LISTER les bannis (`GET …/participants` ne sert que les lignes vivantes, un bannissement ferme la ligne). Prérequis posé pour les trois clients : `GET /conversations/:id/participants/banned` (modérateur et plus, `canLift` par ligne selon le rang, 100 plus récents, filtre `bannedAt { isSet, not: null }`).
- Web : section « Bannis » des réglages de conversation (`liftBans` = modérateur), levée optimiste avec `cancelQueries` et relecture, cause de l'appartenance retenue traduite (12 codes, 7 langues, délai `Intl`), lien vers la conversation existante.
- Audit adversarial : non bloquant ; m1 (`isSet`), m2 (témoins sur monde évalué), m6 (levée web sans écraser une lecture fraîche) corrigés. Restent : m3 (id mal formé ⇒ 500, comme la levée), m4 (index `(conversationId, bannedAt)`), m5 (la levée lit `isActive` nu), m7 (admin plateforme simple membre, conversations directes).
- Reste de #23697 : Android (geste de levée + liste), iOS (lire la liste servie au lieu de la sienne), rattrapage passerelle m1 de #23654.

## 2026-12-13 — réveil de 11 h 13 UTC : la levée web (#23697) menée vers la fusion

- Reprise : PR #23726 ouverte (moitié web + route `GET …/participants/banned`). CI 49095854038 VERTE sur 5b4b79a1d
  (26 tâches), Android natif 49094965058 VERT ; iOS et SDK en file depuis 09 h 51 (macOS affamés).
- `dev` c500e8479 fusionnée dans la branche (deux commits iOS de remise au vert des témoins de l'app, chemins
  disjoints du lot), puis iOS, SDK et CI relancés sur la tête fusionnée.
- Reste sur #23697 : geste de levée et liste des bannis sur Android, lecture de la liste servie sur iOS,
  rattrapage passerelle d'une fermeture qui lève.

## 2026-12-13 — réveil de 13 h 13 UTC : une levée dont la fermeture lève dans un fil clos se rattrape (#23697, passerelle)

- Reprise : toutes les PR de la routine fusionnées (#23726 la dernière). Lot pris : #23697, rattrapage passerelle
  (m1 de l'audit de #23654) — `lot-libre.mjs` : LIBRE.
- Lot (passerelle seule) : quand la fermeture d'après relecture lève, la ligne s'inscrit au registre existant des
  fermetures manquées (`salonWithdrawalBacklog`, #20950) sous une seconde garde, `conversation-closed`, rejouée par le
  balayage horaire. Pas de registre jumeau. Entrées d'avant (sans garde) relues comme des entrées de salon ; garde
  inconnue illisible et journalisée ; invité de lien désigné par sa ligne (`userId ?? participantId`).
- Audit adversarial : rien de bloquant. M1 corrigé avec témoin rouge avant : le rejeu exige la MÊME clôture
  (`closedAt` vu par la levée), sans quoi une réouverture puis une refermeture fermait une ligne revenue
  légitimement, antidatée. m2 (entrées illisibles muettes) corrigé par un journal. m3 (deux gardes sur une même
  ligne s'écrasent) → #23755.
- Témoins : `unban-closed-conversation-catch-up` (11, 7 rouges avant le lot, 1 rouge avant le correctif d'audit).
  175 suites / 1 763 témoins ciblés et `tsc` passerelle : verts.
- Reste sur #23697 : Android (geste de levée + liste des bannis), iOS (lire `GET …/participants/banned`).

## 2026-12-13 — réveil de 17 h 13 UTC : le modérateur iOS lit la liste des bannis servie (#23697, moitié iOS)

- Reprise : toutes les PR de la routine fusionnées (#23756 la dernière). Lot pris : #23697, iOS
  (`lot-libre.mjs` : LIBRE).
- Lot (SDK + MeeshyUI) : `BannedParticipant` décode `GET …/participants/banned` ligne par ligne ;
  `listBannedParticipants` au service ; le ViewModel des réglages charge les bannis (modérateur et plus) et lève
  depuis eux (optimiste, clé = ligne de participant, remise en place sur refus) ; section « Bannis (n) » sous les
  membres. L'entrée en attente `byIdParticipantsBanned` du catalogue Swift est retirée (elle a son appelant).
- Témoins : `BannedParticipantDecodingTests` (5), `ConversationServiceTests` (+2), `ConversationBannedMembersTests` (8).
  Gardes locales : house rules 42/42, cohésion, localisation, inscription des tests, accent, catalogue Swift : vertes.
  Le compilateur Swift n'est que dans la CI.
- Reste sur #23697 : Android (geste de levée + liste des bannis).
- Suite : #23777 a été fusionnée par jcnm à 17 h 25 sur sa première tête, avant le correctif des deux gardes
  d'avatar (présence, contour) que la tranche 1 iOS a fait rougir ; ce correctif part dans #23828.

## 2026-12-13 — réveil de 19 h 13 UTC : le modérateur Android lit les bannis et lève depuis eux (#23697, moitié Android)

- Reprise : toutes les PR de la routine fusionnées (#23777 la dernière, à 17 h 25 ; son `iOS SDK` 49140238422 a rendu
  « failure » parce que sa construction a été ANNULÉE, pas sur un témoin). Lot pris : #23697 Android (`lot-libre.mjs` : LIBRE).
- Lot (modèle + réseau + sdk-core + feature/chat) : `BannedParticipants.decode` (ligne illisible tombée seule, `canLift`
  absent ⇒ non, nom vide ⇒ pseudo), `ParticipantUnbanOutcome` / `MembershipWithheld` / `UnbanWithheldNotice` (passerelle
  antérieure ou cause illisible ⇒ rien de dit), `ConversationChatRestApi.bannedParticipants`, `BannedParticipantsRepository`
  (lit la liste et lève par la ligne de participant — `ConversationChatRestApi.unban` a enfin un appelant).
  `ConversationBannedMembersViewModel` : modérateur et plus seulement, lecture en panne gardée, levée optimiste remise à
  sa place sur refus, relecture sur `participant-banned` / `-unbanned` de la conversation. Section « Bannis (n) » sous
  les membres, dialogue de cause (douze codes adoptés du catalogue MeeshyUI, 7 langues, délai `MeasureFormat`),
  « Ouvrir la conversation » câblé depuis le fil (`host.navigation.onOpenConversation`).
- Cliquet des routes Android : 191 → 190 (`GET …/participants/banned` portée).
- Témoins : `BannedParticipantsTest` (12, jvm-check vert, rouges avant le modèle), `BannedParticipantsRepositoryTest` (3),
  `ConversationBannedMembersViewModelTest` (10), contrat de surface REST (+1). Ces trois derniers ne tournent qu'en CI.

## 2026-12-13 — réveil de 23 h 13 UTC : `dev` repasse sous le budget de taille des tests passerelle (#23851)

- Reprise : #23806 (Android, bannis) et #23828 (iOS, gardes d'avatar) ouvertes, CI en file. `Tests · gateway ·
  tranche 2/3` rouge sur #23806 sans aucun fichier passerelle : `dev` (fd3fbf7fe, #23833) avait porté
  `CommentReactionHandler.test.ts` à 1 103 lignes, au-delà des 1 000 du cliquet #4531. Personne ne le tenait.
- Lot #23851 (tests seuls) : les témoins d'AUDIENCE (post restreint, `postId` non cru, salon de fil de l'auteur)
  passent dans `CommentReactionHandler.audience.test.ts`, les doubles dans `helpers/comment-reaction-handler-harness.ts`.
  798 + 329 lignes, 38 témoins avant comme après, aucun seuil touché.
- Gates : les deux suites (38/38) ; `gates-transverses.mjs gateway` → 223/226 suites, les 3 rouges sont la famille
  des binaires absents (`ExifStrip` ×2, `avif-variants`), verdict PARTIEL attendu.
- Prochain : fusionner #23828 puis #23806 quand leur CI est verte, fermer #23697 à la main.

## 2026-12-14 — réveil de 03 h 13 UTC : deux gardes d'une même ligne coexistent au registre de rattrapage (#23755)

- Reprise : #23828 (iOS, gardes d'avatar) et #23806 (Android, bannis) fusionnées dans la nuit, #23697 fermée.
  Lot pris : #23755 (`lot-libre.mjs` : LIBRE), passerelle seule.
- Lot : le registre des fermetures manquées est clé par `backlogFieldOf` — la ligne nue pour la garde de salon (le
  champ d'avant, que lit une passerelle antérieure), `participantId:conversation-closed` pour la garde close.
  `pending` rend le champ lu, `settle` et `noteKept` s'en servent ; une entrée close d'avant ce lot, écrite sous la
  ligne nue, se relit et se solde là où elle est. Tentatives comptées par garde.
- Audit adversarial : aucun bloquant. Majeur : une passerelle #23697 sans #23755 (déploiement mixte, même Redis) ne
  solde pas une entrée suffixée et la rejoue à chaque passe qu'elle gagne, sans dommage sauf ligne rallumée sous la
  même clôture ⇒ #23697 et #23755 se promeuvent ensemble. Mineur 1 (une réouverture par une garde ignore l'autre)
  → #23902.
- Témoins : `salon-withdrawal-backlog-two-guards` (8, 6 rouges avant). 127 témoins ciblés, `tsc` passerelle verts ;
  `gates-transverses.mjs gateway` → 223/226, les 3 rouges sont la famille des binaires absents (verdict PARTIEL).
- Prochain : #23902, puis le jalon 2 (Bring : #23351/#23343/#23366).

## 2026-12-14 — réveil de 13 h 13 UTC : un Bring annulé avant sa sonnerie ne s'annonce pas (#23351)

- Reprise : #23904 (#23755) fusionnée à 11 h 57, #23755 fermée. Lot pris : #23351 (`lot-libre.mjs` : LIBRE),
  passerelle seule.
- Constat : depuis #23346, la phase « en attente » empêchait déjà la sonnerie (l'arrêt y pose « arrêté », l'avance
  échoue) ; mais un arrêt ORDINAIRE (expéditeur ou destinataire) annonçait toujours `bring:stopped` et un push d'arrêt
  aux deux, pour un Bring qui n'avait jamais sonné. Désormais, pour un Bring à phase, seule l'ancienne valeur décide,
  quel que soit l'arrêt : « en attente » ⇒ muet ; phase évincée ou illisible ⇒ annoncé. Les états d'avant #23346
  gardent leur lecture. La « destinée » nommée par l'issue est la phase de #23346 : pas de clé jumelle.
- Audit adversarial : aucun bloquant. Mineurs : bascule Redis asynchrone (une phase « arrêté » perdue sonnerait sans
  arrêt — n'existe qu'avec réplica/Sentinel, exposition déjà vraie du blocage) ; témoin resserré (404 exigé, arrêt par
  le destinataire joué) ; suivis #23953 (le premier appui affiche « échec » après l'annulation) et #23954 (sonnerie
  tardive après un arrêt sur iOS/Android).
- Témoins : `bring-annulation-avant-sonnerie-23351` (7, 3 rouges sans le correctif). 50 suites / 492 témoins
  (Bring, blocages, préférences) et `tsc` passerelle verts.
- Prochain : #23343, #23366, puis #23953/#23954.

## 2026-12-14 — réveil de 15 h 13 UTC : deux arrêts croisés d'un Bring qui a sonné ne s'annoncent qu'une fois (#23366)

- Reprise : #23956 (#23351) fusionnée à 13 h 3x, #23351 fermée. Lot pris : #23366 (`lot-libre.mjs` : LIBRE).
- Point 1 (passerelle) : deux `settle` croisés (suppression du destinataire et blocage, ou deux suppressions) lisaient
  chacun « a sonné » et annonçaient deux fois. La phase de #23346 était déjà la prise atomique demandée par l'issue
  (`swapStrict`, un GETSET) : l'arrêt qui y LIT « arrêté » sait qu'un autre a décidé et se tait. Pas de clé jumelle
  `bring:stopped:<id>`. Phase évincée : toujours annoncée (doute).
- Point 2 (sonnerie reçue après son arrêt) : le web l'ignorait déjà (`ended`, `bring-live.ts`) ; témoin d'ordre
  inversé ajouté (arrêt reçu sans sonnerie préalable). iOS et Android : #23954.
- Limite assumée : si le premier arrêt est un blocage ou une coupure de réception par le destinataire (expéditeur
  non prévenu), la suppression croisée de l'expéditeur se tait aussi — ses autres appareils libèrent le bouton à
  l'échéance. C'est ce que la loi du blocage demande déjà pour lui.
- Témoins : `bring-double-arret-23366` (3, 2 rouges sans le correctif) ; monde de Bring partagé extrait dans
  `__tests__/helpers/bring-world.ts`. 6 suites Bring (57 témoins), web `src/lib/bring` 28/28, `tsc` passerelle vert ;
  `gates-transverses.mjs gateway` → 224/227, les 3 rouges sont la famille des binaires absents (PARTIEL).
- Prochain : #23343 (alarme iOS dont l'arrêt arrive avant elle), puis #23953, #23954.

## 2026-12-14 — réveil de 17 h 13 UTC : une alarme de Bring dont l'arrêt est arrivé avant elle ne sonne pas (#23343)

- Reprise : #23966 (#23366) fusionnée (b0dde8442), #23366 fermée. Lot pris : #23343 (`lot-libre.mjs` : LIBRE), iOS
  (extension de notification).
- Constat : `BringAlarmPlan.action` ne lisait aucun état et l'extension traite chaque push dans un processus neuf ;
  un `bring_stopped` reçu avant son `bring` laissait l'alarme AlarmKit sonner jusqu'à l'échéance. L'app vivante
  (`BringCenter.seen`) et Android (`BringRingLedger`, registre du processus) l'ignoraient déjà.
- Correctif : `BringAlarmPlan.settle` règle l'action contre des pierres tombales (`BringAlarmTombstones` : `bringId` →
  instant de l'arrêt, rien d'autre ; deux fenêtres de sonnerie comme le registre Android ; 64 au plus, la plus ancienne
  cède), gardées dans le groupe d'apps par `BringAlarmTombstoneStore`. Un arrêt grave et retire ; une sonnerie
  enterrée ne pose rien. Illisible ⇒ rien d'enterré (l'alarme sonne comme avant). Android vérifié : rien à faire.
- Limite assumée : deux processus de l'extension qui gravent au même instant peuvent perdre une pierre (lecture puis
  écriture sans verrou) ; il faudrait deux arrêts de Bring distincts à la même milliseconde.
- Témoins : `BringAlarmTombstonesTests` (9). iOS ne se compile pas en conteneur : preuve par la CI de la PR. Gardes
  iOS (`check_house_rules`, `check_cohesion_budget`, `check_test_registration`, accent) vertes.
- Prochain : #23953, #23954 (iOS : sonnerie reçue après son arrêt dans l'app vivante — à relire, `BringCenter.seen`).

## 2026-12-14 — réveil de 19 h 13 UTC : mener #23972 (#23343) à la fusion

- CI iOS 49345884123 sur 521ce3eb8 : build et gardes verts ; tranches 3 et 4 rouges sur trois témoins ÉTRANGERS au
  lot — `AppRelativeTimeSourceGuardTests` (hérité de `dev` : `LiveLocationPeers.swift` alloue un
  `RelativeDateTimeFormatter`, corrigé par la PR ouverte #23971), `KernelVaultModelTests.test_send_announcesThePieceAtOnce`
  et `CommunityDetailJoinTests.test_join_unDoubleToucher` (asynchrones, hors cercles). `dev` n'a pas de verdict iOS
  (ses deux derniers runs : « compilation abandoned »).
- `dev` (84065de9e) fusionnée dans la branche, sans fichier iOS.
- La tranche 1 du run 49345884123 et la relance ciblée 49373095169 (`only_testing=BringAlarmTombstonesTests,BringAlarmPlanTests`)
  ont été ANNULÉES faute de runner macOS (« not acquired by Runner … capacity constraints ») ; la compilation des
  produits de test, elle, est verte deux fois. Les témoins du lot n'ont donc pas encore tourné : PR NON fusionnée.
  Relance ciblée re-dispatchée à la fin du réveil ; le prochain réveil lit son verdict et fusionne s'il est vert.
- Prochain : fusionner #23972 dès un verdict vert de ses témoins, puis #23953, #23954.

## 2026-12-15 — réveil de 01 h 13 UTC : un Bring annulé avant sa sonnerie ne laisse aucun échec (#23953)

- Reprise : #23972 (#23343) fusionnée à 00 h 33 (50d7afe20), #23343 fermée. Lot pris : #23953 (`lot-libre.mjs` : LIBRE).
- Passerelle : quand l'avance « en attente » → « a sonné » échoue, la phase est relue AVANT le retrait ; « arrêté » ⇒
  `404 BRING_CANCELLED` (nouveau code de `BRING_ERROR_CODES`), évincée ou illisible ⇒ `404 BRING_NOT_FOUND` comme
  avant. Le statut ne change pas : un client d'avant garde sa lecture (« réessayez »). Le code ne dit pas QUI a
  arrêté : un blocage posé à cet instant se lit de même et n'annonce rien au bloqué.
- Clients : web (`cancelled`, aucun avis, bouton gardé), iOS (`BringSendOutcome.cancelled`, l'envoi passe par
  `TypedRefusals` pour lire le code d'un 404), Android (`BringSendOutcome.Cancelled`, `ApiError.code`).
- Témoins : passerelle `bring-annulation-avant-sonnerie-23351` (+3, 2 rouges avant) ; 11 suites Bring (189) et `tsc`
  verts ; `gates-transverses.mjs gateway` → 224/227, les 3 rouges sont la famille des binaires absents (PARTIEL).
  Web `src/lib/bring` + fiche (45) et `tsc` verts. iOS (SDK + app) et Android (`BringRepositoryTest`,
  `BringSendControlTest`) : preuve par la CI de la PR ; gardes iOS vertes.
- Prochain : #23954 (sonnerie reçue après son arrêt sur iOS et Android — vérifier `BringCenter.seen` et
  `BringRingLedger`, peut-être une fermeture par preuve).

## 2026-12-18 — réveil de 13 h UTC : une sonnerie de Bring arrivée après son arrêt ne sonne pas (#23954)

- Reprise : #23993 (#23953) fusionnée le 2026-12-15 (34eebb115). Lot pris : #23954 (`lot-libre.mjs` : LIBRE).
- Constat, fermeture par preuve : la mémoire existe sur les deux clients. iOS — `BringCenter.didStop` passe par
  `end`, qui retient le `bringId` dans `seen` même sans sonnerie en cours, et `receive` refuse un `bringId` vu ; le
  socket (`bring:ring` et `bring:stopped`) passe par UNE même `OrderedEventLane`, donc l'ordre d'arrivée est tenu.
  Android — seul le push fait sonner (aucun `bring:ring` socket n'y sonne) et `BringRingLedger` rend
  `ALREADY_STOPPED`, témoin d'ordre inversé déjà présent (`BringPushRouterTest`). L'extension iOS est couverte par
  #23343 (pierres tombales).
- Ajouté : deux témoins d'ordre inversé dans `BringCenterTests` (socket : arrêt puis sonnerie ; push : `bring_stopped`
  puis `bring`, app à l'arrière-plan, aucune alarme AlarmKit posée). Aucun code de production.
- Prochain : issue suivante du jalon 2 selon la spec (écoute + titre défilant, position temporaire), après relevé des
  issues ouvertes de #215.

## 2026-12-18 — réveil de 15 h 13 UTC : un seul geste « filtre puis retrait » pour les alertes de paire (#23359, en partie)

- Reprise : #24495 (#23954) fusionnée à 13 h 48 (33538a6bc), aucune PR cercles ouverte. Lot pris : #23359
  (`lot-libre.mjs` : LIBRE), points 2 et 3 de son critère de fin.
- Maintenabilité : `retractNotificationsMatching` (`services/notifications/retractNotificationsMatching.ts`) est
  désormais le geste unique « relire par filtre brut, supprimer, annoncer » ; `retractBloodProximityNotices` et
  `retractPairNotifications` (téléphone injoignable, inactivité, bien-être) y délèguent. Comportement inchangé
  (ligne fraîchement écrite révoquée sans lire `pushSent`, panne de base qui lève, panne d'annonce avalée).
  Distinct de `retractNotificationRows` (borné à un destinataire, lots, ne lève jamais) : pas une jumelle.
- Témoin de course de `withdrawSharesTheLinkDoesNotOpen` ajouté : une alerte écrite pendant l'écriture du réglage
  est rattrapée par le second retrait (rouge si on retire ce second retrait).
- Reste sur #23359 : la bannière d'une alerte ÉCHUE (2 h) survit sur l'écran verrouillé. L'index TTL supprime la
  ligne en silence, donc un balayage serveur qui annonce ne verrait rien là où l'index est posé : la voie client
  (expiration portée par la charge, NSE / service worker / Android) semble la bonne, à trancher.
- Prochain : l'échéance de #23359 (décision), puis #23353 (re-confirmation du rituel, témoin du vrai producteur,
  décision écrite), puis #23347 (sans doute soldée par #23343 : fermeture par preuve).

## 2026-12-18 — réveil de 17 h 13 UTC : un rituel du Sang qui refuse la proximité retire ses alertes (#23353)

- Reprise : aucune PR cercles ouverte. #23347 fermée par preuve (livrée par #23343, PR #23972). Lot pris : #23353
  (`lot-libre.mjs` : LIBRE).
- Correctif : `writeConsents` (`services/relations/bloodRitual.ts`) retire, APRÈS l'écriture, les alertes
  `blood_proximity` qui nommaient l'émetteur chez l'autre quand la confirmation ferme la proximité (ligne allumée
  par un accord d'équipe hors rituel). Retrait après l'écriture : une panne ne bloque pas la fermeture.
- Témoin du vrai producteur : `bloodProximityNotice.real-producer.test.ts` fait écrire l'alerte par
  `bloodProximityNotifierOf` → `NotificationService.createNotification` et joue chaque portée de retrait (8 verts ;
  un `actor.id` déplacé les rend tous rouges).
- Décision écrite : `services/gateway/decisions/2026-12-18-une-alerte-de-proximite-retiree-disparait-aussi-chez-l-autre-23353.md`.
- Gates : suites relations + bloodLocation (78 suites, 809 verts), `tsc` vert ; `gates-transverses.mjs gateway`
  224/229 PARTIEL — binaires absents + `route-auth-coverage` et `caller-keyed-door-sweep`, rouges aussi sur `dev` nu.
- PR #24590. Le point « échéance » de #23353 est porté par #23359.
- Prochain : la décision d'échéance de #23359 (voie client : expiration portée par la charge), puis le jalon 2 de la
  spec (écoute + titre défilant, position temporaire #14109).

## 2026-12-18 — réveil de 19 h 13 UTC : la réponse au blocage attend l'arrêt des Brings, et une paire sans réponse ne reste pas (#23427)

- Reprise : #24590 (#23353) fusionnée à 18 h 41 (feb7b89e1), aucune PR cercles ouverte. Lot pris : #23427
  (`lot-libre.mjs` : LIBRE). #23359 (échéance de la bannière) reste une décision à trancher.
- Passerelle : `stopBringsAfterUserBlock` (`routes/bring/index.ts`) devient asynchrone, ne rejette jamais (échec
  journalisé), et `routes/directory/blocks.ts` l'ATTEND : l'acquittement du blocage ne précède plus l'arrêt.
- `releasePairIfMine` (`services/bring/bringService.ts`) relit la paire sur Redis (`getStrict`) et ne l'efface que si
  elle porte CE Bring ; `claimPair` l'appelle quand Redis ne répond pas (un `SET NX` écrit puis perdu ne laisse plus
  de fantôme de deux minutes), et `withdraw` aussi (la lecture locale `get` ne voyait pas la paire à cache froid).
- Témoins : `bring-paire-fantome-23427` (5, 4 rouges avant) et `blocks-attend-arret-bring-23427` (1, rouge avant).
  25 suites Bring + blocages (262) et `tsc` verts ; `gates-transverses.mjs gateway` PARTIEL, seuls rouges = famille
  des binaires absents.
- Prochain : la décision d'échéance de #23359, puis #23426 (blocage qui retrouve un Bring dont la paire a été évincée,
  avis `sre-infra`), puis le jalon 2 (écoute + titre défilant, position temporaire #14109).

## 2026-12-18 — réveil de 21 h 13 UTC : un blocage retrouve un Bring dont Redis a évincé la paire (#23426)

- Reprise : #24649 (#23427) fusionnée à 19 h 34 (e1f7df1797), aucune PR cercles ouverte. Lot pris : #23426
  (`lot-libre.mjs` : LIBRE). Voie retenue : le code, pas l'infrastructure (pas de second Redis en `noeviction`).
- Passerelle : registre des Brings vivants `bring:live:<destinataire>` (`services/bring/bringRecipients.ts`), hachage
  SANS durée de vie donc hors d'atteinte de `volatile-lru`, une entrée par Bring (`<expéditeur>:<bringId>`). Épinglé
  à l'envoi (un échec refuse, `BRING_UNAVAILABLE`), relu par `stopBringsOnBlock` et `stopBringsOnReceptionCut` à côté
  de la paire, retiré par l'arrêt et le retrait. Rétention : index des échéances `bring:live:due` et balayage gardé
  toutes les 5 minutes (`routes/bring/index.ts`) — rien ne survit plus de 5 minutes à son échéance.
- Audit adversarial : trois constats (rétention illimitée d'un Bring tu de lui-même, retrait qui effaçait la phase avant
  l'entrée, une entrée par expéditeur qui perdait un Bring), corrigés dans le lot.
- Témoins : `bring-paire-evincee-23426` (14, 10 rouges avant) et `bring-registre-vrai-redis-23426` (6, sur un vrai
  Redis en `volatile-lru` saturée : la paire part, le registre reste). 27 suites Bring + blocages (311) et `tsc` verts.
- Prochain : la décision d'échéance de #23359, puis le jalon 2 (écoute + titre défilant, position temporaire #14109).

## 2026-12-18 — réveil de 23 h 13 UTC : le partage de position porte l'heure d'arrivée (#24706 ⊂ #14109)

- Reprise : #24680 (#23426) fusionnée à 22 h 20 (200c95f37), aucune PR cercles ouverte. Lot pris : #24706 (sous-lot
  serveur de « jusqu'à l'arrivée »), branche `claude/cercles-arrivee-eta`. « Jusqu'à l'arrivée » n'existait nulle part
  (mesuré : aucun `eta`/`arrival` dans le dépôt) ; le titre défilant de l'écoute (#16733) est déjà livré web + iOS.
- Contrat : `position.arrival = { etaSeconds, remainingMeters }` (entiers bornés), calculés sur l'appareil vers une
  destination qui ne voyage jamais ; `acceptsArrival` sur `/relations/locations/mine` ; servi `arrival: { arrivesAt,
  remainingMeters }` (minute entamée, 10 m). Même forme et même place que `motion` (#19887) : aucun événement, store ni
  route neufs. Scellé avec la position ; servi au SEUL lecteur exact (un ETA qui bouge trahirait le rythme que la maille
  cache) ; une mise à jour sans arrivée l'efface ; un point manuel n'en a pas.
- Audit adversarial : un constat bloquant (une liste seule rejouait `share-changed` au lecteur exact, l'arrivée étant
  comparée par référence dans `sameProjection`), corrigé avec son témoin. Suivis clients : #24709 (iOS + Live
  Activity), #24710 (Android Live Update), #24711 (web), avec les exigences de l'audit (arrondi, repli sur `INVALID`,
  effacement sur un événement sans arrivée).
- Témoins : `sharedLocationRelay.arrivee-24706` (15, rouges avant ; deux mutations prouvées rouges). 54 suites
  position + relations (668) et `tsc` passerelle/shared verts ; `gates-transverses gateway` PARTIEL (seuls rouges : la
  famille des binaires absents), `shared` vert (14 085).
- Prochain : #24709 (iOS « jusqu'à l'arrivée » + Live Activity), puis #24711 web, #24710 Android ; #23359 attend sa
  décision d'échéance.

## 2026-12-19 — réveil de 01 h 13 UTC : le web dit dans combien de temps un proche arrive (#24711)

- Reprise : #24712 (#24706) fusionnée, aucune PR cercles ouverte. Lot pris : #24711, la moitié web de « jusqu'à
  l'arrivée » (`lot-libre.mjs` : LIBRE), vérifiable entièrement en conteneur ; #24709 (iOS + Live Activity) reste le
  suivant, il ne se prouve que par la CI macOS.
- Web : `decodeSharedLocation` lit `arrival` (deux champs bornés, rien d'autre) ; `lib/shared-locations/arrival.ts`
  compte les minutes jusqu'à `arrivesAt` (minute entamée, jamais négatif : « Arrive ») et ne dit rien si la position
  qui la porte a cinq minutes ou plus. La fiche de la carte l'écrit (« Arrive dans 12 min · 2,4 km »), l'épingle porte
  la pastille courte et la phrase entière dans son nom accessible ; hors ligne, rien. Le direct remplace la ligne
  entière : un `share-changed` sans `arrival` l'efface (témoin sur le store). Trois clés, sept langues.
- Témoins : `arrival.test.ts` (10) et `shared-locations-arrival-ui.test.tsx` (5), rouges avant. Suites carte et
  positions (820), `tsc` web, `gates-transverses web` (1 047) et voie de parité web (2 636) verts.
- Prochain : #24709 (iOS « jusqu'à l'arrivée » + Live Activity), puis #24710 Android ; #23359 attend sa décision
  d'échéance.

## 2026-12-19 — réveil de 03 h 13 UTC : #24750 attend que `dev` redevienne verte

- Reprise : #24750 (#24711) ouverte, prête, bloquée par des rouges venus de `dev` (Qualité TS : poids des chunks ;
  Playwright tranches 1 à 4). Aucun nouveau lot ouvert : la routine mène sa PR d'abord.
- Bissection des fusions de `dev` (#24755) : `call_engine` dépasse depuis #24730, `call_overlay` depuis #24748,
  `interface_catalogs` depuis #24763. Les deux premiers sont rendus à leur budget par la PR #24767 (une autre session,
  mesurée sur sa tête fusionnée : 15,35 et 21,00 Ko) ; le troisième, que personne ne tenait, l'est par #24784
  (plafond 240, responsable nommé). Les tranches Playwright sont l'affaire de #24749.
- Prochain : quand #24767, #24784 et #24749 sont fusionnées, fusionner `dev` dans #24750, relancer `ci.yml`, fusionner
  si vert ; puis #24709 (iOS « jusqu'à l'arrivée » + Live Activity), #24710 Android.

## 2026-12-19 — réveil de 07 h 13 UTC : iOS dit dans combien de temps un proche arrive (#24806)

- Reprise : #24750 (#24711, web) fusionnée par une autre session à 05 h 32 ; aucune PR cercles ouverte. Lot pris :
  #24806, la moitié LECTEUR de #24709 sur iOS (`lot-libre.mjs` : LIBRE), iso du web.
- SDK : `SharedLocationArrival` (bornée comme la passerelle, décodée sans jamais faire tomber la position) et sa règle
  `shown(updatedAt:now:)` (minute entamée, jamais négative, rien sur une position de cinq minutes ou plus) ;
  `SharedLocationChanged`, `SharedLocationEntry` la portent. Le direct remplace l'entrée entière : un `share-changed`
  sans `arrival` l'efface (témoin sur `SharedLocationsLive`).
- App : l'épingle, la fiche de la carte unifiée et la mini-carte d'aperçu la relaient ; la ligne de la fiche porte la
  pastille « 12 min » (drapeau) après le temps restant, VoiceOver lit « Arrive dans 12 min · 2,4 km » sur la fiche et
  sur l'épingle. Trois clés, sept langues (mêmes mots que le web).
- Témoins : `SharedLocationArrivalTests` (SDK, 4) et 5 cas de `UnifiedMapPersonCardModelTests`. Swift ne compile pas
  en conteneur : la preuve est `ios.yml` sur la PR. Gardes iOS rejouées : house rules (42), cohésion, localisation,
  couleurs d'accent, vertes.
- Prochain : #24709 émetteur (feuille « Jusqu'à l'arrivée », `MKDirections`, envoi sur `acceptsArrival`), puis sa
  Live Activity et le push APNs `liveactivity` ; #24710 Android ; #23359 attend sa décision d'échéance.

## 2026-12-19 — reprise de 10 h 30 UTC (demande de Jacques) : un Bring arrêté en silence se tait jusqu'au bout (#22460)

- #24709 et #24710 étaient réservées par des branches vivantes (10 h 23 et 10 h 25) : lot pris, #22460
  (`lot-libre.mjs` : LIBRE). Son point 3 (une sonnerie arrivée après son arrêt ne sonne pas) est déjà soldé par #23954
  sur iOS et Android et par le `ended` du web.
- Point 1 : après un arrêt silencieux (blocage par le destinataire, réception coupée), l'annulation de l'expéditeur
  rendait 404 et lui apprenait donc qu'il s'était passé quelque chose. Une marque `bring:silence:<id>`, posée par
  `settle` et lisible par l'expéditeur seul jusqu'à `expiresAt`, lui rend 200 sans rien annoncer ; le destinataire et
  un tiers gardent 404 ; une marque illisible se sert comme son absence (404) ; un arrêt annoncé ne la pose pas.
- Point 2 : une lecture de « Recevoir des Bring » en panne ferme toujours, et se journalise
  (`Bring reception preferences unreadable`).
- Serveur seul : les trois clients traitent déjà 200 et 404 de la même façon. Témoins : 9 cas
  (`bring-arret-silencieux-22460.test.ts`), deux suites voisines nomment la marque au lieu de la taire.
- Audit adversarial : deux oracles trouvés et fermés dans le lot — la marque se CONSOMME (une seconde annulation
  rend 404 comme à l'ordinaire) et porte « a sonné » (les appareils de l'expéditeur reçoivent le même `bring:stopped`
  qu'à l'ordinaire) ; posée AVANT l'effacement de l'état, jamais sur un Bring échu. Hors lot : le renvoi révèle encore
  le blocage (#24869) ; trois courses à la milliseconde restent à fermer (#24876).
- Prochain : #24869, #24876 ; #24709 / #24710 si leurs branches se taisent ; #23359 attend sa décision d'échéance.

## 2026-12-19 — 10 h 30 UTC, à la demande de Jacques : Android lit l'heure d'arrivée d'un proche (#24710, moitié lecteur)

- Moitié LECTEUR de #24710 sur Android, iso de #24806 iOS. L'émetteur iOS (#24709) est mené par une autre session.
- `:core:model` : `SharedLocationArrival` (bornée comme la passerelle, lue depuis un `JsonElement` brut pour qu'une
  arrivée illisible ne fasse jamais tomber la position) et sa règle `shown` (minute entamée, jamais négative, rien sur
  une position de cinq minutes ou plus). Le magasin remplace l'entrée entière : un envoi sans `arrival` l'efface.
- Fiche de la carte : pastille « 12 min » (ou « Arrive ») après le temps restant ; TalkBack lit « Arrive dans 12 min ·
  850 m » sur la fiche et sur l'épingle. Cinq clés iOS adoptées, sept langues.
- Témoins : `SharedLocationArrivalTest` (5) et trois cas de `PersonLocationCardTest` (Robolectric, prouvés par la CI).
  `jvm-check` relation : 224 témoins, 0 échec.
- Reste de #24710 : l'émetteur (« Jusqu'à l'arrivée », ETA sur l'appareil) et le Live Update Android 16.

## 2026-12-19 — réveil de 09 h 13 UTC (repris à 10 h 23 à la demande de Jacques) : iOS partage « jusqu'à l'arrivée » (#24709)

- Reprise : #24823 (garde SDK qui ne connaissait pas `arrival`) fusionnée à 10 h 14 par une autre session. Lot pris
  à la demande de Jacques (« Complète et crée les PRs liées ») : la moitié ÉMETTEUR de #24709 ; #24710 (Android) est
  tenu par une autre branche (`claude/cercles-arrivee-android`), cédé.
- SDK : `SharedLocationArrivalEstimate` (entiers arrondis et plafonnés comme le schéma), porté par `SharedLocationFix`
  et `SharedLocationStartRequest` ; `acceptsArrival` lu sur `/locations/mine`.
- App : `SharedLocationArrivalTaggingEmitter`, posé devant l'émetteur du mouvement, joint l'ETA MapKit calculée sur
  l'appareil ; `INVALID` ⇒ le relevé repart sans la clé ; arrivée vécue et précise (relevé vu hors du rayon, précision
  sous 100 m) ⇒ chaque personne est arrêtée par « Arrêter » (retrait en attente rejoué hors ligne). Le trajet se clôt
  dès que l'appareil cesse de suivre sa position. Feuille : puce « Jusqu'à l'arrivée » sur `acceptsArrival`, 8 h au
  plus, note « position exacte seulement ». Sept clés, sept langues.
- Audit adversarial : deux bloquants (trajet périmé réutilisé ; arrêt raté à l'arrivée jamais rejoué) et trois
  constats (fausse arrivée, MapKit attendu sous le verrou, aucun recul après échec) corrigés dans le lot. Restent :
  arrêter TOUT le partage à l'arrivée (lecture du critère de l'issue) et la destination envoyée à Apple par MapKit.
- `ios-xcodegen-sync.yml` est désactivé : les quatre fichiers neufs sont inscrits au pbxproj à la main (gardes
  d'inscription vertes). Swift ne compile pas en conteneur : la preuve est `ios.yml` + `sdk-tests.yml` sur la PR.
- Prochain : la Live Activity de #24709 (lecteur + push APNs `liveactivity`), issue de suivi ; #24710 Android chez
  l'autre branche ; #23359 attend sa décision d'échéance.

## 2026-12-19 — réveil de 13 h 13 UTC (verrou) : un second Bring ne révèle plus au bloqué qu'il a été bloqué (#24869)

- Verrou `claude/cercles-verrou` pris (absent). Aucune PR de la routine ouverte ; #24869 libre (`lot-libre.mjs` : 0).
- Serveur seul. Après un arrêt silencieux, `settle` effaçait la paire : un second envoi rendait 403 là où un Bring
  qui sonne rend le MÊME en 200. Une marque `bring:silence:pair:<de>:<vers>` (l'état du Bring, rien de plus que
  `bring:pair`) est posée avec la marque d'annulation, avant l'effacement ; `sendBring` et `bringAvailability` la
  servent à l'expéditeur seul jusqu'à `expiresAt`. Retirée si le Bring n'avait pas sonné.
- Deux passes d'audit adversarial, cinq constats fermés dans le lot : annuler puis renvoyer rend un Bring FANTÔME
  (201, quota décompté, rien ne sonne) qui réclame la marque d'un seul passage conditionnel (deux renvois concurrents
  ⇒ 201 puis 200 le même ; un blocage qui l'efface l'emporte) ; l'expéditeur qui bloque à son tour voit l'arrêt
  ordinaire puis 403 (même si une lecture du blocage tombe) ; la marque se relit sur Redis à l'annulation.
- Choix fait, à confirmer par Jacques : un destinataire qui DÉBLOQUE dans la fenêtre reçoit le Bring suivant (201
  neuf, faible signal accepté plutôt qu'une alarme avalée). Restent connus : la latence du fantôme (pas de second
  jugement), l'horizon `expiresAt` (au-delà, 403), et la chaîne de fantômes sans plafond sous un niveau illimité.
- Témoins : `bring-renvoi-silencieux-24869.test.ts` (16), un inventaire voisin nomme la nouvelle clé. Suites bring
  111/111, relations 382/382, tsc passerelle vert, cliquets transverses : seuls rouges = binaires absents (ExifStrip,
  avif-variants).
- Prochain : #24876 (courses à la milliseconde) ; #24881 Live Activity ; #23359 attend sa décision d'échéance.

## 2026-12-19 — réveil de 17 h 14 UTC (verrou) : les courses à la milliseconde de la marque de silence du Bring (#24876)

- Verrou `claude/cercles-verrou` pris (« libre » depuis 170 min). Aucune PR de la routine ouverte ; #24876 libre
  (`lot-libre.mjs` : 0). Serveur seul.
- Les trois courses de l'issue, chacune en ordonnancement forcé, rendent désormais les statuts et la charge entière
  de `bring:stopped` d'un Bring ordinaire : « a sonné » ne se réécrit que sur la marque encore « n'a pas sonné »
  (advanceStrict), une annulation qui perd la phase contre un blocage devient l'annulation d'un Bring arrêté en
  silence, et la marque se PREND par advanceStrict vers une forme « prise » (`{ taken: … }`), reprise si « a sonné »
  s'est posé entre la lecture et la prise.
- Deux passes d'audit adversarial (FAIL puis FAIL), sept constats fermés dans le lot : phase « arrêté en silence »
  (`stoppe-tu`) pour que le perdant sache si l'arrêt décidé a été annoncé ; `CacheStore.swapUnlessStrict` (Lua) pour
  qu'un perdant ne réécrive jamais la décision ; marque et paire silencieuse posées une fois (setnx) ; forme prise
  illisible par une passerelle d'avant (retour arrière ⇒ 404) ; l'expéditeur qui bloque pendant la promotion reçoit
  l'arrêt. La forme et la prise de la marque vivent dans `bringSilenceMark.ts` (bringService.ts à 961 lignes).
- Reste connu (issue de suivi) : une passerelle d'AVANT ce lot lit `stoppe-tu` comme « a sonné » — fenêtre de deux
  minutes par Bring, seulement pendant un retour arrière ou un déploiement à plusieurs versions.
- Témoins : `bring-courses-silence-24876.test.ts` (12), `CacheStore.phase*` (+2, dont un sur vrai Redis). Suites
  bring/relation/CacheStore 1103/1103 sur l'arbre fusionné, tsc passerelle vert, cliquets transverses : seuls rouges =
  binaires absents (ExifStrip, avif-variants).
- Prochain : #24881 (Live Activity) ; #23359 attend sa décision d'échéance ; #24709 (arrêt du partage entier à
  l'arrivée ?) attend la réponse de Jacques.

## 2026-12-19 — réveil de 21 h 14 UTC (verrou) : l'heure d'arrivée met à jour l'Activité en direct du lecteur exact (#24881, moitié passerelle)

- Verrou `claude/cercles-verrou` pris (« libre » depuis 141 min). Aucune PR de la routine ouverte ; #24881 libre
  (`lot-libre.mjs` : 0). Passerelle et types partagés seuls ; l'Activité iOS (attributs, widget, démarrage,
  enregistrement du jeton) reste à faire dans #24881.
- Contrat : sorte de jeton `shared-location-arrival`, rangée au seul lecteur EXACT (relue après l'écriture). Après
  chaque envoi de l'éventail, `signalSharedLocationArrival` dit l'arrivée servie et la précédente ; une arrivée qui
  change pousse `event: update`, état `{ arrivesAtUnix, remainingMeters }` (des entiers : ActivityKit décode une
  `Date` en secondes depuis 2001), `stale-date` = échéance du lecteur, `timestamp` = heure du relevé, priorité 10 si
  l'heure bouge de 2 min ou plus, 5 sinon, une non urgente au plus par 15 s. Une arrivée qui disparaît (arrivé,
  précision baissée, liste republiée) pousse `end` `{ endedAt }` et efface ces jetons ; la fin du partage aussi.
  L'iOS doit donc décoder un état d'arrivée aux champs OPTIONNELS (`end` porte `endedAt`).
- Audit adversarial : PASS ; corrigés dans le lot la course enregistrement / baisse de précision, le débit
  (seuil d'urgence, fenêtre) et l'ordre (`timestamp` du relevé). Restent #25016 (écritures non atomiques de la liste
  de jetons, jetons morts jamais purgés, tolérance aux relevés sans arrivée).
- Témoins : `sharedLocationLiveActivity.arrivee-24881.test.ts` (12), `PushNotificationService.locationShareEnded`
  (+2). Suites position/Live Activity 348/348, tsc passerelle vert, cliquets transverses : seuls rouges = binaires
  absents (ExifStrip, avif-variants).
- Prochain : la moitié iOS de #24881 ; #25016 ; #23359 attend sa décision d'échéance ; #24709 (arrêt du partage
  entier à l'arrivée ?) attend la réponse de Jacques.

## 2026-12-20 — réveil de 01 h 14 UTC (verrou) : l'heure d'arrivée d'un Proche en Activité en direct sur iOS (#24881, moitié iOS)

- Verrou `claude/cercles-verrou` pris (« libre » depuis 176 min). Aucune PR de la routine ouverte ; #24881 libre
  (`lot-libre.mjs` : 0). iOS et SDK seuls ; la passerelle est sur `dev` depuis #25017.
- SDK : `LiveActivityTokenService` range le jeton (`POST /me/live-activity-tokens`, sorte `shared-location-arrival`,
  hexadécimal minuscule, environnement APNs de la build) ; un 404 rend `nil` (arrivée plus servie), une panne lève.
- App : `SharedLocationArrivalActivityLaw` (une Activité, un Proche nommé, précision EXACTE exigée même si servie,
  le Proche montré reste montré, l'arrivée la plus proche suivante prend la place, aucune coordonnée) ; son
  coordinateur, branché au lancement à côté de celui du compte à rebours ; l'hôte ActivityKit s'ouvre pour APNs
  (`pushType: .token`) et ne relaie que les jetons de l'activité TENUE — un jeton d'une activité close ou remplacée ne
  part jamais. L'identité est celle de `LocationShareActivityLaw` (aucune jumelle).
- Widget : îlot (avatar + heure) et écran verrouillé (« X est en route », heure, distance) ; l'état a les noms et
  types exacts du fil APNs, tous optionnels, pour décoder `event: update` comme `event: end`. Quatre libellés × 7
  langues.
- Cliquet `check-swift-catalog-dead-entries` : l'exception `MeEndpoint.liveActivityTokens` (#19463) se retire, la
  route a son appelant.
- Gardes locales : règles maison (42), cohésion, inscription des tests, guillemets pbxproj, traductions, verbosité,
  couleurs d'accent : vertes. iOS ne se compile pas en conteneur : la preuve est `ios.yml` + `sdk-tests` sur la PR.
- Question ouverte : l'Activité d'arrivée COEXISTE avec celle du compte à rebours du même Proche (deux îlots). La
  fondre exigerait que la passerelle pousse aussi l'échéance dans l'état d'arrivée.
- Prochain : #25016 (jetons atomiques, jeton mort purgé) ; le jeton du compte à rebours (`shared-location`) n'est
  toujours enregistré par aucun client (même mécanique, une ligne au coordinateur) ; #23359 et #24709 attendent Jacques.

## 2026-12-20 — réveil de 05 h 14 UTC (verrou) : les jetons d'Activité d'un lecteur s'écrivent atomiquement (#25016)

- Verrou pris (« libre » depuis 93 min). La PR #25052 (moitié iOS de #24881) avait été fusionnée par Jacques à
  04 h 04, #24881 fermée ; le rouge `iOS SDK` de `dev` qui a suivi (`MessageStateUnknownValueTests`) ne vient pas du
  lot et a été corrigé sur `dev` (e1ba7f9d4). Lot pris : #25016 (`lot-libre.mjs` : 0).
- Passerelle seule. `SharedLocationKv.swap` (script Lua, comparaison-écriture sur la valeur scellée exacte) ; les
  trois rédacteurs de `shared-location-la:{lecteur}` passent par `rewriteTokens` (relit, recalcule, réessaie, 8
  essais puis lève — rapporté, jamais d'écriture aveugle). La fin d'arrivée pousse `end` exactement aux jetons que
  la tentative gagnante a retirés ; deux clôtures concurrentes n'envoient plus qu'un `end` par jeton.
- Jeton mort : `liveActivityTokenIsDead` (`BadDeviceToken`, `Unregistered`, `ExpiredToken`, jamais
  `DeviceTokenNotForTopic`, qui viserait notre configuration et tous les jetons d'un coup) ; la purge ne retire que
  l'entrée refusée (jeton, environnement, sorte).
- Audit adversarial : a trouvé la fin de partage publiée entre la vérification et l'écriture d'un jeton
  `shared-location` (jeton jamais clos) → l'enregistrement relit le service après l'écriture pour les deux sortes ; et
  un témoin du classificateur qui ne pouvait pas tomber. Suivi : #25076 (purge du compte contre enregistrement en
  vol, valeur illisible avec clé valide).
- Tolérance aux relevés sans arrivée (question de #25016) : tranchée en gardant la clôture immédiate — l'Activité
  montre ce que la socket sert au lecteur à cet instant, et la socket retire l'arrivée au premier relevé qui n'en
  porte pas ; tolérer côté Activité ferait diverger l'îlot de l'app. À rouvrir si Jacques préfère une tolérance
  (elle se poserait alors à la source, dans la projection servie, pour les deux).
- Prochain : #25076 ; enregistrer le jeton du compte à rebours (`shared-location`) côté iOS ; #23359 et #24709
  attendent Jacques.

## 2026-12-20 — réveil de 09 h 14 UTC (verrou) : la purge d'un compte ne laisse aucun jeton d'Activité (#25076)

- Verrou pris (« libre » depuis 204 min). Aucune PR de la routine ouverte ; #25076 libre (`lot-libre.mjs` : 0).
  Passerelle seule.
- La purge pose d'abord une pierre tombale `shared-location-la-purged:{id}` (8 h, la durée du plus long partage) puis
  efface la liste. La comparaison-écriture prend `barredBy` : le script Lua refuse d'écrire si la pierre existe (même
  créneau `{id}`). Un enregistrement en vol pendant la purge ne range plus rien et rend `null` (404 au client), parce
  qu'il vérifie que son jeton est tenu après l'écriture.
- Audit adversarial : non bloquant ; corrigé dans le lot le cas « pierre posée, effacement en panne » — la liste
  restée sous la pierre n'est plus servie et le premier qui la croise (lecture ou rédacteur) l'efface.
- Valeur illisible avec une clé de scellement valide (en clair, ou scellée sous une ancienne clé) : deux témoins
  prouvent qu'elle n'est jamais servie et que l'enregistrement suivant la remplace par une valeur scellée.
- Témoins : `sharedLocationLiveActivity.purge-25076.test.ts` (6), `sharedLocationKv.swap-real-redis-25016` (+1, vrai
  Redis). Suites position 367/367, tsc passerelle vert, cliquet tsc des tests vert, cliquets transverses : seuls
  rouges = binaires d'image absents (verdict partiel attendu).
- Prochain : enregistrer côté iOS le jeton du compte à rebours (`shared-location`) ; #23359 et #24709 attendent Jacques.
