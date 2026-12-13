/**
 * App chrome strings shared by many screens (tabs, titles, search). English is the source of truth:
 * add a key to `en` first. `es` and `ht` are typed from `en`, so a key that isn't in `en` fails `tsc`,
 * and a missing translation falls back to English at runtime. Keep this file free of imports so
 * scripts/i18n-coverage.mjs can read it.
 */
const en = {
  home: 'Home',
  myList: 'My list',
  guide: 'Guide',
  myHealth: 'My health',
  learn: 'Learn',
  chat: 'Chat',
  fullList: 'Full list',
  more: 'More',
  search: 'Search',
  buildMyList: 'Build my list',
  language: 'Language',
  emergency: 'Emergency',
  call911: 'Call 911',
  crisis: 'Mental health crisis',
  call988: 'Call or text 988',
  browse: 'Browse the guide',
  notTranslated: '',
  channelReminders: 'Reminders and refills',
};

const es: Partial<typeof en> = {
  home: 'Inicio',
  myList: 'Mi lista',
  guide: 'Guía',
  myHealth: 'Mi salud',
  learn: 'Aprender',
  chat: 'Chat',
  fullList: 'Lista completa',
  more: 'Más',
  search: 'Buscar',
  buildMyList: 'Crear mi lista',
  language: 'Idioma',
  emergency: 'Emergencia',
  call911: 'Llamar al 911',
  crisis: 'Crisis de salud mental',
  call988: 'Llamar o textear al 988',
  browse: 'Explorar la guía',
  notTranslated: 'Esta parte todavía está en inglés. La estamos traduciendo.',
  channelReminders: 'Recordatorios y resurtidos',
};

const ht: Partial<typeof en> = {
  home: 'Akèy',
  myList: 'Lis mwen',
  guide: 'Gid',
  myHealth: 'Sante mwen',
  learn: 'Aprann',
  chat: 'Chat',
  fullList: 'Lis konplè',
  more: 'Plis',
  search: 'Chèche',
  buildMyList: 'Fè lis mwen',
  language: 'Lang',
  emergency: 'Ijans',
  call911: 'Rele 911',
  crisis: 'Kriz sante mantal',
  call988: 'Rele oswa tekste 988',
  browse: 'Gade gid la',
  notTranslated: 'Pati sa a toujou an angle. N ap tradui l.',
  channelReminders: 'Rapèl ak renouvèlman',
};

export default { en, es, ht };
