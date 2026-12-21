## 2026-12-12 : la parité socket des écrivains terminaux NON-SOCKET a un site unique

**Issue** : #23568 · **Relevé par** : la QA du cycle 126 de la routine appels (#23556) ·
**Milestone** : « Un appel vidéo tient en qualité et en énergie, passe derrière tout
pare-feu, et dit sa qualité »

### Contexte

`handleMissedCall` — la notification « appel manqué » — n'était atteignable que depuis
les gestionnaires Socket.IO. Mesuré :
`grep -rln handleMissedCall services/gateway/src/routes` ne rendait **rien**. Une fin
d'appel par REST qui écrit `missed` ne prévenait donc **personne**.

L'asymétrie était pire que l'absence : la poussée d'annulation, elle, passait déjà par
`broadcastCallEndedForTerminatedCall`. **Le téléphone de l'appelé cessait de sonner sans
qu'il apprenne jamais qu'on l'avait appelé** — l'image miroir du défaut de #23570, où la
notification partait et la sonnerie continuait.

### Le défaut venait d'une ÉNUMÉRATION, et elle se lit dans le code

La route REST de fin d'appel mirroite **quatre** comportements du gestionnaire socket,
chacun sous un commentaire « Parité socket call:end » — `invalidateSignalCache`,
`finalizeCallSummary`, `broadcastCallEndedIfTerminal`, `broadcastParticipantLeft` — et
manquait le **cinquième**. La liste avait été bâtie en énumérant ce que fait le handler,
et un élément a échappé à l'énumération.

> **Une règle qu'il faut retaper à chaque site est une règle qu'un site finira par ne pas
> avoir.** Le remède n'est pas de compléter la liste d'une route : c'est de retirer à la
> route le soin de la tenir.

### La décision

**`broadcastCallEndedIfTerminal` est le point de parité du transport non-socket**, et
porte donc aussi la notification. Le choix du site est mesuré : cette fonction a
**exactement quatre appelants, tous non-socket** — les deux routes REST (`DELETE /calls/:id`
et `.../participants/:pid`) et les deux chemins de grâce du dernier survivant. Ce n'est
pas « la fonction de diffusion où l'on ajoute une notification » : c'est l'endroit où ce
transport doit au pair ce que le socket lui doit. Toute parité ajoutée plus tard s'y pose.

Le pont suit **exactement** le patron existant de `CallCleanupService` : un rappel
injecté au démarrage (`setMissedCallNotifier`, câblé dans `server.ts` à
`CallEventsHandler.createMissedCallNotifications`), et l'on appelle
`createMissedCallNotifications` et **non** `handleMissedCall`, pour la raison que la
ligne jumelle écrit déjà : l'écriture terminale `missed` a eu lieu, rejouer
`markCallAsMissed` serait redondant.

### Deux points de correction qui ne se voient pas

- **Les deux canaux sont INDÉPENDANTS.** La fonction retournait tôt quand aucun diffuseur
  n'était câblé ; poser la notification après ce retour l'aurait rendue tributaire d'un
  canal qui n'a rien à voir avec elle — **la forme même du défaut qu'on corrige**, une
  parité qui manque parce qu'elle vit derrière la garde d'une autre. Un témoin le gèle.
- **Pas de double notification, et c'est tenu par construction.** `missedCallNotifiedAt`
  (`CallEventsHandler`, TTL 10 min) dédoublonne par `callId`, parce que
  `handleMissedCall` est atteignable depuis sept chemins terminaux. Le troisième critère
  de l'issue était donc déjà satisfait ; un témoin le GÈLE plutôt que de le supposer.

### Le cliquet

**Un pont non câblé est un no-op SILENCIEUX** : le setter existe, le service l'appelle, le
champ reste `null`, et la garde `if (!notifier) return` avale le tout.
`call-service-bridges-wired-guard.test.ts` relève les setters de rappel de `CallService`
et exige que `server.ts` les câble tous. **Inventaire mesuré complet — 6 sur 6 — et sans
exemption** : il n'existe pas de pont légitimement non câblé. Quand il tombe, la
réparation est la ligne de câblage, jamais une entrée d'inventaire.

### Rétrocompatibilité

Aucune charge nouvelle, aucun événement, aucun champ. La notification produite est celle
que les sept chemins socket produisent déjà, par le même site.
