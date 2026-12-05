import { LIST_CHROME_GLYPHS } from '@/components/glyphs-list-chrome';
import type { QuickAction } from '@/components/quick-actions';
import { apiDeps } from '@/lib/api/deps';
import { sessionStore } from '@/lib/api/session';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { publicWebOrigin } from '@/lib/links/public-origin';
import { navigate } from '@/lib/router';
import { memoriserLienParLecteur, partagerInvitationParrainee, retourInvitationParrainee } from '@/lib/view/invitation';

/**
 * **LE LIEN DE PARRAINAGE DU LECTEUR** (#6707) — « Inviter des amis » partage
 * son code, jamais le site nu. Le port est chargé AU GESTE (`import()`) : il
 * décode par `zod`, que cet écran n'atteint par aucun import statique. La
 * mémoire est tenue au niveau du MODULE pour survivre au démontage de l'écran
 * (`Screen key={routeKey}`) : revenir sur la liste ne rouvre pas l'attente.
 */
const lienDeParrainage = memoriserLienParLecteur(async () => {
  const { loadShareableReferralLink } = await import('@/lib/api/referral-link');
  const result = await loadShareableReferralLink({ origin: publicWebOrigin(window.location.origin), now: new Date(), deps: apiDeps });
  return result.ok ? result.data : null;
});

/** Lu AU GESTE, jamais capturé au montage : un changement de compte dans
 * l'onglet doit changer le lien partagé. */
function lecteurCourant(): string | null {
  const session = sessionStore.getState().session;
  return session.status === 'authenticated' ? session.user.id : null;
}

/** Les adresses où mènent les portes qui naviguent — chacune présente dans la table de routes. */
export const START_ACTION_PATHS = {
  findMembers: '/discover',
  myAffiliates: '/links/affiliate',
  newMessage: '/conversations/new',
  story: '/stories/new',
  humeur: '/status/new',
  post: '/posts/new',
  shortcutLink: '/links/tracking/new',
} as const;

type StartPath = keyof typeof START_ACTION_PATHS;

const go = (key: StartPath) => (): null => {
  navigate(START_ACTION_PATHS[key]);
  return null;
};

/**
 * **LES PORTES DU DÉMARRAGE SUIVENT LES NEUF D'iOS** (`ConversationListQuickActions.Action`, #21704).
 *
 * La règle de sortie de #6150 — « elles arriveront avec leurs écrans et s'ajouteront ICI, une ligne par porte » —
 * est soldée : chercher des membres (`/discover`), ses filleuls, écrire, story, humeur, post, inviter et le lien
 * raccourci ont chacun leur écran, et `run` n'étant pas optionnel, aucune ne se peint sans effet.
 *
 * Les héros sont ceux d'iOS, moins « mes contacts » : le web n'a pas d'écran Contacts, et l'envoyer sur
 * `/discover` doublerait « chercher des membres » et la porte « Amis » de l'en-tête. « Inviter » quitte son rang
 * de héros TEMPORAIRE pour sa tuile d'iOS, avec le glyphe `userPlus` : `linkSimple` est déjà celui de « Créer un
 * lien de partage ». Les indices restent en `title`, sans (i) : une tuile n'en porte pas.
 */
export const actionsDeDemarrage = (language: InterfaceLanguage): readonly QuickAction[] => [
  {
    key: 'findMembers',
    label: translate(language, 'list.quick.findMembers'),
    hint: translate(language, 'list.quick.findMembers.hint'),
    glyph: 'magnifyingGlass',
    hero: true,
    run: go('findMembers'),
  },
  {
    key: 'myAffiliates',
    label: translate(language, 'list.quick.myAffiliates'),
    hint: translate(language, 'list.quick.myAffiliates.hint'),
    glyph: LIST_CHROME_GLYPHS.usersThree,
    hero: true,
    run: go('myAffiliates'),
  },
  {
    key: 'newMessage',
    label: translate(language, 'list.quick.newMessage'),
    hint: translate(language, 'list.quick.newMessage.hint'),
    glyph: LIST_CHROME_GLYPHS.notePencil,
    run: go('newMessage'),
  },
  {
    key: 'story',
    label: translate(language, 'list.quick.story'),
    hint: translate(language, 'list.quick.story.hint'),
    glyph: 'image',
    run: go('story'),
  },
  {
    key: 'humeur',
    label: translate(language, 'list.quick.mood'),
    hint: translate(language, 'list.quick.mood.hint'),
    glyph: 'smiley',
    run: go('humeur'),
  },
  {
    key: 'post',
    label: translate(language, 'list.quick.post'),
    hint: translate(language, 'list.quick.post.hint'),
    glyph: LIST_CHROME_GLYPHS.megaphone,
    run: go('post'),
  },
  {
    key: 'inviter',
    label: translate(language, 'list.quick.invite'),
    hint: translate(language, 'list.quick.invite.hint'),
    glyph: 'userPlus',
    run: async () =>
      retourInvitationParrainee(await partagerInvitationParrainee({ chargerLien: () => lienDeParrainage(lecteurCourant()) })),
  },
  {
    key: 'shortcutLink',
    label: translate(language, 'list.quick.shortcutLink'),
    hint: translate(language, 'list.quick.shortcutLink.hint'),
    glyph: LIST_CHROME_GLYPHS.linkSimpleHorizontal,
    run: go('shortcutLink'),
  },
];
