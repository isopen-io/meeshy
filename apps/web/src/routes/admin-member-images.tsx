import { useQueryClient } from '@tanstack/react-query';
import { entityBannerBox } from '@/lib/view/entity-banner';
import { useEffect, useRef, useState } from 'react';

import { AdminButton } from '@/components/admin/button';
import { Avatar } from '@/components/avatar';
import { personLabel } from '@/lib/admin/interpret/labels';
import { initialsOf } from '@/lib/view/conversation';
import type { AdminDeps } from '@/lib/api/admin';
import { adminUserDetailQueryKey, type AdminUserDetail } from '@/lib/api/admin-user-detail';
import { apiDeps } from '@/lib/api/deps';
import { attachmentSrc } from '@/lib/api/media-url';
import type { ProfileImageKind } from '@/lib/api/profile';
import { translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';
import { swapPreviewForServed, type ServedImageDecode } from '@/lib/media/served-image';

import { MemberSection, type SectionState } from './admin-member-parts';
import { AdminUserImageSheet } from './admin-user-image-sheet';

/**
 * **LA PHOTO ET LA BANNIÈRE D'UN MEMBRE, MONTRÉES ET MODIFIÉES** (#8289).
 *
 * Relevé sur staging avant ce lot : la bannière s'affichait dans une bande de
 * 96 px sans repli (une adresse morte peignait l'icône d'image cassée), la
 * photo dans un disque de 44 px, et le seul endroit où on les voyait en
 * grand était un carrousel de 900 px de haut mêlé aux pièces jointes. Ici
 * elles sont composées comme sur le profil — bannière au format 3:1, photo
 * qui la chevauche — et chacune se change par sa feuille, CENTRÉE.
 *
 * L'aperçu est IMMÉDIAT : l'image choisie s'affiche avant même la fin du
 * téléversement (adresse `blob:` locale), et la valeur servie la remplace
 * quand la passerelle a répondu ET que l'image est décodée (#26814). Un échec retire l'aperçu : l'écran ne
 * garde jamais une image que le serveur n'a pas.
 */
export function AdminMemberImagesSection({
  membre,
  language,
  onAnnounce,
  deps = apiDeps,
  decode,
}: {
  readonly membre: AdminUserDetail;
  readonly language: AdminLanguage;
  readonly onAnnounce: (texte: string) => void;
  readonly deps?: AdminDeps;
  /** Le décodage de l'image servie — injectable pour les témoins. */
  readonly decode?: ServedImageDecode;
}) {
  const client = useQueryClient();
  const [feuille, setFeuille] = useState<ProfileImageKind | null>(null);
  const [apercu, setApercu] = useState<Partial<Record<ProfileImageKind, string | null>>>({});
  const [etat, setEtat] = useState<SectionState>({ phase: 'idle' });
  const locales = useRef<string[]>([]);
  /** Le dernier choix de chaque image : l'arrivée d'un choix dépassé ne retire pas l'aperçu du suivant. */
  const choix = useRef<Partial<Record<ProfileImageKind, symbol>>>({});

  useEffect(
    () => () => {
      for (const url of locales.current) URL.revokeObjectURL(url);
    },
    [],
  );

  const avatar = apercu.avatar !== undefined ? apercu.avatar : membre.avatar;
  const banniere = apercu.banner !== undefined ? apercu.banner : membre.banner;

  const previsualiser = (kind: ProfileImageKind, url: string | null) => {
    if (url?.startsWith('blob:') === true) locales.current.push(url);
    choix.current = { ...choix.current, [kind]: Symbol(kind) };
    setApercu((precedent) => ({ ...precedent, [kind]: url }));
  };
  const oublierApercu = (kind: ProfileImageKind) =>
    setApercu((precedent) => {
      const { [kind]: _oublie, ...reste } = precedent;
      return reste;
    });
  const poser = (aJour: AdminUserDetail, kind: ProfileImageKind) => {
    const servie = aJour[kind];
    const pose = choix.current[kind];
    if (servie !== '') setApercu((precedent) => (kind in precedent ? precedent : { ...precedent, [kind]: membre[kind] }));
    client.setQueryData(adminUserDetailQueryKey(membre.id), aJour);
    if (servie === '') return oublierApercu(kind);
    const apply = () => {
      if (choix.current[kind] === pose) oublierApercu(kind);
    };
    void swapPreviewForServed({ src: attachmentSrc(servie), isPlain: kind === 'banner', apply, ...(decode === undefined ? {} : { decode }) });
  };

  return (
    <MemberSection name="images" titre={translateAdmin(language, 'admin.gallery.title')} language={language} dirty={null} state={etat}>
      <div className="relative" data-admin-member-images="">
        <Banniere url={banniere ?? ''} language={language} />
        <div className="absolute bottom-0 translate-y-1/2 rounded-full p-1" style={{ insetInlineStart: 16, backgroundColor: 'var(--color-ios-surface)' }}>
          <Avatar
            initials={initialsOf(personLabel(membre, language))}
            color="var(--color-ios-brand)"
            size={88}
            name={translateAdmin(language, 'admin.gallery.avatar')}
            {...(avatar === null || avatar === '' ? {} : { src: avatar })}
          />
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2 pt-10 sm:pt-2">
        <AdminButton data={{ 'data-admin-image-open': 'avatar' }} onClick={() => setFeuille('avatar')}>
          {translateAdmin(language, 'admin.images.avatarOpen')}
        </AdminButton>
        <AdminButton data={{ 'data-admin-image-open': 'banner' }} onClick={() => setFeuille('banner')}>
          {translateAdmin(language, 'admin.images.bannerOpen')}
        </AdminButton>
      </div>

      {feuille === null ? null : (
        <AdminUserImageSheet
          membre={membre}
          kind={feuille}
          language={language}
          deps={deps}
          onClose={() => setFeuille(null)}
          onAnnounce={(texte) => {
            onAnnounce(texte);
            setEtat({ phase: 'idle' });
          }}
          onPreview={previsualiser}
          onFailed={(kind, message) => {
            oublierApercu(kind);
            setEtat({ phase: 'error', message });
          }}
          onSaved={(aJour, kind) => {
            poser(aJour, kind);
            void client.invalidateQueries({ queryKey: ['admin', 'user', membre.id, 'media'] });
            void client.invalidateQueries({ queryKey: ['admin', 'users'] });
          }}
        />
      )}
    </MemberSection>
  );
}

/** La bannière, ou son dégradé quand elle manque — ou quand son adresse ne répond plus. */
function Banniere({ url, language }: { readonly url: string; readonly language: AdminLanguage }) {
  const [echec, setEchec] = useState<string | null>(null);
  const montre = url !== '' && echec !== url;
  return (
    <div className="overflow-hidden rounded-card" data-admin-member-banner={montre ? url : ''} style={entityBannerBox('card')}>
      {montre ? (
        <img
          src={attachmentSrc(url)}
          alt={translateAdmin(language, 'admin.gallery.banner')}
          decoding="async"
          className="block size-full object-cover"
          onError={() => setEchec(url)}
        />
      ) : (
        <span
          aria-hidden="true"
          className="block size-full"
          style={{
            background:
              'linear-gradient(135deg, color-mix(in srgb, var(--color-ios-brand) 30%, transparent), color-mix(in srgb, var(--ios-indigo-300) 20%, transparent))',
          }}
        />
      )}
    </div>
  );
}
