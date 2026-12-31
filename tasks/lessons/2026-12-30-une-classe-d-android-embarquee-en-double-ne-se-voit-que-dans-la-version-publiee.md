## 2026-12-30 — Une classe d’Android embarquée en double ne se voit que dans la version publiée

**Fait (2026-12-30, #22091).** La 3.1.3 tombait au premier contour d'avatar animé. Le correctif du 5 décembre
remettait le type en tête de chaque forme avec `org.json`, en comptant sur l'ordre d'insertion. C'est vrai de la classe
d'Android, faux de la copie `org.json:json` que `socket.io-client` amène (`HashMap`).

- En débogage et sous Robolectric, la classe du système gagne : tests verts.
- Dans l'app publiée, R8 renomme la copie : c'est elle qui sert. Le correctif abîmait les films qu'il devait réparer.

**Règles.**
1. Un correctif de plantage se prouve sur la version **compressée**, sur un vrai téléphone, avec les vraies données.
   `app_process` lance le code d'un APK installé sans ouvrir de session.
2. Une dépendance qui porte une classe d'Android (`org.json`) s'exclut de l'app. `check_r8_release.py` le refuse.
3. L'ordre des clés d'un objet JSON se tient par `kotlinx.serialization`, jamais par `org.json`.
4. Une trace de plantage se lit avec la table de noms de **sa** version (`mapping.txt` de l'artefact publié).
5. Un décor ne fait jamais tomber l'écran qui le porte : ce qui peut lever se construit avant d'être servi.
