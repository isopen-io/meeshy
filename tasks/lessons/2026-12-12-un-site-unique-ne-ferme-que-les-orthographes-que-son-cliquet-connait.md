## Un site unique ne ferme que les orthographes que son cliquet connaît (2026-12-12, #23498, #23474)

*2026-12-12, cycle 257 — dix heures après que le même défaut ait été fermé « pour de bon ».*

### Ce qui s'est passé

#23474 a fermé une classe de panne : un dépôt tiers de l'image du runner qui refuse (403)
faisait sortir `apt-get update` en 1 et tuait un job de tests **avant son premier témoin**.
Le lot a fait les trois bonnes choses :

1. un **site unique**, `scripts/ci/apt-install.sh`, qui rend le rafraîchissement des
   listes advisory et laisse `apt-get install` trancher ;
2. un **témoin** qui joue le script pour de vrai ;
3. un **cliquet** qui refuse qu'un workflow réécrive la boucle à côté — parce qu'un site
   unique sans appelant reste vert en étant inutile.

Dix heures plus tard, la même cause a tué un autre job : `packages.microsoft.com` a rendu
403, et les **16** gardes navigateur de la tranche ont rougi sur « Executable doesn't
exist ». Le cliquet n'avait rien dit.

### Pourquoi il n'avait rien dit

Il cherche `/apt-get[^#\n]*\b(install|update)\b/` dans les workflows. La ligne fautive est

```yaml
run: npx playwright install --with-deps chromium
```

**Elle ne contient pas la chaîne `apt-get`.** `--with-deps` lance `apt-get update` à
l'intérieur de la CLI Playwright. C'était de l'apt sous un autre nom, et le cliquet
cherchait un nom.

### La règle

> **Un cliquet qui garde un site unique garde une ORTHOGRAPHE, pas un acte.** Quand un
> outil tiers accomplit l'acte interdit *à l'intérieur de lui-même*, la recherche de texte
> ne peut pas le voir — et le silence du cliquet se lit comme une absence de faute.

La question à poser en écrivant un tel cliquet n'est donc pas « quelle commande
interdit-on ? » mais **« quels OUTILS du dépôt accomplissent cet acte sans l'écrire ? »**.
La réponse est une liste — donc elle porte la seconde affirmation que personne ne vérifie
(leçon 261) — et il faut l'écrire comme une liste à REMESURER, nommément à chaque montée
de l'outil, plutôt que comme une énumération close.

### Le lien avec le cycle 256, et pourquoi ce sens-là est le pire

Le cycle 256 a appris qu'**un cliquet qui refuse le code de son propre lot est en train de
montrer son trou** : un garde de forme ne garde que les formes qu'il connaît, et son auteur
est le premier à en écrire une qu'il ignore.

C'est la MÊME cause, par l'autre bout :

| | ce que le garde fait | ce qu'on apprend |
|---|---|---|
| cycle 256 | refuse du code JUSTE | il montre son trou — gratuitement, tout de suite |
| cycle 257 | laisse passer du code FAUTIF | il ne montre rien, et son silence a l'air d'un verdict |

**Le second sens est le pire, parce qu'un garde silencieux a l'air d'un garde satisfait** —
et parce qu'il n'y a aucun moment où quelqu'un est forcé de le regarder. Le premier sens
s'attrape en une minute ; le second a coûté dix heures et seize verdicts faux.

### Le corollaire, qui est l'autre moitié du lot

Une fois le site unique en place, il restait que les 16 gardes **rendaient un verdict de
garde sans avoir pu mesurer**. En rougissant sans navigateur, elles se présentaient comme
seize invariants cassés.

> **Un garde qui ne peut pas mesurer doit SAUTER, pas rougir.** C'est la forme inverse de
> la leçon #21126 (« une suite sautée est VERTE ») : là-bas le silence prenait la couleur
> d'un succès, ici celle d'un échec de produit. Dans les deux cas, ce que le verdict DIT
> n'est pas ce qui a été mesuré — **et c'est cela le défaut, pas la couleur.**

D'où la précondition `steps.navigateurs.outcome == 'success'` sur les 75 gardes du job, et
un troisième étage dans le site unique : le **LANCEMENT** du navigateur, parce qu'un
téléchargement qui rend 0 ne prouve pas qu'un binaire démarre.

### Les signes

- Un cliquet de site unique qui cherche une CHAÎNE de commande plutôt qu'un acte.
- Un outil du dépôt (`playwright --with-deps`, un `docker build` qui `apt-get`, un
  `setup-*` qui installe) qui fait l'acte interdit sans l'écrire.
- Une étape de PRÉPARATION dont l'échec laisse courir les étapes de MESURE.
- Un garde qui rougit en nommant un invariant produit alors que sa plomberie est tombée.
