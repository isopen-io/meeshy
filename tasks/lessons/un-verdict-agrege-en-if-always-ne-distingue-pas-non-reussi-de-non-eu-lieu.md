## Un verdict agrégé en `if: always()` ne distingue pas « n'a pas réussi » de « n'a pas eu lieu » (cycle 230, #21538)

La CI des PR de ce dépôt est gelée (`PR_CI_GEL`), donc la preuve d'une branche
passe par `workflow_dispatch` sur `ci.yml`. J'ai dispatché **après chaque
poussée**, cinq fois. Le groupe de concurrence annule le run précédent à chaque
nouveau dispatch, et le job `Verdict CI` — qui tourne en `if: always()` et
compte tout job non-`success` comme rouge — produit alors un échec qui nomme
**la totalité** des jobs :

```
Verdict : rouge — build, gardes-depot, glory-frames, prisma, quality, security,
shell-android, test, test-audio-pipeline, test-gateway-coverage, test-parite,
test-python, test-tts-stt, test-voice-api, test-voice-e2e, web-navigateur
```

Quatre de ces faux rouges sont arrivés sur la PR comme des événements « CI
check failed », **indiscernables d'un vrai échec** dans la notification. Chacun
envoie lire un journal, et chacun porte sur une tête déjà périmée par la
poussée suivante.

Le discriminant n'est pas la conclusion du job de verdict mais **la conclusion
du RUN**, et il tient en une commande :

```bash
gh api repos/<o>/<r>/actions/runs/<id> --jq '.conclusion'            # cancelled
gh api .../runs/<id>/jobs --jq '[.jobs[].conclusion] | group_by(.)'  # cancelled:17  failure:1
```

Dix-sept annulés, un « échec » : c'est la signature d'un run annulé en bloc. Un
vrai échec a des voisins verts.

> **Un agrégat `if: always()` est une porte à deux états posée sur une réalité
> à trois** — réussi, échoué, jamais exécuté. Il range le troisième avec le
> second, parce que c'est le choix sûr pour un gate ; mais il rend le signal
> qu'il émet inexploitable sans ouvrir le run.

Deux règles d'usage en sortent, et la seconde est la vraie :

- **Pousser tout, puis dispatcher UNE fois.** Chaque dispatch intermédiaire
  coûte un faux rouge sur la PR et une file d'attente de plus sur un dépôt dont
  les runners sont saturés.
- **Devant un « CI a échoué », lire d'abord la conclusion du RUN et le nombre
  de jobs verts.** Un run sans aucun vert n'a rien mesuré ; chercher la cause
  dans le diff est alors du temps perdu sur un artefact qu'on a soi-même créé.

Corollaire de contexte, mesuré dans le même cycle : un run qui vient de
démarrer peut encore servir. Les jobs de sa SECONDE vague font leur `checkout`
quand ils commencent, donc ils lisent la tête POUSSÉE entre-temps — un run dont
un job a déjà échoué sur l'ancienne tête continue d'instruire sur la nouvelle,
et le laisser finir avant de re-dispatcher ne coûte rien.
