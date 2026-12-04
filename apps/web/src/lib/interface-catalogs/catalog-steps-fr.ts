/**
 * MES PAS DU JOUR (#18750, SAN-04) — la source des clés `steps.*` : la section de « Moi » (l'accord : ce qui part, à
 * qui, combien de temps, ce que Meeshy voit, d'où viennent les pas, comment l'arrêter), « 6 400 pas · 4,2 km
 * aujourd'hui » de l'en-tête d'un direct, de la fiche et du profil, sa forme lue, le réglage par personne et les refus.
 * `{steps}` et `{distance}` arrivent au format de la locale (`Intl.NumberFormat`). Aucune formulation genrée. Chargée à
 * la demande (`lib/i18n-steps-catalog.ts`).
 */
const fr = {
  'steps.title': 'Partager mes pas du jour',
  'steps.consent.what': 'Ce qui part : le nombre de pas et la distance du jour, arrondis (à la centaine de pas, à 100 m près). Jamais un trajet, jamais une position, jamais une heure par heure.',
  'steps.consent.who': 'À qui : à tous vos Sangs, présents et à venir. Chacun peut être exclu depuis sa fiche.',
  'steps.consent.duration': 'Combien de temps : la journée seulement. Les pas s’effacent peu après minuit ; rien n’est gardé au-delà.',
  'steps.consent.server': 'Meeshy voit ces nombres pour les transmettre : ils ne sont pas chiffrés de bout en bout.',
  'steps.consent.source': 'Ils sont comptés par l’application Meeshy de votre téléphone, jamais par ce navigateur. Ce n’est pas une mesure médicale.',
  'steps.consent.withdraw': 'Pour arrêter, coupez ici : vos pas s’effacent aussitôt chez vos Sangs.',
  'steps.consent.toggle': 'J’accepte de partager mes pas du jour',
  'steps.detail.title': 'Pas du jour',
  'steps.today': '{steps} pas aujourd’hui',
  'steps.todayWithDistance': '{steps} pas · {distance} aujourd’hui',
  'steps.spoken': '{name} a fait {steps} pas aujourd’hui',
  'steps.spokenWithDistance': '{name} a fait {steps} pas aujourd’hui, {distance}',
  'steps.share.title': 'Partager mes pas du jour avec {name}',
  'steps.share.needsConsent': 'Donnez d’abord votre accord dans votre profil, sous « Partager mes pas du jour ».',
  'steps.problem.minor': 'Ce partage est réservé aux 15 ans et plus.',
  'steps.problem.stale': 'Le texte de l’accord a changé : relisez-le, puis réactivez le partage.',
  'steps.problem.busy': 'Réessayez dans un instant.',
  'steps.problem.offline': 'Hors ligne : rien n’a été enregistré.',
  'steps.problem.failed': 'Ça n’a pas pu être enregistré.',
} as const;

export default fr;
