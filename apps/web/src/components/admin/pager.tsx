import { formatCount } from '@/lib/admin/interpret/numbers';
import { translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';

import { AdminButton } from './button';
import { BRAND, EDGE, INK, INK2, SURFACE } from './tone';

/** 44 px : la cible tactile minimale (WCAG 2.5.5) — le choix de taille de page n'y fait pas exception. */
const FIELD = { minHeight: 44, backgroundColor: SURFACE, border: `1px solid ${EDGE}`, color: INK, outlineColor: BRAND } as const;

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2';

/**
 * **LE PIED D'UNE LISTE PAGINÉE PAR OFFSET** (#7873, repris par le kit en #9463) — l'intervalle
 * servi, la taille de page, Précédents / Suivants. Toutes les listes d'administration sont courtes
 * et paginées par offset : une même pagination pour toutes, jamais la mécanique sans fin du fil.
 * Une liste à taille de page FIXE (un seul choix) ne dessine pas de liste déroulante : un contrôle
 * qui ne change rien n'a pas à être là (#25496).
 */
export function AdminPager({
  language,
  offset,
  limit,
  count,
  total,
  hasMore,
  pageSizes,
  onPage,
}: {
  readonly language: AdminLanguage;
  readonly offset: number;
  readonly limit: number;
  readonly count: number;
  readonly total: number;
  readonly hasMore: boolean;
  readonly pageSizes: readonly number[];
  readonly onPage: (page: { readonly offset?: number; readonly limit?: number }) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-4">
      <p className="text-caption tabular-nums" style={{ color: INK2 }} data-admin-list-range>
        {translateAdmin(language, 'admin.list.range', {
          from: formatCount(count === 0 ? 0 : offset + 1, language),
          to: formatCount(offset + count, language),
          total: formatCount(total, language),
        })}
      </p>
      {/* `flex-wrap` : à 375 px les trois contrôles (taille de page, précédent, suivant) mesuraient
          349 px dans une colonne de 343 px — la page débordait. Ce sont les GROUPES qui passent à la
          ligne (taille de page | la paire) : à 390 px, « Suivants » partait seul sous « Précédents »
          (#25626). La paire tient sur une ligne dès 320 px (241 px) ; plus étroite encore (195 px,
          zoom 200 % d'un téléphone de 390), elle s'empile sur elle-même plutôt que de déborder. */}
      <div className="flex flex-wrap items-center gap-2">
        {pageSizes.length < 2 ? null : (
          <label className="flex items-center gap-2 text-caption" style={{ color: INK2 }}>
            {translateAdmin(language, 'admin.list.pageSize')}
            <select
              value={String(limit)}
              data-admin-page-size
              onChange={(event) => onPage({ limit: Number(event.target.value) })}
              className={`rounded-chip px-2 text-body ${FOCUS}`}
              style={FIELD}
            >
              {pageSizes.map((taille) => (
                <option key={taille} value={String(taille)}>
                  {taille}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="flex flex-wrap items-center gap-2" data-admin-list-pair>
          <AdminButton data={{ 'data-admin-list-prev': '' }} disabled={offset === 0} onClick={() => onPage({ offset: offset - limit })}>
            {translateAdmin(language, 'admin.users.previous')}
          </AdminButton>
          <AdminButton data={{ 'data-admin-list-next': '' }} disabled={!hasMore} onClick={() => onPage({ offset: offset + limit })}>
            {translateAdmin(language, 'admin.users.next')}
          </AdminButton>
        </div>
      </div>
    </div>
  );
}
