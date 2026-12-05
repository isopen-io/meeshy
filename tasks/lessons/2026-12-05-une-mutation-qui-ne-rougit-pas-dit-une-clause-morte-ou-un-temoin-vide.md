## 2026-12-05 — Une mutation qui ne rougit pas dit soit une clause MORTE, soit un témoin VIDE (#21661)

J'écrivais la garde du verdict planifié de `dev`. Son self-test joue sept
mutations du bloc `concurrency:` de `ci.yml` et exige que chacune produise une
violation. Deux fois de suite, une mutation est restée muette — et les deux fois
la cause était ailleurs que dans la garde.

### Premier cas : la clause était morte

Pour protéger le verdict planifié d'une annulation, j'avais écrit

```yaml
cancel-in-progress: ${{ github.event_name != 'schedule' && github.ref != 'refs/heads/dev' && … }}
```

et la mutation « on retire `github.event_name != 'schedule' &&` » n'a pas rougi.
La garde avait raison : **un événement `schedule` tourne sur la branche par
DÉFAUT du dépôt**, qui est `dev`, donc la clause de `ref` rendait déjà `false`.
Ma clause n'ajoutait rien ; elle avait seulement l'AIR d'une garde.

Elle est partie, et la propriété (« un verdict planifié n'est jamais annulable
en cours ») est restée gardée — par un oracle qui évalue l'expression dans un
contexte planifié, c'est-à-dire par quelque chose qui tomberait si un jour elle
cessait d'être vraie. C'est l'inverse de ce que j'avais écrit : une redondance
qui se lit comme une protection ne protège personne et empêche de voir qui
protège vraiment.

> Devant une mutation qui ne rougit pas, la première question n'est pas
> « comment rendre mon garde plus fin ? » mais **« ce que je viens de retirer
> changeait-il un résultat ? »**. Si non, la mutation n'est pas un défaut, et
> c'est le CODE qui doit maigrir, pas le témoin grossir.

### Second cas : la mutation ne mutait plus

Deux autres mutations se sont taises juste après, pour la raison opposée : je
venais de changer la forme JUSTE du bloc, et leurs `String.replace` cherchaient
des motifs qui n'y étaient plus. `replace` dont le motif est absent **rend le
texte inchangé, sans rien dire** — la mutation comparait donc la forme juste à
elle-même, et un témoin qui n'exerce rien passe.

C'est la même famille que « un agrégateur qui n'a rien exécuté conclut vert par
absence d'échec » : un harnais silencieux atteste une propriété qu'il n'a pas
mesurée. Le self-test refuse désormais toute mutation textuellement identique à
la forme juste, avant même de juger les violations.

### La règle

Un self-test par mutation porte DEUX affirmations, et seule la première est
habituellement vérifiée :

| affirmation | ce qui la met en défaut |
|---|---|
| « cette mutation produit un rouge » | la garde ne la voit pas |
| « cette mutation est un DÉFAUT » | la clause mutée ne gouverne aucun résultat |

Et une troisième se cache sous les deux : « cette mutation existe ». Un
générateur de mutation par substitution de texte la perd dès que la forme juste
bouge, c'est-à-dire exactement quand on travaille dessus. Une liste de mutations
a donc besoin, en plus de ses cas, d'un contrôle qui dit qu'elles MUTENT.
