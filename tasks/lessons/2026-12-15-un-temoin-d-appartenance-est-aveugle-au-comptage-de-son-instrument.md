## Un témoin d'APPARTENANCE est aveugle au comptage de son propre instrument (cycle 305, #23990)

**Date** : 2026-12-15 · **Lot** : #23990 (cycle 305) · **Domaine** : helpers de
relevé dans les témoins, doubles Socket.IO

### Ce qui s'est passé

Le lot pose deux témoins sur la même observation — ce qu'une socket a émis dans
la room d'une conversation — à travers un helper qui parcourt
`socket.to.mock.results` et agrège les appels à `emit`.

`makeSocket` (la fabrique partagée des suites de `StatusHandler`) rend le **MÊME
objet** à chaque `socket.to(...)` : c'est un `mockReturnValue`, pas un
`mockImplementation`. Agréger par RÉSULTAT d'appel multiplie donc chaque
émission par le nombre d'appels à `to()` — deux verbes, deux fois la même paire.

Les deux témoins ont rendu des verdicts opposés sur le même instrument faux :

| témoin | verdict sous le double comptage |
|---|---|
| « un `typing:stop` est-il parti ? » (`toContain`) | **VERT** — un doublon ne change rien à une appartenance |
| « dans quel ORDRE ? » (`toEqual([start, stop])`) | ROUGE, en nommant les deux entrées en trop |

Le second a donc servi deux fois : il a prouvé l'ordre, et il a prouvé que
l'instrument qui le mesure sait compter.

### La leçon

> **Un témoin d'appartenance ne contrôle pas l'instrument qui le nourrit.**
> `toContain`, `toBeDefined`, `toHaveBeenCalled` sont vrais d'un relevé exact
> comme d'un relevé qui double, triple ou dédouble — et c'est précisément ce
> qu'on écrit en premier, parce que c'est la question la plus simple.
>
> Devant un helper qui AGRÈGE — qui parcourt des `mock.results`, des appels, des
> lignes, des fichiers —, poser la question à l'envers de d'habitude : **non pas
> « mon assertion est-elle juste ? » mais « laquelle de mes assertions tomberait
> si l'agrégat comptait double ? »**. Si la réponse est « aucune », l'instrument
> n'est sous aucun témoin, et tout ce que la suite affirme repose sur lui.
>
> Le remède tient en une assertion de plus, pas en un helper de plus : un
> `toEqual` sur la SÉQUENCE là où un `toContain` suffisait au besoin. Il coûte
> une ligne et il met l'instrument au rouge.
>
> Et il y a un corollaire sur les doubles : **un `mockReturnValue` rend une
> IDENTITÉ, un `mockImplementation` rend une instance par appel.** Un relevé
> « par appel » posé sur le premier compte des appels, pas des effets. Quand le
> relevé doit être par appel, c'est la fabrique qu'il faut lire avant d'écrire
> la boucle — ou dédoublonner par identité, ce que ce lot a fait pour ne pas
> toucher une fabrique partagée par quinze suites.
