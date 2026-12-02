import type { AccountSwitcher, AccountVault, DeviceAccount } from '@/lib/api/accounts';
import { heldAccountOf, type SessionState } from '@/lib/api/session';

/**
 * **LE TOUCHER D'UNE NOTIFICATION OUVRE LE COMPTE QU'ELLE VISE** (#21304,
 * jumelle web de `PushTapAccountRoute` / `PushTapAccountSwitch`, iOS #21300).
 *
 * La passerelle nomme le destinataire de tout push FCM (`data.recipientUserId`,
 * #13567, `push-recipient.ts`) ; `sw-push.js` le remet avec l'adresse à
 * l'onglet ouvert. La page décide, contre SON coffre et SA session — jamais
 * contre une copie que le worker aurait pu lire périmée :
 *
 * - aucun destinataire (passerelle antérieure) ou le compte tenu ⇒ inchangé ;
 * - un autre compte qui GARDE sa session ⇒ bascule sans mot de passe
 *   (`accountSwitcher.switchTo`, le chemin du sélecteur), PUIS l'adresse ;
 * - un compte listé sans session ⇒ connexion pré-remplie, qui revient à
 *   l'adresse une fois la session ouverte (`next`) ;
 * - un compte que l'appareil ne connaît pas ⇒ l'application, sans l'adresse.
 *
 * Jamais la conversation d'un compte dans la session d'un autre : l'adresse ne
 * s'ouvre qu'une fois le destinataire devenu le compte tenu.
 */

export type PushTapAccountRoute =
  | { readonly kind: 'active' }
  | { readonly kind: 'kept'; readonly userId: string }
  | { readonly kind: 'sign-in'; readonly username: string }
  | { readonly kind: 'unknown' };

export function pushTapAccountRoute(input: {
  readonly recipientUserId: string | null;
  readonly session: SessionState;
  readonly accounts: readonly DeviceAccount[];
  readonly isKept: (userId: string) => boolean;
}): PushTapAccountRoute {
  const { recipientUserId } = input;
  if (recipientUserId === null) return { kind: 'active' };
  if (heldAccountOf(input.session)?.user.id === recipientUserId) return { kind: 'active' };
  const listed = input.accounts.find((account) => account.user.id === recipientUserId);
  if (listed === undefined) return { kind: 'unknown' };
  return input.isKept(recipientUserId)
    ? { kind: 'kept', userId: recipientUserId }
    : { kind: 'sign-in', username: listed.user.username };
}

export type PushTapAccountDeps = {
  readonly store: { getState(): { readonly session: SessionState } };
  readonly vault: AccountVault;
  readonly switcher: AccountSwitcher;
  readonly navigate: (url: string) => void;
  /** La connexion pré-remplie pour ce pseudo, qui revient à `next`. */
  readonly signInHref: (username: string, next: string) => string;
  /** L'application, sans contenu désigné. */
  readonly homeHref: string;
};

export function openPushTapForAccount(
  deps: PushTapAccountDeps,
  tap: { readonly recipientUserId: string | null; readonly url: string },
): void {
  const route = pushTapAccountRoute({
    recipientUserId: tap.recipientUserId,
    session: deps.store.getState().session,
    accounts: deps.vault.list(),
    isKept: (userId) => deps.vault.hasPreservedSession(userId),
  });
  const signIn = (username: string): void => {
    deps.switcher.suspend();
    deps.navigate(deps.signInHref(username, tap.url));
  };
  switch (route.kind) {
    case 'active':
      deps.navigate(tap.url);
      return;
    case 'kept': {
      if (deps.switcher.switchTo(route.userId) === 'switched') {
        deps.navigate(tap.url);
        return;
      }
      const listed = deps.vault.list().find((account) => account.user.id === route.userId);
      if (listed === undefined) deps.navigate(deps.homeHref);
      else signIn(listed.user.username);
      return;
    }
    case 'sign-in':
      signIn(route.username);
      return;
    case 'unknown':
      deps.navigate(deps.homeHref);
  }
}
