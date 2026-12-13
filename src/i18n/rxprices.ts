/**
 * Bundled medicine prices, fair price, shortages and same-family medicines (build 30, rows 1-5 and 7):
 * components/rx-prices.tsx. es/ht need native-speaker review.
 */
const en = {
  costPlusLine: 'Cost Plus Drugs: {price} for {qty} pills, mailed',
  costPlusPack: 'Cost Plus Drugs: {price} for {pack}, mailed',
  costPlusFrom: 'Cost Plus Drugs: from {price} for {qty} pills, mailed. Add your strength for the exact price.',
  costPlusChecked: 'Includes their {fee} fee and {ship} shipping. Their price list, checked {date}.',
  costPlusOut: 'Out of stock at Cost Plus right now.',
  costPlusOpen: 'Open Cost Plus Drugs',

  fairTitle: 'Is this a fair price?',
  fairCharged: 'You paid',
  fairRange: 'Fair cash price',
  fairPays: 'What pharmacies pay',
  fairCostPlus: 'Cost Plus Drugs (mailed)',
  fairHigh: 'You paid {charged}. Pharmacies pay about {pays} for {qty} pills. A fair cash price is {low} to {high}.',
  fairOk: '{charged} is a fair price. Pharmacies pay about {pays} for {qty} pills.',
  fairInfo: 'Pharmacies pay about {pays} for {qty} pills. A fair cash price is {low} to {high}.',
  fairSource: 'What pharmacies pay: CMS NADAC, week of {date}. Fair price is that cost plus 15% and $5, up to plus 50% and $12. An estimate, not a quote.',

  shortageTitle: 'In short supply',
  shortageBody: 'The FDA lists {name} as in short supply. Ask your pharmacist early about your next refill.',
  shortageSome: 'Some makers or strengths are still available.',
  shortageSource: 'FDA drug shortage list, updated {date}.',
  shortageLabel: 'Warning: {name} is on the FDA shortage list.',

  familyBtn: 'Cheaper medicines in the same family',
  familyHide: 'Hide same-family medicines',
  familyTitle: 'Same family: {family}',
  familyIntro: 'These medicines work in a similar way. Ask your doctor if one of them could work for you. Don’t switch or stop a medicine on your own.',
  familyRow: '{name}: from {price} for 30 pills',
  familyYours: 'yours',
  familyLess: 'costs less',
  familyNone: 'We couldn’t find a family for this medicine.',
  familyOffline: 'Couldn’t check right now. Try again when you’re online.',
  familySource: 'Family from RxClass (U.S. National Library of Medicine). Prices from Cost Plus Drugs, checked {date}.',

  compareMore: 'Compare more prices',
  compareMoreNote: 'These sites set their own prices. They are not Super Health’s prices. Only the medicine name goes in the link.',
  linkCostco: 'Costco Pharmacy',
  costcoNote: 'Costco opens its pharmacy price page. Search for your medicine there.',
  offline: 'Works offline: prices are saved on your phone.',
};

const es: Partial<Record<keyof typeof en, string>> = {
  costPlusLine: 'Cost Plus Drugs: {price} por {qty} pastillas, por correo',
  costPlusPack: 'Cost Plus Drugs: {price} por {pack}, por correo',
  costPlusFrom: 'Cost Plus Drugs: desde {price} por {qty} pastillas, por correo. Agregue su dosis para ver el precio exacto.',
  costPlusChecked: 'Incluye su cargo de {fee} y {ship} de envío. Su lista de precios, revisada el {date}.',
  costPlusOut: 'Agotado en Cost Plus por ahora.',
  costPlusOpen: 'Abrir Cost Plus Drugs',

  fairTitle: '¿Es un precio justo?',
  fairCharged: 'Usted pagó',
  fairRange: 'Precio justo en efectivo',
  fairPays: 'Lo que pagan las farmacias',
  fairCostPlus: 'Cost Plus Drugs (por correo)',
  fairHigh: 'Usted pagó {charged}. Las farmacias pagan unos {pays} por {qty} pastillas. Un precio justo en efectivo es de {low} a {high}.',
  fairOk: '{charged} es un precio justo. Las farmacias pagan unos {pays} por {qty} pastillas.',
  fairInfo: 'Las farmacias pagan unos {pays} por {qty} pastillas. Un precio justo en efectivo es de {low} a {high}.',
  fairSource: 'Lo que pagan las farmacias: NADAC de CMS, semana del {date}. Precio justo es ese costo más 15% y $5, hasta más 50% y $12. Es un cálculo, no una cotización.',

  shortageTitle: 'Hay escasez',
  shortageBody: 'La FDA dice que hay escasez de {name}. Pregunte pronto a su farmacéutico por su próximo resurtido.',
  shortageSome: 'Algunos fabricantes o dosis todavía están disponibles.',
  shortageSource: 'Lista de escasez de medicamentos de la FDA, actualizada el {date}.',
  shortageLabel: 'Aviso: {name} está en la lista de escasez de la FDA.',

  familyBtn: 'Medicinas más baratas de la misma familia',
  familyHide: 'Ocultar medicinas de la misma familia',
  familyTitle: 'Misma familia: {family}',
  familyIntro: 'Estas medicinas funcionan de forma parecida. Pregunte a su médico si alguna podría servirle. No cambie ni deje una medicina por su cuenta.',
  familyRow: '{name}: desde {price} por 30 pastillas',
  familyYours: 'la suya',
  familyLess: 'cuesta menos',
  familyNone: 'No encontramos una familia para esta medicina.',
  familyOffline: 'No se pudo revisar ahora. Inténtelo cuando tenga internet.',
  familySource: 'Familia según RxClass (Biblioteca Nacional de Medicina de EE. UU.). Precios de Cost Plus Drugs, revisados el {date}.',

  compareMore: 'Comparar más precios',
  compareMoreNote: 'Estos sitios ponen sus propios precios. No son precios de Super Health. Solo el nombre de la medicina va en el enlace.',
  linkCostco: 'Farmacia de Costco',
  costcoNote: 'Costco abre su página de precios de farmacia. Busque su medicina allí.',
  offline: 'Funciona sin internet: los precios están guardados en su teléfono.',
};

const ht: Partial<Record<keyof typeof en, string>> = {
  costPlusLine: 'Cost Plus Drugs: {price} pou {qty} grenn, pa lapòs',
  costPlusPack: 'Cost Plus Drugs: {price} pou {pack}, pa lapòs',
  costPlusFrom: 'Cost Plus Drugs: apati {price} pou {qty} grenn, pa lapòs. Mete dòz ou pou wè pri egzak la.',
  costPlusChecked: 'Sa gen ladan frè {fee} yo ak {ship} pou voye l. Lis pri yo, tcheke {date}.',
  costPlusOut: 'Pa genyen l nan Cost Plus kounye a.',
  costPlusOpen: 'Louvri Cost Plus Drugs',

  fairTitle: 'Èske se yon pri jis?',
  fairCharged: 'Ou te peye',
  fairRange: 'Pri jis an kach',
  fairPays: 'Sa famasi yo peye',
  fairCostPlus: 'Cost Plus Drugs (pa lapòs)',
  fairHigh: 'Ou te peye {charged}. Famasi yo peye anviwon {pays} pou {qty} grenn. Yon pri jis an kach se {low} rive {high}.',
  fairOk: '{charged} se yon pri jis. Famasi yo peye anviwon {pays} pou {qty} grenn.',
  fairInfo: 'Famasi yo peye anviwon {pays} pou {qty} grenn. Yon pri jis an kach se {low} rive {high}.',
  fairSource: 'Sa famasi yo peye: NADAC CMS, semèn {date}. Pri jis la se kou sa a plis 15% ak $5, rive plis 50% ak $12. Se yon estimasyon, se pa yon pri fiks.',

  shortageTitle: 'Li ra kounye a',
  shortageBody: 'FDA di {name} ra kounye a. Mande famasyen w bonè pou pwochen ranpli ou.',
  shortageSome: 'Gen kèk fabrikan oswa dòz ki toujou disponib.',
  shortageSource: 'Lis medikaman ki ra FDA, mete ajou {date}.',
  shortageLabel: 'Atansyon: {name} sou lis medikaman ki ra FDA.',

  familyBtn: 'Medikaman ki pi bon mache nan menm fanmi an',
  familyHide: 'Kache medikaman menm fanmi yo',
  familyTitle: 'Menm fanmi: {family}',
  familyIntro: 'Medikaman sa yo travay menm jan. Mande doktè w si youn ladan yo ta ka mache pou ou. Pa chanje ni sispann yon medikaman poukont ou.',
  familyRow: '{name}: apati {price} pou 30 grenn',
  familyYours: 'pa w',
  familyLess: 'koute mwens',
  familyNone: 'Nou pa jwenn yon fanmi pou medikaman sa a.',
  familyOffline: 'Nou pa ka tcheke kounye a. Eseye ankò lè w gen entènèt.',
  familySource: 'Fanmi an soti nan RxClass (Bibliyotèk Nasyonal Medsin Etazini). Pri yo soti nan Cost Plus Drugs, tcheke {date}.',

  compareMore: 'Konpare plis pri',
  compareMoreNote: 'Sit sa yo mete pwòp pri pa yo. Se pa pri Super Health. Se sèlman non medikaman an ki ale nan lyen an.',
  linkCostco: 'Famasi Costco',
  costcoNote: 'Costco ap louvri paj pri famasi li. Chèche medikaman w la.',
  offline: 'Li mache san entènèt: pri yo anrejistre sou telefòn ou.',
};

export default { en, es, ht };
