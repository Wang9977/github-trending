import type { Locale } from "../shared/locale";
import { isLocale, translator } from "../shared/locale";

export type LocaleControl = { locale: Locale; onLocaleChange: (locale: Locale) => void };

export default function LocaleSwitch({ locale, onLocaleChange }: LocaleControl) {
  return <select className="locale-switch" aria-label={translator(locale)("界面语言", "Interface language")} value={locale}
    onChange={(event) => { if (isLocale(event.target.value)) onLocaleChange(event.target.value); }}>
    <option value="zh-CN" lang="zh-CN">简体中文</option>
    <option value="en" lang="en">English</option>
  </select>;
}
