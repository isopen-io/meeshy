## Un rouge de CI « irreproductible » se reproduit en rejouant la FENÊTRE dans l'ORDRE DU RUN (2026-12-05, #21658, #21472)

La suite web rendait **200 rouges en CI** et **0 en local**, sur le même arbre,
avec la même version de bun et la même commande (`bun test --coverage
--coverage-reporter=lcov`, bun 1.3.14). Mesuré trois fois. Le dossier était
classé « différence d'HÔTE », c'est-à-dire indécidable.

Ce qui l'a ouvert n'est pas une mesure de plus : c'est de rejouer **les fichiers
du run, dans son ordre, par fenêtre**.

```bash
# le journal de CI numérote ses fichiers : on en extrait une tranche
awk '… /^##\[group\]src\/.*\.test\.(ts|tsx):$/ { n++; if (n>=640 && n<=840) print "./"f }' job.log > fenetre.txt
bun test $(tr '\n' ' ' < fenetre.txt)
```

**201 fichiers, et le rouge est là.** Deux, même : le témoin visé, et un jumeau
qu'on ne cherchait pas.

### Pourquoi la fenêtre marche là où la suite entière échoue

Parce que ce ne sont pas les mêmes expériences. La suite ENTIÈRE est trop
sensible : elle contient aussi les fichiers qui, par chance, remettent l'état
qu'un autre a cassé. Un fichier isolé, lui, est trop peu sensible : il part d'un
processus propre, donc toutes ses préconditions sont vraies.

> **Entre « un fichier » et « toute la suite », il y a la FENÊTRE — et c'est la
> seule des trois qui reproduit une contamination.** Elle garde l'ordre (donc la
> cause) et retire le bruit (donc les réparations fortuites).

Et elle coûte **140 secondes** au lieu de 1 000.

### Ce que la fenêtre a trouvé, et qui n'était pas ce qu'on cherchait

`top-band-hold.test.tsx` lisait un `[data-player-banner]` NUL en CI. #21472
l'avait attribué à un budget d'horloge expiré, parce que le témoin sondait
500 × 20 ms et que l'échec arrivait à 11 s. **Faux** : le budget ne faisait que
donner sa FORME au symptôme. Son `beforeAll` posait les préconditions de la
bannière **une fois, avant quatre `await`**, et le composant en exige **six**,
toutes dans des magasins de PROCESSUS que la suite partage :

| précondition | où elle vivait | ce qui la cassait |
|---|---|---|
| `gamePrefs.hidden === false` | remis dans `afterEach` SEULEMENT | huit fichiers au moins y posent `hidden: true` ; `afterEach` ne tourne jamais avant l'unique témoin du fichier |
| progression dans `appQueryClient` | `beforeAll`, avant les `await` | un `afterAll` voisin la retire |
| `playerBannerVisitStore.phase !== 'gone'` | `beforeAll`, avant les `await` | une horloge de 30 s armée par un autre fichier |
| `IS_REACT_ACT_ENVIRONMENT` | `beforeAll` | chaque fichier le RETIRE dans son `afterAll` |
| `callStore` vide | nulle part | l'appel PRIME sur le joueur dans `topBandSlots` |
| `miniPlayerReadyStore.ready === false` | nulle part | **aucun fichier du dépôt ne le remet** |

> **Un état de PROCESSUS remis dans `afterEach` n'est pas remis pour le PREMIER
> témoin**, et un état posé avant un `await` peut être défait pendant. Les deux
> se réparent au même endroit : un `beforeEach`, juste avant le montage.

### Et le correctif qui précharge peut détruire la PRÉMISSE du témoin

Le premier jet importait `mini-audio-player` dans `beforeAll` pour que `lazy()`
le trouve résolu — exactement le remède appliqué à la bannière. Mesuré : la
pastille passait de `shown` à `leaving` au moment même où le témoin l'affirme.
**La lenteur du mini-lecteur n'était pas un obstacle à contourner : c'était le
SUJET** — « la bannière reste dans la pile TANT QUE le mini-lecteur n'est pas
prêt ».

> Avant de préchauffer ce qu'un témoin attend, demander lequel de ses attentes
> est une PRÉCONDITION et lequel est l'OBJET de la mesure. Le même geste répare
> l'un et détruit l'autre.

La bascule elle-même ne pouvait plus se produire : `reportMiniPlayerReady` n'est
appelé que par l'usine de `lazy()`, **qui ne tourne qu'une fois par processus**.
Le témoin attendait un événement qu'aucun chemin ne produirait plus. Il le
PROVOQUE désormais — et ce qu'il mesure reste ce que son nom dit : la réaction du
bandeau, jamais la vitesse du chargeur.

### Les trois préconditions sont AFFIRMÉES, pas supposées

```ts
expect(gamePrefs.get().hidden).toBe(false);
expect(callStore.getState().call).toBeNull();
expect(playerBannerVisitStore.getState().phase).not.toBe('gone');
```

> Un `Received: null` sur un sélecteur ne nomme aucune cause, et c'est ce qui a
> fait diagnostiquer un budget d'horloge pendant trois jours. **Une précondition
> affirmée transforme un rouge muet en rouge instruit** — et elle ne coûte
> qu'une ligne par magasin.
