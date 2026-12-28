import '@/styles/kit-translation-sheet.css';
import { useDeferredValue, useId, useMemo, useState, type ReactNode } from 'react';

import type { TranslationSheet, TranslationSheetRow } from '@meeshy/shared/utils/translation-sheet';
import type { TranslationEngineRefusal } from '@meeshy/shared/utils/translation-engine';
import type { TranslationFailureCode, TranslationStageKind } from '@meeshy/shared/types/translation-request';

import { MeeshyAnchoredSheet, type MeeshyAnchoredSheetProps } from './meeshy-anchored-sheet';
import { MeeshyField } from './meeshy-field';
import { MeeshyNote } from './meeshy-note';
import { MeeshyProgressRing } from './meeshy-progress-ring';
import { MeeshySkeleton } from './meeshy-skeleton';
import { MeeshyToggleRow } from './meeshy-toggle-row';

/** Les phrases, dans la langue de l'interface : le kit n'en écrit aucune. */
export type MeeshyTranslationSheetWords = {
  readonly title: string;
  readonly close: string;
  readonly original: string;
  readonly available: string;
  readonly running: string;
  readonly others: string;
  readonly allLanguages: string;
  readonly search: string;
  readonly clearSearch: string;
  readonly noResult: string;
  readonly retry: string;
  readonly retryIn: (language: string) => string;
  readonly translateInto: (language: string) => string;
  readonly partial: string;
  readonly alwaysTranslateConversation: string;
  readonly translateAutomaticallyInto: (language: string) => string;
  readonly loading: string;
  readonly transcribe: string;
  readonly correctSpokenLanguage: string;
  readonly report: string;
  readonly progress: (percent: number) => string;
  readonly stage: Readonly<Record<TranslationStageKind, string>>;
  readonly failure: (code: TranslationFailureCode | null) => string;
  readonly refusal: Readonly<Record<TranslationEngineRefusal, string>>;
  readonly privacy: Readonly<Record<'on-device' | 'meeshy-server', string>>;
};

export type MeeshyTranslationSheetContentProps = {
  /** `null` : la feuille est ouverte, ses langues arrivent. */
  readonly sheet: TranslationSheet | null;
  readonly words: MeeshyTranslationSheetWords;
  readonly languageName: (code: string) => string;
  /** Montrer une version déjà là ; `null` = l'original. */
  readonly onDisplay: (language: string | null) => void;
  /** Demander une langue qui manque, ou redemander celle qui a échoué. */
  readonly onRequest: (language: string) => void;
  /** Bascule la rangée de réglage. Sans hôte pour l'écrire, la rangée ne paraît pas. */
  readonly onSettingChange?: (() => void) | undefined;
  /** L'écriture ne partirait pas : l'interrupteur dit son état et ne répond pas. */
  readonly isSettingDisabled?: boolean | undefined;
  readonly onTranscribe?: (() => void) | undefined;
  readonly onCorrectSpokenLanguage?: (() => void) | undefined;
  readonly onReport?: (() => void) | undefined;
  /** Le ton des composants posés dans la feuille ; `deep` sur une surface sombre. */
  readonly tone?: 'theme' | 'deep' | undefined;
};

export type MeeshyTranslationSheetProps = MeeshyTranslationSheetContentProps &
  Pick<MeeshyAnchoredSheetProps, 'open' | 'onDismiss' | 'surface' | 'restoreFocusTo' | 'backEntry' | 'footprintHost' | 'onFootprintChange'>;

/** La recherche ignore la casse et les accents : « francais » trouve « français ». */
const folded = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();

const CHECK = (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m3.5 8.5 3 3 6-7" />
  </svg>
);

const Section = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="kit-translate__heading">
        {title}
      </h3>
      <ul className="kit-translate__list">{children}</ul>
    </section>
  );
};

type RowProps = Pick<MeeshyTranslationSheetContentProps, 'words' | 'languageName' | 'onDisplay' | 'onRequest' | 'tone'> & { readonly row: TranslationSheetRow };

const Row = ({ row, words, languageName, onDisplay, onRequest, tone }: RowProps) => {
  const name = row.language === '' ? words.original : languageName(row.language);
  const probe = { 'data-translation-row': row.state, 'data-language': row.language };
  const title = (
    <span className="kit-translate__name">
      {name}
    </span>
  );

  if (row.state === 'running') {
    const stage = words.stage[row.stage ?? 'text'];
    const percent = row.progress === null ? null : Math.round(row.progress * 100);
    return (
      <li className="kit-translate__row" {...probe}>
        <span className="kit-translate__texts">
          {title}
          <span className="kit-translate__detail">{percent === null ? stage : `${stage} · ${words.progress(percent)}`}</span>
        </span>
        <MeeshyProgressRing progress={row.progress} label={`${name}, ${stage}`} diameter={24} busyText={stage} tone={tone} />
      </li>
    );
  }

  if (row.state === 'failed') {
    return (
      <li className="kit-translate__row" {...probe}>
        <span className="kit-translate__texts">
          {title}
          <span className="kit-translate__detail" data-tone="error">
            {words.failure(row.failure)}
          </span>
        </span>
        {row.canRetry ? <Retry name={name} words={words} onPress={() => onRequest(row.language)} /> : null}
      </li>
    );
  }

  const isOffer = row.state === 'offered';
  return (
    <li className="kit-translate__row" {...probe}>
      <button
        type="button"
        className="kit-translate__choice"
        {...(row.isDisplayed ? { 'aria-current': 'true' } : {})}
        {...(isOffer ? { 'aria-label': words.translateInto(name) } : {})}
        onClick={() => (isOffer ? onRequest(row.language) : onDisplay(row.state === 'original' ? null : row.language))}
      >
        <span className="kit-translate__texts">
          {title}
          {row.failure === null ? null : <span className="kit-translate__detail">{words.partial}</span>}
        </span>
        {row.isDisplayed ? <span className="kit-translate__check">{CHECK}</span> : null}
      </button>
      {row.canRetry ? <Retry name={name} words={words} onPress={() => onRequest(row.language)} /> : null}
    </li>
  );
};

const Retry = ({ name, words, onPress }: { readonly name: string; readonly words: MeeshyTranslationSheetWords; readonly onPress: () => void }) => (
  <button type="button" className="kit-translate__retry" data-translation-retry="" aria-label={words.retryIn(name)} onClick={onPress}>
    {words.retry}
  </button>
);

/**
 * LA FEUILLE DE TRADUCTION, SANS SA FENÊTRE (K58, #26313) — la même pour un texte, un vocal, un post, un
 * commentaire et une story. Elle ne décide rien : la loi partagée (`resolveTranslationSheet`) dit les
 * rangées et leurs gestes, l'hôte dit les noms et les phrases.
 */
export function MeeshyTranslationSheetContent({ sheet, words, languageName, onDisplay, onRequest, onSettingChange, isSettingDisabled, onTranscribe, onCorrectSpokenLanguage, onReport, tone = 'theme' }: MeeshyTranslationSheetContentProps) {
  const [search, setSearch] = useState('');
  const needle = folded(useDeferredValue(search).trim());
  const others = sheet?.others;
  const found = useMemo(
    () => (needle === '' ? (others ?? []) : (others ?? []).filter((row) => folded(languageName(row.language)).includes(needle) || row.language.toLowerCase() === needle)),
    [needle, others, languageName],
  );

  if (sheet === null) {
    return (
      <div className="kit-translate" role="status" aria-label={words.loading}>
        {[0.35, 0.7, 0.55].map((widthRatio) => (
          <MeeshySkeleton key={widthRatio} shape={{ kind: 'line', widthRatio }} />
        ))}
      </div>
    );
  }

  const gestures = { words, languageName, onDisplay, onRequest, tone };
  const rows = (list: readonly TranslationSheetRow[]) => list.map((row) => <Row key={row.language} row={row} {...gestures} />);
  const canTranscribe = sheet.canTranscribe && onTranscribe !== undefined;
  return (
    <div className="kit-translate">
      {sheet.setting === null || onSettingChange === undefined ? null : (
        <MeeshyToggleRow
          className="kit-translate__setting"
          title={sheet.setting.scope === 'conversation' ? words.alwaysTranslateConversation : words.translateAutomaticallyInto(languageName(sheet.setting.language))}
          accessory={{ type: 'toggle', isOn: sheet.setting.isOn }}
          tone={tone}
          disabled={isSettingDisabled}
          data={{ 'data-translation-setting': sheet.setting.scope }}
          onAction={onSettingChange}
        />
      )}
      {sheet.original === null ? null : (
        <Section title={words.original}>
          <Row row={sheet.original} {...gestures} />
          {canTranscribe ? (
            <li className="kit-translate__row">
              <button type="button" className="kit-translate__choice kit-translate__verb" data-translation-transcribe="" onClick={onTranscribe}>
                {words.transcribe}
              </button>
            </li>
          ) : null}
          {onCorrectSpokenLanguage === undefined ? null : (
            <li className="kit-translate__row">
              <button type="button" className="kit-translate__choice kit-translate__verb" data-translation-spoken="" onClick={onCorrectSpokenLanguage}>
                {words.correctSpokenLanguage}
              </button>
            </li>
          )}
        </Section>
      )}
      {sheet.available.length === 0 ? null : <Section title={words.available}>{rows(sheet.available)}</Section>}
      {sheet.running.length === 0 ? null : <Section title={words.running}>{rows(sheet.running)}</Section>}
      {sheet.suggested.length === 0 ? null : <Section title={words.others}>{rows(sheet.suggested)}</Section>}
      {sheet.refusal === null ? null : (
        <div data-translation-refusal={sheet.refusal}>
          <MeeshyNote text={words.refusal[sheet.refusal]} kind={sheet.refusal === 'offline' ? 'neutral' : 'security'} size="compact" />
        </div>
      )}
      {sheet.privacy === null ? null : (
        <div data-translation-privacy={sheet.privacy}>
          <MeeshyNote text={words.privacy[sheet.privacy]} kind="security" size="compact" />
        </div>
      )}
      {sheet.canReport && onReport !== undefined ? (
        <button type="button" className="kit-translate__choice kit-translate__verb" data-translation-report="" onClick={onReport}>
          {words.report}
        </button>
      ) : null}
      {sheet.others.length === 0 ? null : (
        <>
          <div>
            <MeeshyField label={words.search} prompt={words.search} text={search} onChange={setSearch} input="search" tone={tone} words={{ clear: words.clearSearch, busy: words.loading, limitReached: '', spokenCount: () => '' }} />
          </div>
          <Section title={words.allLanguages}>{rows(found)}</Section>
          {found.length === 0 ? (
            <p className="kit-translate__empty" role="status">
              {words.noResult}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

export function MeeshyTranslationSheet({ open, onDismiss, surface = 'theme', restoreFocusTo, backEntry, footprintHost, onFootprintChange, ...content }: MeeshyTranslationSheetProps) {
  return (
    <MeeshyAnchoredSheet
      title={content.words.title}
      closeLabel={content.words.close}
      open={open}
      onDismiss={onDismiss}
      surface={surface}
      maxWidth={560}
      restoreFocusTo={restoreFocusTo}
      backEntry={backEntry}
      footprintHost={footprintHost}
      onFootprintChange={onFootprintChange}
      data={{ 'data-translation-sheet': '' }}
    >
      <MeeshyTranslationSheetContent {...content} tone={surface === 'dark' ? 'deep' : 'theme'} />
    </MeeshyAnchoredSheet>
  );
}
