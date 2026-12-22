import { adminEntityOfSection } from '@/lib/admin/admin-trail';
import type { AdminSectionId } from '@/lib/admin/admin-routes';
import { ADMIN_SECTIONS } from '@/lib/admin/sections';
import { ApiError } from '@/lib/api/client';
import { translateAdmin, type AdminLanguage } from '@/lib/i18n-admin-catalog';

import { AdminPageHeader } from './page-header';
import { AdminDeniedInline, AdminEmptyState, AdminErrorState, AdminSkeleton } from './states';

export type AdminFicheStatus = 'pending' | 'denied' | 'missing' | 'failed';

export function adminFicheStatusOf(query: { readonly isPending: boolean; readonly error: unknown }): AdminFicheStatus {
  if (query.isPending) return 'pending';
  const status = query.error instanceof ApiError ? query.error.status : 0;
  if (status === 403) return 'denied';
  if (status === 404) return 'missing';
  return 'failed';
}

const glyphOf = (section: AdminSectionId) => {
  const glyph = ADMIN_SECTIONS.find((candidate) => candidate.id === section)?.glyph;
  return glyph === undefined ? {} : { glyph };
};

export function AdminFicheState({
  language,
  section,
  status,
  notFound,
  loading,
  rows = 4,
  failure,
  onRetry,
}: {
  readonly language: AdminLanguage;
  readonly section: AdminSectionId;
  readonly status: AdminFicheStatus;
  readonly notFound: string;
  readonly loading?: { readonly anchor: string; readonly label: string };
  readonly rows?: number;
  readonly failure?: string;
  readonly onRetry: () => void;
}) {
  const entity = adminEntityOfSection(section);
  const title = translateAdmin(language, entity === null ? `admin.nav.${section}` : `admin.kit.entity.${entity}`);
  return (
    <div className="grid gap-6" data-admin-fiche-state={status}>
      <AdminPageHeader language={language} title={title} place={{ section, fiche: true, object: null }} />
      {status === 'pending' ? (
        <AdminSkeleton rows={rows} language={language} {...(loading === undefined ? {} : loading)} />
      ) : status === 'denied' ? (
        <AdminDeniedInline language={language} />
      ) : status === 'missing' ? (
        <AdminEmptyState {...glyphOf(section)} title={notFound} />
      ) : (
        <AdminErrorState language={language} onRetry={onRetry} {...(failure === undefined ? {} : { message: failure })} />
      )}
    </div>
  );
}
