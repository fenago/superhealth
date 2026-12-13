/**
 * "About Super Health" (/more/about-app): what the app does, why it matters, and what makes it
 * different. Balanced on purpose (owner request): care and prices first, then "it knows you",
 * talking to it, privacy, working anywhere, the planet, safety. Every claim here must stay true:
 * check docs/privacy.html and src/lib/privacy.ts before changing the privacy lines.
 */
const en = {
  rowTitle: 'About Super Health',
  rowSub: 'What it does, why it matters, and what makes it different',
  title: 'About Super Health',

  heroTitle: 'Health care you can afford, answers you can understand, and information that stays yours.',
  heroBody:
    'Super Health is for anyone without insurance, or with insurance that doesn’t cover enough. It helps you see a doctor, pay less for medicine, get lab tests at a fair cash price, and understand what it all means. Free to use, and no account needed.',

  whyTitle: 'Why it matters',
  whyBody:
    'Millions of people skip a doctor visit, stretch their pills or put off a blood test because they can’t tell what it will cost. Prices are hidden, the words are confusing, and help is spread across dozens of websites. Super Health puts the prices, the next step and a patient explainer in one place, in your pocket, in your language.',

  doctorTitle: 'Talk to a doctor',
  doctorBody:
    'Find low-cost video visits, free and sliding-scale clinics, and urgent care near you, with prices shown up front. Get ready for the visit with your questions and history in one card, and understand what the doctor said afterward.',
  medTitle: 'Pay less for medicine',
  medBody:
    'Type, say or scan a medicine and see lower prices from Cost Plus Drugs, store $4 lists and free discount cards. Generics are often under $15. Snap a receipt to see what you could save in a year. Get refill reminders and checks for medicines that don’t mix.',
  labTitle: 'Affordable lab tests',
  labBody:
    'See fair cash prices for common blood tests and order many without insurance. Upload, paste or photograph your results and get them explained in plain words, with charts that show how you are trending over time.',

  knowsTitle: 'It knows you, and you’re in charge',
  knowsBody:
    'Your profile is the heart of the app. Your medicines, conditions, allergies, lab results and care team shape every answer, so advice fits you instead of “people in general”. It learns as you go, but asks before saving anything. You can see, fix or delete anything it learned, or turn learning off with one switch.',

  talkTitle: 'Talk to it, show it, use it your way',
  talkBody:
    'Ask out loud and hear the answer, or go hands-free. Point the camera at a pill bottle, a bill or a lab report and it reads it for you. Use it in English, Spanish, Haitian Creole and more. Big text, VoiceOver and TalkBack are supported.',

  privateTitle: 'Private by design',
  privateBody:
    'The AI runs on your phone, not in someone else’s cloud. Your questions, your voice, your photos and your health information stay on this phone, stored encrypted. Nothing about your health leaves unless you choose to send it.',
  privatePoints:
    'No account needed. No ads, no tracking, nothing sold.\nWhen the app looks up a price or a doctor, it sends only that name, never who you are or your health history.\nIf you choose a cloud AI with your own key, you see exactly what will be sent and agree first.\n“Erase everything” in More deletes it all from this phone.',

  anywhereTitle: 'Works when you need it',
  anywhereBody:
    'Once the AI is downloaded, it answers without an internet connection: in a clinic basement, on a bus, or when your data plan runs out. Your emergency card, medicine list and reminders are always there. It’s built for iPhone and Android.',

  planetTitle: 'Lighter on the planet',
  planetBody:
    'Because the AI runs on your phone’s own chip, your questions don’t need to be sent to a data center to be answered. That means less energy and cooling water spent on your behalf in big server farms.',

  safeTitle: 'Safe, honest and on your side',
  safeBody:
    'Super Health doesn’t diagnose and doesn’t replace your doctor. It points you to real care. Signs of an emergency go straight to 911, and a crisis goes to the 988 line. It tells you plainly when something needs a doctor soon, and when it doesn’t know.',

  closing: 'One app for your doctor, your medicine and your lab tests, built around you, and kept on your phone.',
  privacyLink: 'Read the full privacy policy',
  aboutUsLink: 'Our founders and how we rate things',
};

const es: Partial<typeof en> = {
  rowTitle: 'Acerca de Super Health',
  rowSub: 'Qué hace, por qué importa y qué la hace diferente',
  title: 'Acerca de Super Health',
  heroTitle: 'Atención médica que puede pagar, respuestas que puede entender e información que sigue siendo suya.',
  heroBody:
    'Super Health es para quien no tiene seguro, o tiene un seguro que no cubre lo suficiente. Le ayuda a ver a un médico, pagar menos por sus medicinas, hacerse análisis a un precio justo en efectivo y entender lo que todo significa. Es gratis y no necesita una cuenta.',
  whyTitle: 'Por qué importa',
  whyBody:
    'Millones de personas dejan de ir al médico, estiran sus pastillas o posponen un análisis de sangre porque no saben cuánto les va a costar. Los precios están escondidos, las palabras confunden y la ayuda está repartida en decenas de sitios web. Super Health reúne los precios, el próximo paso y una explicación paciente en un solo lugar, en su bolsillo y en su idioma.',
  doctorTitle: 'Hable con un médico',
  doctorBody:
    'Encuentre consultas por video de bajo costo, clínicas gratuitas o de pago según ingresos y centros de atención urgente cerca de usted, con los precios a la vista. Prepare la consulta con sus preguntas e historial en una sola tarjeta, y entienda después lo que dijo el médico.',
  medTitle: 'Pague menos por sus medicinas',
  medBody:
    'Escriba, diga o escanee una medicina y vea precios más bajos en Cost Plus Drugs, listas de $4 de las tiendas y tarjetas de descuento gratis. Los genéricos a menudo cuestan menos de $15. Tome una foto del recibo para ver cuánto podría ahorrar en un año. Reciba recordatorios para resurtir y revise qué medicinas no se deben mezclar.',
  labTitle: 'Análisis de laboratorio a buen precio',
  labBody:
    'Vea precios justos en efectivo para análisis de sangre comunes y pida muchos sin seguro. Suba, pegue o tome una foto de sus resultados y reciba una explicación en palabras sencillas, con gráficas que muestran cómo van cambiando.',
  knowsTitle: 'Le conoce, y usted manda',
  knowsBody:
    'Su perfil es el corazón de la app. Sus medicinas, condiciones, alergias, resultados y equipo médico dan forma a cada respuesta, para que el consejo sea para usted y no para “la gente en general”. Aprende con el uso, pero pregunta antes de guardar algo. Puede ver, corregir o borrar lo que aprendió, o apagar el aprendizaje con un solo botón.',
  talkTitle: 'Háblele, muéstrele, úsela a su manera',
  talkBody:
    'Pregunte en voz alta y escuche la respuesta, o úsela sin manos. Apunte la cámara a un frasco de pastillas, una factura o un resultado de laboratorio y ella lo lee por usted. Úsela en español, inglés, criollo haitiano y más. Funciona con letra grande, VoiceOver y TalkBack.',
  privateTitle: 'Privada desde el diseño',
  privateBody:
    'La IA funciona en su teléfono, no en la nube de otra persona. Sus preguntas, su voz, sus fotos y su información de salud se quedan en este teléfono, guardadas con cifrado. Nada sobre su salud sale a menos que usted decida enviarlo.',
  privatePoints:
    'No necesita cuenta. Sin anuncios, sin rastreo, no vendemos nada.\nCuando la app busca un precio o un médico, envía solo ese nombre, nunca quién es usted ni su historial.\nSi elige una IA en la nube con su propia clave, verá exactamente qué se enviará y lo aceptará primero.\n“Borrar todo” en Más lo elimina todo de este teléfono.',
  anywhereTitle: 'Funciona cuando la necesita',
  anywhereBody:
    'Una vez descargada la IA, responde sin internet: en el sótano de una clínica, en el autobús o cuando se le acaban los datos. Su tarjeta de emergencia, su lista de medicinas y sus recordatorios siempre están ahí. Funciona en iPhone y Android.',
  planetTitle: 'Más ligera para el planeta',
  planetBody:
    'Como la IA funciona con el propio chip de su teléfono, sus preguntas no tienen que viajar a un centro de datos para ser respondidas. Eso significa menos energía y menos agua de enfriamiento gastadas por usted en grandes centros de servidores.',
  safeTitle: 'Segura, honesta y de su lado',
  safeBody:
    'Super Health no da diagnósticos ni reemplaza a su médico. Le lleva a atención real. Las señales de emergencia van directo al 911, y una crisis va a la línea 988. Le dice claramente cuándo algo necesita un médico pronto, y cuándo no sabe.',
  closing: 'Una sola app para su médico, sus medicinas y sus análisis, hecha para usted y guardada en su teléfono.',
  privacyLink: 'Leer la política de privacidad completa',
  aboutUsLink: 'Nuestros fundadores y cómo calificamos',
};

const ht: Partial<typeof en> = {
  rowTitle: 'Konsènan Super Health',
  rowSub: 'Sa li fè, poukisa li enpòtan, ak sa ki fè l diferan',
  title: 'Konsènan Super Health',
  heroTitle: 'Swen sante ou ka peye, repons ou ka konprann, ak enfòmasyon ki rete pou ou.',
  heroBody:
    'Super Health se pou nenpòt moun ki pa gen asirans, oswa ki gen yon asirans ki pa kouvri ase. Li ede w wè yon doktè, peye mwens pou medikaman, fè tès laboratwa a yon pri lajan kach ki jis, epi konprann sa tout sa vle di. Li gratis, epi ou pa bezwen kont.',
  whyTitle: 'Poukisa sa enpòtan',
  whyBody:
    'Plizyè milyon moun sote vizit doktè, fè grenn yo dire pi lontan, oswa ranvwaye yon tès san paske yo pa konnen konbyen sa ap koute. Pri yo kache, mo yo konfizyon, epi èd la gaye sou plizyè douzèn sit entènèt. Super Health mete pri yo, pwochen etap la ak yon esplikasyon pasyan nan yon sèl kote, nan pòch ou, nan lang ou.',
  doctorTitle: 'Pale ak yon doktè',
  doctorBody:
    'Jwenn vizit videyo ki pa chè, klinik gratis oswa ki chaje dapre revni, ak swen ijan toupre w, avèk pri yo devan je w. Prepare vizit la ak kesyon w ak istwa w nan yon sèl kat, epi konprann sa doktè a te di apre.',
  medTitle: 'Peye mwens pou medikaman',
  medBody:
    'Tape, di oswa eskane yon medikaman epi wè pri ki pi ba nan Cost Plus Drugs, lis $4 magazen yo ak kat rabè gratis. Jenerik yo souvan koute mwens pase $15. Pran foto resi a pou w wè konbyen ou ta ka ekonomize nan yon ane. Resevwa rapèl pou renouvle epi verifye ki medikaman ki pa dwe melanje.',
  labTitle: 'Tès laboratwa ki pa chè',
  labBody:
    'Wè pri lajan kach ki jis pou tès san komen yo, epi kòmande anpil san asirans. Mete, kole oswa pran foto rezilta w yo epi jwenn yon esplikasyon ak mo senp, avèk grafik ki montre kijan yo ap chanje.',
  knowsTitle: 'Li konnen w, epi se ou ki kòmande',
  knowsBody:
    'Pwofil ou se kè aplikasyon an. Medikaman w, kondisyon w, alèji w, rezilta w ak ekip swen w fòme chak repons, pou konsèy la fèt pou ou, pa pou “moun an jeneral”. Li aprann pandan w ap sèvi avè l, men li mande w anvan li sove anyen. Ou ka wè, korije oswa efase sa li aprann, oswa fèmen aprantisaj la ak yon sèl bouton.',
  talkTitle: 'Pale avè l, montre l, sèvi avè l jan w vle',
  talkBody:
    'Poze kesyon w byen fò epi tande repons lan, oswa sèvi avè l san men. Vize kamera a sou yon boutèy grenn, yon bòdwo oswa yon rezilta laboratwa epi li li l pou ou. Sèvi avè l an kreyòl ayisyen, angle, panyòl ak lòt lang. Li mache ak gwo lèt, VoiceOver ak TalkBack.',
  privateTitle: 'Prive depi nan konsepsyon',
  privateBody:
    'AI a mache sou telefòn ou, pa nan nwaj lòt moun. Kesyon w, vwa w, foto w ak enfòmasyon sante w rete sou telefòn sa a, sere ak chifreman. Anyen sou sante w pa soti sof si ou chwazi voye l.',
  privatePoints:
    'Ou pa bezwen kont. Pa gen piblisite, pa gen swivi, nou pa vann anyen.\nLè aplikasyon an chèche yon pri oswa yon doktè, li voye sèlman non sa a, pa janm kiyès ou ye ni istwa sante w.\nSi ou chwazi yon AI nan nwaj ak pwòp kle w, ou wè egzakteman sa ki pral voye epi ou dakò anvan.\n“Efase tout” nan Plis efase tout bagay sou telefòn sa a.',
  anywhereTitle: 'Li la lè ou bezwen l',
  anywhereBody:
    'Lè AI a fin telechaje, li reponn san entènèt: nan sousòl yon klinik, nan bis, oswa lè done w fini. Kat ijans ou, lis medikaman w ak rapèl ou toujou la. Li mache sou iPhone ak Android.',
  planetTitle: 'Pi lejè pou planèt la',
  planetBody:
    'Paske AI a mache sou pwòp chip telefòn ou, kesyon w pa bezwen ale nan yon sant done pou jwenn repons. Sa vle di mwens enèji ak mwens dlo pou refwadi gaspiye pou ou nan gwo sant sèvè.',
  safeTitle: 'San danje, onèt, epi bò kote w',
  safeBody:
    'Super Health pa fè dyagnostik epi li pa ranplase doktè w. Li mennen w bay swen tout bon. Siy ijans ale dirèk nan 911, epi yon kriz ale nan liy 988 la. Li di w klè lè yon bagay bezwen yon doktè byento, ak lè li pa konnen.',
  closing: 'Yon sèl aplikasyon pou doktè w, medikaman w ak tès laboratwa w, fèt pou ou, epi sere sou telefòn ou.',
  privacyLink: 'Li tout règleman konfidansyalite a',
  aboutUsLink: 'Fondatè nou yo ak kijan nou evalye bagay',
};

export default { en, es, ht };
