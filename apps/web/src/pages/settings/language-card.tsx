import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { chooseLanguage } from '../../i18n.ts';
import {
  availableLanguages,
  browserLanguage,
  languageName,
  storedLanguage,
} from '../../lib/language.ts';
import { Select, toast } from '../../ui/index.ts';
import { CardBody, SettingsCard } from './settings-card.tsx';

/**
 * The choice that follows the browser. `*` is the language range that matches any language
 * (RFC 4647), and no catalog can be named so.
 */
const BROWSER = '*';

/**
 * The language of the app in this browser: the browser's own, or one the person picks. Each
 * language is named in its own language, so someone who cannot read the page still finds theirs.
 * A choice applies at once, without a reload, and is kept in this browser only, so it also
 * holds on the sign-in page and on share links. Hidden while English is the only language.
 */
export function LanguageCard() {
  const { t } = useTranslation();
  const [choice, setChoice] = useState(() => storedLanguage() ?? BROWSER);
  const languages = availableLanguages();
  if (languages.length < 2) return null;

  const change = (value: string) => {
    setChoice(value);
    chooseLanguage(value === BROWSER ? null : value).catch(() => {
      // The language on screen is the last choice that loaded, which is the one stored: a pick
      // made while this one was loading may have replaced the choice before this one failed.
      setChoice(storedLanguage() ?? BROWSER);
      toast.error(t('web.language.loadFailed'));
    });
  };

  const browser = browserLanguage();
  return (
    <SettingsCard title={t('web.language.title')} description={t('web.language.description')}>
      <CardBody>
        <div className="max-w-md">
          <Select
            label={t('web.language.title')}
            hideLabel
            value={choice}
            onValueChange={change}
            options={[
              {
                value: BROWSER,
                label: t('web.language.browser', { language: languageName(browser) }),
              },
              ...languages.map((tag) => ({ value: tag, label: languageName(tag), lang: tag })),
            ]}
          />
        </div>
      </CardBody>
    </SettingsCard>
  );
}
