import { createContext } from "react";

/**
 * The language context, on its own so '@/i18n' (translate, useT) never imports React Native and
 * scripts (bun) can use translate(). The provider is LanguageProvider in src/lib/i18n.tsx.
 */
export type LangCtx = {
  lang: string;
  /** Switch language. Resolves true when the layout direction must change (show the restart prompt). */
  setLang: (l: string) => Promise<boolean>;
  /** True when the person picked a language; false while following the phone. */
  chosen: boolean;
};
export const LangContext = createContext<LangCtx>({
  lang: "en",
  setLang: async () => false,
  chosen: false,
});
