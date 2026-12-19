## Une exonération est l'affirmation que personne ne revérifie — elle dispense justement de regarder (2026-11-29, #21006)

**2026-11-29 · #21006 · `services/gateway/src/socketio/handlers/MessageHandler.ts`**

### La leçon

Le dépôt sait déjà qu'une ÉNUMÉRATION se vérifie (leçon 261), qu'un COMPTE se
compte, qu'un TRI s'ouvre site par site. Il manquait la forme la plus efficace de
toutes : **l'exonération.**

#20978 avait écrit, d'un émetteur qu'il laissait derrière lui :

> son agrégat EST le message qui vient d'arriver, donc il décrit exactement ce
> que son écriture a figé. Rien ne presse, et un lot qui le « corrigerait » sur
> la foi de la ressemblance se tromperait.

La phrase est prudente, motivée, et elle **avertit même contre la correction
hâtive** — ce qui la rend plus solide qu'une simple affirmation. Elle était
fausse : le producteur du résumé ne reçoit pas l'id du message, il lit le dernier
du fil. Deux messages dans la même fenêtre, et l'accusé du premier nommait le
second ; la coche du message livré n'avançait jamais.

> **Une énumération invite à compter ; une exonération invite à passer.** C'est
> sa fonction : elle existe pour retirer un site de la liste des choses à
> regarder. Elle est donc l'affirmation la moins relue du dépôt, et celle qui
> survit le plus longtemps — ici trois doc-comments successifs l'ont recopiée.

La vérification tenait en une ouverture : **le producteur du résumé ne reçoit pas
l'id du message.** Pas une analyse, pas une mesure — une signature.

### La forme de la question

Devant toute phrase qui dit *« celui-là n'a pas le défaut »*, demander :

1. **sur quelle lecture repose l'exonération ?** (ici : « son agrégat EST le
   message qui vient d'arriver » — une affirmation sur un producteur) ;
2. **cette lecture a-t-elle été faite, ou déduite du nom ?** (`getLatestMessageSummary`
   ne reçoit que `conversationId` : la signature suffisait) ;
3. **est-elle vraie du cas NOMINAL seulement ?** C'est le piège de celle-ci — un
   seul message en vol, et elle dit vrai. Une exonération vraie du cas nominal
   est indistinguable d'une exonération vraie.

### Le corollaire : « moins » et « autre chose » ne s'arbitrent pas pareil

La décision écrite qui autorisait l'agrégat disait : « servir les seuls ids
rapportés décrirait MOINS que ce que l'appel a figé ». Juste — et elle **suppose
que l'agrégat décrit au moins ce que l'appel a figé.**

> Quand l'agrégat nomme un message que l'appel n'a pas livré, il ne décrit pas
> *moins* : il décrit **autre chose**. Le choix n'est plus entre deux degrés de
> précision mais entre deux SUJETS, et aucune règle écrite sur la précision ne le
> tranche. **Avant d'appliquer une règle de DEGRÉ, vérifier que les deux termes
> parlent du même objet.**

### Et deux corollaires d'outillage, payés dans le même lot

- **Un balayage textuel ne distingue pas un appel de sa NÉCROLOGIE.** Le témoin
  qui interdit le retour de l'ancien appel rougissait sur le commentaire
  expliquant pourquoi l'appel est parti. Le remède est de resserrer sur l'APPEL,
  jamais de relâcher : un témoin relâché aurait laissé le retour passer avec le
  commentaire.
- **Un double partiel ne cache pas seulement un bug : il peut DÉSACTIVER un
  correctif.** Le harnais doublait `readStatusService` sans
  `getConversationReadStatuses`, donc l'unité partagée retombait sur l'agrégat
  qu'on venait de retirer — et les témoins restaient verts en attestant la forme
  disparue. Deux d'entre eux étaient devenus VACUEUX : ils niaient l'appel d'une
  méthode que plus rien n'appelle.
