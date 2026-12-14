/**
 * For veterans who use the VA (tools/va.tsx, lib/va.ts), plus the VA lines on the medicine, labs and
 * emergency screens. Facts were checked on VA.gov and veteranscrisisline.net on 2026-12-14.
 * es/ht need native-speaker review.
 */
const en = {
  title: 'For veterans (VA)',
  intro: 'If you get care from the VA, it is often the cheapest way to get medicine, lab tests and urgent care. Here is how to use it.',
  switchLabel: 'I get care from the VA',
  switchOn: 'Saved. Super Health will show your VA options first.',
  switchOff: 'Turn this on to see VA options on the medicine, lab and emergency screens.',

  recordsH: 'Get your VA records',
  records1: 'Sign in on VA.gov and open your medical records. You can see, print and download lab results, vaccines, allergies and care notes.',
  records2: 'Look for “Download your medical records reports.” A Blue Button report can be saved as a PDF or a text file.',
  records3: 'On iPhone, the Health app can link to your VA records. It is not in every area.',
  records4: 'Need copies another way? Ask the Release of Information office at your VA.',
  recordsAdd: 'Add them to Super Health',
  recordsFile: 'Add a FHIR or Blue Button file',
  recordsOpen: 'Open my records on VA.gov',

  medsH: 'Medicines through the VA',
  meds1: 'A 30-day supply costs {low} to {high} for most medicines. Some cost nothing.',
  meds2: 'A 90-day supply costs {low90} to {high90}.',
  meds3: 'You never pay more than {cap} a year in medicine copays.',
  meds4: 'Refill in the VA: Health & Benefits app or on VA.gov. Most refills come to your home by mail.',
  medsRefill: 'Refill on VA.gov',
  medsApp: 'Get the VA app',
  medsCompare: 'Compare cash prices',

  urgentH: 'Urgent care and community care',
  urgent1: 'For a minor illness or injury, you can go to an urgent care in the VA network. Ask the staff first. If it is not in the network, you may have to pay the whole bill.',
  urgent2: 'Priority groups 1 to 5: your first {free} visits each year are free, then {copay} a visit. Groups 7 and 8 pay {copay} a visit.',
  urgent3: 'You need to be enrolled and have had VA care in the last 2 years.',
  urgent4: 'Other care outside the VA (community care) usually needs VA approval first. Ask your VA care team.',
  urgent5: 'In an emergency, call 911 or go to the nearest emergency room. Tell the VA within {hours} hours.',
  urgentRules: 'VA urgent care rules',
  urgentWhere: 'Where to go now',

  labsH: 'Lab tests through the VA',
  labs1: 'Ask your VA care team first. They can order your labs, and the VA lists lab tests as having no copay.',
  labs2: 'Cash labs are the backup, for a test you need fast or one the VA won’t order.',
  labsCash: 'See cash lab prices',

  crisisH: 'Veterans Crisis Line',
  crisis1: 'Free and private, day and night. You don’t need to be enrolled in VA care.',
  crisisCall: 'Call 988, then press 1',
  crisisCallHint: 'Calls 988. When it answers, press 1 for the Veterans Crisis Line.',
  crisisText: 'Text 838255',
  crisisChat: 'Chat online',

  checked: 'From VA.gov and the Veterans Crisis Line, checked {date}. Copays can change each January.',
  notVA: 'Super Health is not part of the VA.',

  medNote: 'With VA coverage, a 30-day supply is usually {low} to {high} by mail from the VA.',
  medNoteLink: 'VA options',
  labNote: 'Your VA care team can order labs, and VA lab tests have no copay.',
  labNoteLink: 'Labs through the VA',
  sheetRow: 'Veterans Crisis Line',
  sheetRowSub: 'Call 988, then press 1. Or text 838255.',
};

const es: Partial<Record<keyof typeof en, string>> = {
  title: 'Para veteranos (VA)',
  intro: 'Si recibe atención del VA, muchas veces es la forma más barata de conseguir medicinas, análisis y atención urgente. Así se usa.',
  switchLabel: 'Recibo atención del VA',
  switchOn: 'Guardado. Super Health le mostrará primero sus opciones del VA.',
  switchOff: 'Actívelo para ver opciones del VA en las pantallas de medicinas, análisis y emergencias.',

  recordsH: 'Obtenga sus expedientes del VA',
  records1: 'Inicie sesión en VA.gov y abra sus expedientes médicos. Puede ver, imprimir y descargar resultados de análisis, vacunas, alergias y notas de atención.',
  records2: 'Busque “Download your medical records reports”. Un informe Blue Button se puede guardar como PDF o como archivo de texto.',
  records3: 'En iPhone, la app Salud puede conectarse a sus expedientes del VA. No está en todas las zonas.',
  records4: '¿Necesita copias de otra forma? Pídalas a la oficina de Release of Information de su VA.',
  recordsAdd: 'Agregarlos a Super Health',
  recordsFile: 'Agregar archivo FHIR o Blue Button',
  recordsOpen: 'Abrir mis expedientes en VA.gov',

  medsH: 'Medicinas por el VA',
  meds1: 'Un suministro de 30 días cuesta de {low} a {high} para la mayoría de las medicinas. Algunas no cuestan nada.',
  meds2: 'Un suministro de 90 días cuesta de {low90} a {high90}.',
  meds3: 'Nunca paga más de {cap} al año en copagos de medicinas.',
  meds4: 'Pida resurtidos en la app VA: Health & Benefits o en VA.gov. La mayoría llegan a su casa por correo.',
  medsRefill: 'Resurtir en VA.gov',
  medsApp: 'Descargar la app del VA',
  medsCompare: 'Comparar precios en efectivo',

  urgentH: 'Atención urgente y atención comunitaria',
  urgent1: 'Para una enfermedad o lesión menor, puede ir a una clínica de urgencias de la red del VA. Pregunte primero al personal. Si no está en la red, quizás tenga que pagar toda la cuenta.',
  urgent2: 'Grupos de prioridad 1 a 5: sus primeras {free} visitas cada año son gratis, después {copay} por visita. Los grupos 7 y 8 pagan {copay} por visita.',
  urgent3: 'Debe estar inscrito y haber recibido atención del VA en los últimos 2 años.',
  urgent4: 'Otra atención fuera del VA (atención comunitaria) casi siempre necesita aprobación del VA primero. Pregunte a su equipo del VA.',
  urgent5: 'En una emergencia, llame al 911 o vaya a la sala de emergencias más cercana. Avise al VA dentro de {hours} horas.',
  urgentRules: 'Reglas de urgencias del VA',
  urgentWhere: 'Adónde ir ahora',

  labsH: 'Análisis por el VA',
  labs1: 'Pregunte primero a su equipo del VA. Ellos pueden pedir sus análisis, y el VA dice que los análisis no tienen copago.',
  labs2: 'Los laboratorios en efectivo son el plan B, para un análisis urgente o uno que el VA no pida.',
  labsCash: 'Ver precios de análisis en efectivo',

  crisisH: 'Línea de Crisis para Veteranos',
  crisis1: 'Gratis y privada, de día y de noche. No necesita estar inscrito en el VA.',
  crisisCall: 'Llame al 988 y oprima 1',
  crisisCallHint: 'Llama al 988. Cuando contesten, oprima 1 para la Línea de Crisis para Veteranos.',
  crisisText: 'Envíe un texto al 838255',
  crisisChat: 'Chatear en línea',

  checked: 'De VA.gov y la Línea de Crisis para Veteranos, revisado el {date}. Los copagos pueden cambiar cada enero.',
  notVA: 'Super Health no es parte del VA.',

  medNote: 'Con cobertura del VA, un suministro de 30 días suele costar de {low} a {high} por correo del VA.',
  medNoteLink: 'Opciones del VA',
  labNote: 'Su equipo del VA puede pedir análisis, y los análisis del VA no tienen copago.',
  labNoteLink: 'Análisis por el VA',
  sheetRow: 'Línea de Crisis para Veteranos',
  sheetRowSub: 'Llame al 988 y oprima 1. O envíe un texto al 838255.',
};

const ht: Partial<Record<keyof typeof en, string>> = {
  title: 'Pou veteran yo (VA)',
  intro: 'Si w resevwa swen nan VA, se souvan fason ki pi bon mache pou jwenn medikaman, tès laboratwa ak swen ijan. Men kijan pou w sèvi ak li.',
  switchLabel: 'Mwen resevwa swen nan VA',
  switchOn: 'Anrejistre. Super Health ap montre w opsyon VA yo an premye.',
  switchOff: 'Limen sa a pou w wè opsyon VA yo sou ekran medikaman, laboratwa ak ijans yo.',

  recordsH: 'Jwenn dosye VA ou yo',
  records1: 'Konekte sou VA.gov epi louvri dosye medikal ou. Ou ka wè, enprime epi telechaje rezilta laboratwa, vaksen, alèji ak nòt swen.',
  records2: 'Chèche “Download your medical records reports”. Ou ka anrejistre yon rapò Blue Button kòm PDF oswa kòm fichye tèks.',
  records3: 'Sou iPhone, app Health la ka konekte ak dosye VA ou yo. Li pa disponib tout kote.',
  records4: 'Ou bezwen kopi yon lòt fason? Mande biwo Release of Information nan VA ou a.',
  recordsAdd: 'Mete yo nan Super Health',
  recordsFile: 'Mete fichye FHIR oswa Blue Button',
  recordsOpen: 'Louvri dosye m sou VA.gov',

  medsH: 'Medikaman nan VA',
  meds1: 'Yon pwovizyon 30 jou koute {low} rive {high} pou pifò medikaman. Gen kèk ki pa koute anyen.',
  meds2: 'Yon pwovizyon 90 jou koute {low90} rive {high90}.',
  meds3: 'Ou pap janm peye plis pase {cap} pa ane nan kopeman medikaman.',
  meds4: 'Mande ranplisaj nan app VA: Health & Benefits la oswa sou VA.gov. Pifò ranplisaj rive lakay ou pa lapòs.',
  medsRefill: 'Ranpli sou VA.gov',
  medsApp: 'Telechaje app VA a',
  medsCompare: 'Konpare pri kach',

  urgentH: 'Swen ijan ak swen nan kominote a',
  urgent1: 'Pou yon ti maladi oswa yon ti blesi, ou ka ale nan yon swen ijan ki nan rezo VA a. Mande anplwaye yo anvan. Si li pa nan rezo a, ou ka gen pou w peye tout bòdwo a.',
  urgent2: 'Gwoup priyorite 1 rive 5: premye {free} vizit ou chak ane gratis, apre sa {copay} pou chak vizit. Gwoup 7 ak 8 peye {copay} pou chak vizit.',
  urgent3: 'Ou dwe enskri epi ou dwe te resevwa swen nan VA nan 2 dènye ane yo.',
  urgent4: 'Lòt swen andeyò VA (swen nan kominote a) souvan bezwen apwobasyon VA anvan. Mande ekip swen VA ou a.',
  urgent5: 'Nan yon ijans, rele 911 oswa ale nan sal ijans ki pi pre a. Fè VA konnen nan {hours} èdtan.',
  urgentRules: 'Règ swen ijan VA yo',
  urgentWhere: 'Ki kote pou m ale kounye a',

  labsH: 'Tès laboratwa nan VA',
  labs1: 'Mande ekip swen VA ou a anvan. Yo ka kòmande tès ou yo, e VA di tès laboratwa pa gen kopeman.',
  labs2: 'Laboratwa kach yo se plan B, pou yon tès ou bezwen vit oswa youn VA pap kòmande.',
  labsCash: 'Wè pri tès kach yo',

  crisisH: 'Liy Kriz pou Veteran yo',
  crisis1: 'Gratis e prive, lajounen kou lannwit. Ou pa bezwen enskri nan VA.',
  crisisCall: 'Rele 988, apre sa peze 1',
  crisisCallHint: 'Rele 988. Lè yo reponn, peze 1 pou Liy Kriz pou Veteran yo.',
  crisisText: 'Voye tèks bay 838255',
  crisisChat: 'Chat sou entènèt',

  checked: 'Soti nan VA.gov ak Liy Kriz pou Veteran yo, verifye {date}. Kopeman yo ka chanje chak janvye.',
  notVA: 'Super Health pa fè pati VA.',

  medNote: 'Avèk kouvèti VA, yon pwovizyon 30 jou koute {low} rive {high} pa lapòs nan VA.',
  medNoteLink: 'Opsyon VA yo',
  labNote: 'Ekip swen VA ou a ka kòmande tès laboratwa, e tès laboratwa VA pa gen kopeman.',
  labNoteLink: 'Tès laboratwa nan VA',
  sheetRow: 'Liy Kriz pou Veteran yo',
  sheetRowSub: 'Rele 988, apre sa peze 1. Oswa voye tèks bay 838255.',
};

export default { en, es, ht };
