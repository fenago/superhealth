/**
 * Language lines added to AI prompts, so every engine (Gemma on the phone, own Google key, own Anthropic key)
 * answers in the person's language and reads input in any language. Pure: no React Native.
 */
import { aiLanguageName } from '@/lib/languages';

/** For answers: "Answer in Vietnamese…". */
export function answerLanguageLine(lang: string): string {
  const name = aiLanguageName(lang);
  return `The app is set to ${name}. Answer in ${name}, unless the person clearly writes in another language: then answer in theirs. Keep medicine names, numbers, prices, 911 and 988 exactly as written. Keep any JSON keys and fenced block names (chart, flow, compare, prices, range, timeline, actions) in English; translate only the words people read.`;
}

/** For extraction (photos, labels, reports, chats): the input can be in any language. */
export const ANY_INPUT_LANGUAGE =
  'The text or picture may be in any language (English, Spanish, Haitian Creole, Chinese, Vietnamese, Arabic or another). Read it in that language. Keep JSON keys exactly as given, copy names, numbers and units exactly as printed, and do not translate medicine or test names.';
