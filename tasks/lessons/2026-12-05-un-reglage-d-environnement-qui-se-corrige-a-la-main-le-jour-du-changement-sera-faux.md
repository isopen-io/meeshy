## Un réglage d'environnement qui se corrige À LA MAIN le jour du changement sera faux

**Date** : 2026-12-05 · **Lot** : #21936 (cycle 236) · **Trouvé par** : vouloir
rejouer localement un rouge de `dev` sur `check-settings.mjs`, et ne pas y
arriver — le gate mourait avant son premier témoin.

### Le fait

`apps/web/scripts/lib/browser.mjs`, point d'entrée de **81 scripts de garde** :

```js
const CANDIDATE = process.env.CHROMIUM ?? '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
```

Le conteneur porte `chromium-1243`. La version de Playwright du dépôt attend
`chromium-1255`. Les deux candidats absents, `chromium.launch({})` rend
`Executable doesn't exist`, et **aucune garde de navigateur ne se joue** sans
qu'on devine `CHROMIUM=…`, que nul message d'erreur ne nomme.

### Ce qui rend cette leçon différente de la 551, qu'elle prolonge

La **leçon 551** a déjà traité ce fichier, et elle a eu raison sur le LIEU :
le réglage « n'appartient pas au témoin qui s'en sert mais à un module qu'ils
partagent tous ». Six témoins devenus 81 : la centralisation a tenu.

Elle a conclu sur la FORME par cette phrase :

> « une seule ligne à corriger le jour où le conteneur change de version »

**C'est cette phrase qui était le défaut suivant.** Elle décrit une dette
d'entretien comme si c'était une solution : elle suppose que quelqu'un, le jour
du changement, saura qu'il doit corriger cette ligne. Personne ne le sait, et
personne ne peut le savoir — car le défaut est **invisible chez celui qui écrit
la ligne** (son chemin est juste sur sa machine) et **muet chez celui qui le
subit** (le message parle d'un chemin de Playwright, pas du chemin épinglé).

### La règle

**Un réglage d'environnement ne s'ÉPINGLE pas, il se CONSTATE.** La forme qui
tient énumère ce qui EST là — répertoires lus, `existsSync`, premier candidat
qui se lance — et ne nomme aucune révision. Centraliser une mauvaise forme ne
la corrige pas : cela en fait un point de défaillance unique, mieux rangé.

Le corollaire pratique : **chercher la jumelle avant d'écrire la sienne.**
`docs/product/cadres-de-gloire/generateur/lib/launch.mjs` portait déjà
l'énumération, et son en-tête se disait « aligné sur
`apps/web/scripts/lib/browser.mjs' » — un alignement qui n'existait pas, dans
ce sens-là. La bonne forme était dans le dépôt, à côté d'un commentaire qui
affirmait qu'elle y était déjà partout. *(Et elle était elle-même incomplète :
elle ne cherche que `chrome-linux/chrome`, là où les révisions récentes rangent
leur binaire sous `chrome-linux64/chrome`.)*

### L'ordre porte la sûreté, et il se MESURE

Le lot est sûr parce que `null` — la résolution de Playwright — passe en
premier. C'est le chemin que la CI emprunte **déjà**, le chemin épinglé étant
absent des runners GitHub : les candidats de conteneur ne sont essayés qu'après
son échec, qui n'y survient pas.

La 551 avait dit de sa propre preuve :

> « La preuve du correctif n'est donc pas une exécution mais une IDENTITÉ […]
> Le dire est plus honnête que de prétendre l'avoir mesuré. »

Honnête, et dépassable. La condition de la CI se **fabrique** : un
`PLAYWRIGHT_BROWSERS_PATH` de bac à sable où les deux répertoires que Playwright
réclame (`chromium-1255`, `chromium_headless_shell-1255`) sont des liens vers
les binaires réellement présents. Sous cette condition, mesuré : `candidat null
: LANCE`, donc `launchChromium` s'arrête là et ne consulte jamais les
répertoires du conteneur. **Quand une identité se laisse fabriquer, la
fabriquer vaut mieux que l'invoquer** — l'argument ne distingue pas un ordre
juste d'un ordre qu'on croit juste.

### Le témoin qui attrape la rechute

Il porte sur le CODE, pas sur la prose : `/['"][^'"\n]*chromium[_a-z]*-\d+\//`
— un chemin épinglé vit dans un littéral de chaîne, tandis qu'une révision
nommée entre accents graves EXPLIQUE le défaut et doit rester lisible. Le motif
se juge lui-même, fichier de témoins compris.
