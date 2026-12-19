# Cycle 259 — une réauthentification pendant l'accusé d'une jointure laissait l'appel en `connecting` pour toujours (#23535)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-1y5xnj` ·
**`dev` contenue** : `0bbc449b` · **Issue** : #23535 ·
**Milestone** : #198 « Un appel vidéo tient en qualité et en énergie, passe derrière tout
pare-feu, et dit sa qualité » ·
**Instruit par** : le cycle 258 (#23458, #23460) et l'audit adversarial qui a ouvert cette
issue, #22196, #22437, #23459

## Comment ce cycle a choisi son lot

Le cycle 258 a fermé ses deux issues et en a ouvert trois, toutes relevées par son audit
adversarial. **#23535 est la plus sévère des trois**, et pour une raison qui n'est pas
dans son titre : elle ne dégrade pas un écran, elle **tient une session d'appel ouverte
côté serveur**. `lot-libre.mjs` la rend LIBRE, par issue et par chemins.

## Le défaut

Le rappel de `listenCallEvents` part à CHAQUE `SERVER_EVENTS.AUTHENTICATED` — une socket
qui se réauthentifie SUR PLACE (rafraîchissement de jeton) autant qu'une socket NEUVE
après une coupure — et sa garde (`isCallLive`, donc `phase !== 'ended'`) **passe en phase
`connecting`**. Il s'exécute donc pendant que `joinExisting`, `joinLive` ou `accept`
attendent leur accusé, et son vol SUPPLANTE le leur.

Or son code est écrit pour un appel DÉJÀ établi : sur un accusé positif il ne
rafraîchissait que les serveurs ICE. Et `requestJoin` rend `null` pour un vol supplanté,
donc l'appelant d'origine sortait sans `afterJoinAck`.

**Résultat, mesuré : ni session adoptée, ni membres décodés, ni battement démarré** — alors
que les DEUX jointures ont réussi côté serveur. L'appel restait en `connecting` pour
toujours, sans trombinoscope, et la seule sortie était un raccroché de l'utilisateur.

## Pourquoi ce n'est pas qu'un écran bloqué

Une ligne `CallParticipant` qui ne BAT jamais **sort du relevé de `getStaleHeartbeats`**,
qui n'itère que les participants ayant une entrée de battement. Le niveau 4 de
`CallCleanupService` exige `staleParticipants.length >= call.participants.length` :
comparaison **toujours fausse** dès qu'un participant est hors du relevé. La session
survit alors jusqu'au plafond horaire du niveau 2.

> **Un participant qui ne bat pas n'est pas « un participant en retard » : il est hors du
> domaine de la garde qui juge le retard.** Une garde qui compte les périmés parmi ceux
> qui ont une mesure ne peut rien dire de celui qui n'en a aucune — et c'est le silence,
> pas le retard, qui tient la session.

## Le correctif, et l'alternative écartée

L'issue nommait deux directions. **Ne pas ouvrir de vol** quand une jointure du même appel
est déjà en vol aurait suffi au cas de la socket INTACTE (l'accusé d'origine arrive, la
jointure aboutit) et aurait laissé le cas de la socket NEUVE finir en échec `NO_ACK`,
l'accusé d'origine étant perdu avec sa connexion.

**La rejointe ADOPTE donc, au lieu de ne rafraîchir que l'ICE** — `afterJoinAck(ack)` puis
`startHeartbeat(callId)` sur un accusé positif. C'est juste dans les DEUX cas : la socket
intacte, dont les deux accusés arrivent, et la socket neuve, où la rejointe est **la
SEULE jointure qui aboutit**.

Et l'adoption est sans effet de bord sur un appel déjà établi, ce qui a été vérifié avant
de l'écrire : `startHeartbeat` sort tôt si le battement tourne déjà, `adoptJoinedSession`
ne touche pas la phase (elle pose l'initiateur et, le cas échéant, rebranche la
conversation servie), et `remember` **FUSIONNE** — un membre connu garde son `link`.
Relire le trombinoscope à la reconnexion est d'ailleurs ce qu'on veut : il a pu changer
pendant la coupure.

## Preuve

| gate | résultat |
|---|---|
| les deux témoins de #23535 AVANT le correctif | **ROUGES** — `heartbeats()` rend 0 là où 1 est attendu, dans les deux entrelacements |
| le témoin de non-régression (appel déjà établi) AVANT le correctif | **VERT** — il garde ce que le correctif ne doit pas changer, et il le gardait déjà |
| `bun test src/lib/calls/` | **2 745 pass, 0 fail** (179 fichiers) |
| `tsc --noEmit -p apps/web` | aucune erreur |

## Ce que ce lot ne ferme pas

- **#23536** — un départ dû perdu par la socket l'est pour toujours. Ce lot ne le touche
  pas, et il en réduit la fréquence sans le corriger : une rejointe qui aboutit rend
  `rejoined` vrai, donc le départ du vol supplanté n'est plus dû.
- **#23537** — la limite inter-procédurale du cliquet des refus.
- **Les miroirs** : iOS et Android n'ont pas ce chemin de rejointe sous cette forme ; la
  parité du mécanisme de vols reste #23461. **Ce que les miroirs n'ont pas reçu : tout.**
