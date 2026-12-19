## Un verdict dont le NOM affirme plus que ce que la loi a jugé (#20897)

**2026-11-29 · #20897 · passerelle**

### La forme

`translationReaders` rend `{ kind: 'room' }` dès que personne n'est sous
plancher d'historique. Le nom se lit **« toute la room peut lire »** ; la loi
n'a vérifié **que le plancher** — elle n'a jamais regardé le lien d'entrée,
`withoutExpiredShareLinks` ne vivant que sur sa branche `readers`.

Quatre canaux de contenu consommaient ce verdict par `blockedReaderKeys`, qui
rend l'ensemble VIDE sur `'room'`. Un lecteur dont le lien était ÉCHU recevait
donc le texte d'un message que `GET …/messages` lui refuse par cette exacte loi.

### Pourquoi ça ne pouvait pas rougir

Un témoin portait :

```
it('sur `room`, tout le monde est servi — le verdict nominal ne restreint rien')
```

**L'affirmation est exacte de la loi du plancher.** Elle décrivait fidèlement le
code, donc personne n'a eu de raison de l'ouvrir — et elle gelait le défaut.

C'est la forme de #20906 (`withoutExpiredShareLinks`, « sans les liens ÉCHUS » :
un NOM qui figeait une étroitesse) **portée un cran plus haut**. Là c'était un
nom de fonction ; ici un nom de VERDICT, qui est pire : un verdict voyage, et
chacun de ses consommateurs le relit comme une conclusion générale.

### La question à poser

Devant un verdict à plusieurs états, ne pas demander « que vaut-il ? » mais
**« qu'est-ce que la loi a effectivement JUGÉ pour rendre cet état ? »** — et,
pour un état de court-circuit, **« est-ce le cas NOMINAL ? »**. Si oui, c'est
l'état que tous les consommateurs voient presque toujours, donc celui où une
affirmation trop large coûte le plus.

Corollaire de témoin : **un témoin posé sur la branche la plus riche d'une loi ne
peut pas voir ce que son court-circuit affirme.** Le témoin juste s'écrit sur le
COURT-CIRCUIT — ici, sur un message NEUF, où aucune restriction n'a lieu. C'est
la même famille que « un témoin de RANG s'écrit sur un rang AUTRE que le
premier » (leçon 261) : au rang 1 comme sur la branche riche, la règle juste et
la règle fausse rendent le même verdict.

### Le remède, quand descendre la loi coûte trop cher

Fermer le défaut DANS la loi est le correctif de site unique, et il est parfois
trop cher (ici : un balayage de participants à chaque remise de traduction, sur
le chemin le plus chaud). La porte se pose alors À CÔTÉ, chez chaque famille de
consommateurs — mais **le verdict doit cesser de mentir** : un troisième état
qui NOMME ce que la loi a jugé (la technique d'`AdmissionDate`, #20909)
transforme la divergence silencieuse en erreur de compilation chez tous les
consommateurs. Suivi : #20965.
