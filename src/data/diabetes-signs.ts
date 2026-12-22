/**
 * Signs to watch with diabetes (tools/diabetes.tsx, lib/diabetes.ts). Each sign says what it can mean, what to do,
 * and how soon: Call 911 now, See someone today, Call your doctor this week, or Mention it at your next visit.
 * `alarm` is when a calmer sign becomes an emergency (the screen shows a 911 button with it).
 *
 * Plain words, 6th-grade level. Never a diagnosis ("can be a sign of"), never "stop" or "change" a medicine.
 * es/ht need native-speaker review. Checked by scripts/diabetes-selftest.ts (every sign in all three languages).
 */
export type SignUrgency = '911' | 'now' | 'today' | 'week' | 'visit';
export type SignLang = 'en' | 'es' | 'ht';
export type SignWords = { title: string; means: string; todo: string; alarm?: string };
export type DiabetesSign = { id: string; urgency: SignUrgency; words: Record<SignLang, SignWords> };

export const DIABETES_SIGNS: DiabetesSign[] = [
  {
    id: 'night_pee',
    urgency: 'week',
    words: {
      en: {
        title: 'Waking up at night to pee, and very thirsty',
        means: 'When blood sugar is high, extra sugar spills into your urine and pulls water with it. So you pee more and feel thirsty. Other things can cause it too: the prostate, the bladder, some medicines, or drinking late in the evening.',
        todo: 'Check your blood sugar, before bed and when you wake up. Write the numbers down. Tell your doctor this week, and bring the numbers.',
        alarm: 'High sugar with throwing up, belly pain, fast breathing, confusion or being very sleepy: call 911 or go to the ER now. Sugar over 300 twice in a row: call your doctor today.',
      },
      es: {
        title: 'Se despierta de noche para orinar y tiene mucha sed',
        means: 'Cuando el azúcar está alta, el azúcar de más sale en la orina y se lleva agua. Por eso orina más y tiene sed. También puede ser por la próstata, la vejiga, algunas medicinas o tomar líquidos tarde en la noche.',
        todo: 'Mida su azúcar antes de dormir y al despertar. Anote los números. Dígaselo a su médico esta semana y lleve los números.',
        alarm: 'Azúcar alta con vómito, dolor de barriga, respiración rápida, confusión o mucho sueño: llame al 911 o vaya a emergencias ahora. Azúcar de más de 300 dos veces seguidas: llame a su médico hoy.',
      },
      ht: {
        title: 'Ou leve lannwit pou pipi, epi ou swaf anpil',
        means: 'Lè sik nan san ou wo, sik an plis la sòti nan pipi ou epi li rale dlo avè l. Se sa ki fè ou pipi plis epi ou swaf. Lòt bagay ka lakòz sa tou: pwostat, blad pipi, kèk medikaman, oswa bwè ta nan aswè.',
        todo: 'Tcheke sik ou anvan ou dòmi ak lè ou leve. Ekri chif yo. Di doktè ou sa semèn sa a, epi pote chif yo.',
        alarm: 'Sik wo ak vomi, doulè nan vant, respire vit, konfizyon oswa anvi dòmi anpil: rele 911 oswa ale nan ijans kounye a. Sik plis pase 300 de fwa youn dèyè lòt: rele doktè ou jodi a.',
      },
    },
  },
  {
    id: 'blurry',
    urgency: 'week',
    words: {
      en: {
        title: 'Blurry vision',
        means: 'High blood sugar can make the lens of your eye swell for a while, so things look blurry. Over time, high sugar can also hurt the back of the eye (the retina).',
        todo: 'Check your blood sugar. Call your doctor this week. Get a dilated eye exam every year, even when you see fine.',
        alarm: 'Sudden loss of vision, flashes of light, many new floaters, or a curtain over your eye: call 911 or go to the ER today.',
      },
      es: {
        title: 'Vista borrosa',
        means: 'El azúcar alta puede hinchar el lente del ojo por un tiempo, y todo se ve borroso. Con el tiempo, el azúcar alta también puede dañar el fondo del ojo (la retina).',
        todo: 'Mida su azúcar. Llame a su médico esta semana. Hágase un examen de ojos con dilatación cada año, aunque vea bien.',
        alarm: 'Si pierde la vista de repente, ve destellos de luz, muchas manchas nuevas o una cortina sobre el ojo: llame al 911 o vaya a emergencias hoy.',
      },
      ht: {
        title: 'Je ou wè twoub',
        means: 'Sik ki wo ka fè lantiy je ou anfle pou yon ti tan, kidonk bagay yo parèt twoub. Avèk tan, sik ki wo ka fè do je a (retin nan) mal tou.',
        todo: 'Tcheke sik ou. Rele doktè ou semèn sa a. Fè yon egzamen je ak gout pou louvri je a chak ane, menm lè ou wè byen.',
        alarm: 'Si ou pèdi je ou toudenkou, ou wè limyè k ap flache, anpil ti tach nouvo, oswa yon rido sou je ou: rele 911 oswa ale nan ijans jodi a.',
      },
    },
  },
  {
    id: 'watery_eyes',
    urgency: 'visit',
    words: {
      en: {
        title: 'Watery eyes',
        means: 'Watery eyes are usually not from diabetes. Dry eye, allergies, wind or a blocked tear duct are more common causes. But diabetes can hurt the eyes without any signs at first.',
        todo: 'Mention it at your next visit. Get a dilated eye exam every year.',
        alarm: 'Sudden loss of vision, flashes of light, or a curtain over your eye: call 911 or go to the ER today.',
      },
      es: {
        title: 'Ojos llorosos',
        means: 'Los ojos llorosos casi nunca son por la diabetes. Es más común por ojo seco, alergias, viento o un conducto de lágrimas tapado. Pero la diabetes puede dañar los ojos sin dar señales al principio.',
        todo: 'Menciónelo en su próxima cita. Hágase un examen de ojos con dilatación cada año.',
        alarm: 'Si pierde la vista de repente, ve destellos de luz o una cortina sobre el ojo: llame al 911 o vaya a emergencias hoy.',
      },
      ht: {
        title: 'Je ou koule dlo',
        means: 'Je ki koule dlo pa souvan soti nan dyabèt. Je sèk, alèji, van, oswa yon tiyo dlo je ki bouche se kòz ki pi komen. Men dyabèt ka fè je mal san okenn siy okòmansman.',
        todo: 'Pale de sa nan pwochen vizit ou. Fè yon egzamen je ak gout pou louvri je a chak ane.',
        alarm: 'Si ou pèdi je ou toudenkou, ou wè limyè k ap flache, oswa yon rido sou je ou: rele 911 oswa ale nan ijans jodi a.',
      },
    },
  },
  {
    id: 'numb',
    urgency: 'week',
    words: {
      en: {
        title: 'Numb, tingling or burning toes or fingertips',
        means: 'This can be a sign of nerve damage from high blood sugar over time. Numb feet may not feel a cut or a blister, so small sores can turn into big ones.',
        todo: 'Tell your doctor this week. Look at your feet every day, top and bottom, and between the toes. Wear shoes and socks. Keep your sugar in your target range.',
      },
      es: {
        title: 'Dedos de los pies o de las manos dormidos, con hormigueo o ardor',
        means: 'Puede ser una señal de daño en los nervios por el azúcar alta con el tiempo. Un pie dormido puede no sentir una cortada o una ampolla, y una llaga pequeña puede volverse grande.',
        todo: 'Dígaselo a su médico esta semana. Mírese los pies todos los días, arriba, abajo y entre los dedos. Use zapatos y medias. Mantenga su azúcar en su meta.',
      },
      ht: {
        title: 'Zòtèy oswa pwent dwèt ou angoudi, pikote oswa boule',
        means: 'Sa ka yon siy ke nè yo fè mal akoz sik ki wo pandan lontan. Yon pye ki angoudi ka pa santi yon koupe oswa yon zanpoud, kidonk yon ti blesi ka vin gwo.',
        todo: 'Di doktè ou sa semèn sa a. Gade pye ou chak jou, anlè, anba ak ant zòtèy yo. Mete soulye ak chosèt. Kenbe sik ou nan sib ou.',
      },
    },
  },
  {
    id: 'foot_pain',
    urgency: 'week',
    words: {
      en: {
        title: 'Foot pain',
        means: 'Foot pain can come from nerve damage, poor blood flow, a sore, tight shoes, or the joints. With diabetes, feet need extra care.',
        todo: 'Call your doctor this week. Look for cuts, blisters, red spots or swelling. Ask about a foot exam at every visit.',
        alarm: 'A foot that is cold, pale or blue, with bad pain: go to the ER today.',
      },
      es: {
        title: 'Dolor en los pies',
        means: 'El dolor en los pies puede venir de los nervios, de poca circulación, de una llaga, de zapatos apretados o de las articulaciones. Con diabetes, los pies necesitan más cuidado.',
        todo: 'Llame a su médico esta semana. Busque cortadas, ampollas, manchas rojas o hinchazón. Pida que le revisen los pies en cada cita.',
        alarm: 'Si un pie está frío, pálido o azul, con mucho dolor: vaya a emergencias hoy.',
      },
      ht: {
        title: 'Doulè nan pye',
        means: 'Doulè nan pye ka soti nan nè yo, nan san ki pa sikile byen, yon blesi, soulye ki sere, oswa jwenti yo. Avèk dyabèt, pye yo bezwen plis swen.',
        todo: 'Rele doktè ou semèn sa a. Chèche koupe, zanpoud, tach wouj oswa anflamasyon. Mande pou yo egzamine pye ou nan chak vizit.',
        alarm: 'Si yon pye frèt, pal oswa ble, avèk anpil doulè: ale nan ijans jodi a.',
      },
    },
  },
  {
    id: 'swollen',
    urgency: 'week',
    words: {
      en: {
        title: 'Swollen feet or ankles',
        means: 'Swelling can come from the heart, the kidneys, the veins, or some medicines. Diabetes raises the risk of heart and kidney problems, so it is worth checking.',
        todo: 'Call your doctor this week. Put your feet up when you sit. Tell your doctor which medicines you take.',
        alarm: 'Swelling with shortness of breath or chest pain: call 911 now. One leg that is swollen, hot and painful: go to the ER or get seen today (it can be a blood clot).',
      },
      es: {
        title: 'Pies o tobillos hinchados',
        means: 'La hinchazón puede venir del corazón, los riñones, las venas o algunas medicinas. La diabetes sube el riesgo de problemas del corazón y los riñones, así que vale la pena revisarlo.',
        todo: 'Llame a su médico esta semana. Suba los pies cuando esté sentado. Dígale a su médico qué medicinas toma.',
        alarm: 'Hinchazón con falta de aire o dolor de pecho: llame al 911 ahora. Una pierna hinchada, caliente y con dolor: vaya a emergencias o a que lo vean hoy (puede ser un coágulo).',
      },
      ht: {
        title: 'Pye oswa je pye ou anfle',
        means: 'Anflamasyon ka soti nan kè a, ren yo, venn yo, oswa kèk medikaman. Dyabèt ogmante risk pou pwoblèm kè ak ren, kidonk li vo lapèn tcheke.',
        todo: 'Rele doktè ou semèn sa a. Leve pye ou lè ou chita. Di doktè ou ki medikaman ou pran.',
        alarm: 'Anflamasyon ak souf kout oswa doulè nan pwatrin: rele 911 kounye a. Yon sèl janm ki anfle, cho epi ki fè mal: ale nan ijans oswa fè yo wè ou jodi a (sa ka yon boul san).',
      },
    },
  },
  {
    id: 'foot_sore',
    urgency: 'today',
    words: {
      en: {
        title: 'A foot sore, blister or color change that is not healing',
        means: 'With diabetes, a small sore on the foot can get infected fast and heal slowly, especially if the foot is numb.',
        todo: 'Get it seen today if you can, and no later than tomorrow. Keep it clean and covered. Stay off it as much as you can.',
        alarm: 'Black skin, redness that is spreading, pus, or a fever: get seen today, at urgent care or the ER.',
      },
      es: {
        title: 'Una llaga, ampolla o cambio de color en el pie que no sana',
        means: 'Con diabetes, una llaga pequeña en el pie puede infectarse rápido y sanar despacio, sobre todo si el pie está dormido.',
        todo: 'Que se la revisen hoy si puede, y no más tarde que mañana. Manténgala limpia y tapada. Camine lo menos posible sobre ese pie.',
        alarm: 'Piel negra, enrojecimiento que se extiende, pus o fiebre: que lo vean hoy, en urgencias o en emergencias.',
      },
      ht: {
        title: 'Yon blesi, zanpoud oswa chanjman koulè nan pye ki pa geri',
        means: 'Avèk dyabèt, yon ti blesi nan pye ka enfekte vit epi geri dousman, sitou si pye a angoudi.',
        todo: 'Fè yo gade l jodi a si ou kapab, pa pita pase demen. Kenbe l pwòp epi kouvri. Pa mache sou li twòp.',
        alarm: 'Po ki vin nwa, wouj ki ap gaye, pi, oswa lafyèv: fè yo wè ou jodi a, nan swen ijan oswa nan ijans.',
      },
    },
  },
  {
    id: 'low',
    urgency: 'now',
    words: {
      en: {
        title: 'Shaky, sweaty, confused or very hungry',
        means: 'These can be signs of low blood sugar (under 70). It is more likely with insulin or pills like glipizide, glyburide or glimepiride, or after a skipped meal.',
        todo: 'Act now with the 15-15 rule: eat or drink 15 grams of fast sugar (4 oz of juice or regular soda, or 4 glucose tablets). Check again in 15 minutes. Repeat if still under 70. Then eat a snack. Call your doctor today if lows keep happening.',
        alarm: 'Can’t swallow safely, passed out, a seizure, or still under 70 after two tries: call 911 now. Don’t put food or drink in the mouth of someone who is not awake. If they have glucagon, someone can give it while help comes.',
      },
      es: {
        title: 'Tembloroso, sudado, confundido o con mucha hambre',
        means: 'Pueden ser señales de azúcar baja (menos de 70). Pasa más con insulina o con pastillas como glipizida, gliburida o glimepirida, o si se saltó una comida.',
        todo: 'Actúe ya con la regla 15-15: coma o tome 15 gramos de azúcar rápida (4 onzas de jugo o refresco normal, o 4 tabletas de glucosa). Mida otra vez en 15 minutos. Repita si sigue en menos de 70. Luego coma algo. Llame a su médico hoy si le pasa seguido.',
        alarm: 'Si no puede tragar bien, se desmayó, tiene una convulsión o sigue en menos de 70 después de dos intentos: llame al 911 ahora. No le dé comida ni bebida a alguien que no está despierto. Si tiene glucagón, otra persona se lo puede poner mientras llega la ayuda.',
      },
      ht: {
        title: 'Ou tranble, ou swe, ou konfonn, oswa ou grangou anpil',
        means: 'Sa ka siy sik ki ba (anba 70). Sa rive plis ak ensilin oswa grenn tankou glipizid, gliburid oswa glimepirid, oswa lè ou sote yon repa.',
        todo: 'Aji kounye a ak règ 15-15 la: manje oswa bwè 15 gram sik rapid (4 ons ji oswa soda nòmal, oswa 4 grenn glikoz). Tcheke ankò nan 15 minit. Refè l si li toujou anba 70. Apre sa manje yon ti goute. Rele doktè ou jodi a si sa kontinye rive.',
        alarm: 'Si li pa ka vale san danje, li endispoze, li gen kriz, oswa sik la toujou anba 70 apre de fwa: rele 911 kounye a. Pa mete manje ni bwason nan bouch yon moun ki pa reveye. Si li gen glikagon, yon lòt moun ka ba li l pandan èd ap vini.',
      },
    },
  },
  {
    id: 'dka',
    urgency: '911',
    words: {
      en: {
        title: 'Fruity breath, throwing up, belly pain or fast breathing',
        means: 'These can be signs of diabetic ketoacidosis (DKA), a dangerous buildup of acids in the blood. It can happen even when blood sugar is not very high, especially with SGLT2 medicines like Jardiance or Farxiga, or on keto.',
        todo: 'Call 911 or go to the ER now. Tell them you have diabetes and which medicines you take.',
      },
      es: {
        title: 'Aliento a fruta, vómito, dolor de barriga o respiración rápida',
        means: 'Pueden ser señales de cetoacidosis diabética (CAD), una acumulación peligrosa de ácidos en la sangre. Puede pasar aunque el azúcar no esté muy alta, sobre todo con medicinas SGLT2 como Jardiance o Farxiga, o con la dieta keto.',
        todo: 'Llame al 911 o vaya a emergencias ahora. Dígales que tiene diabetes y qué medicinas toma.',
      },
      ht: {
        title: 'Souf ki gen sant fwi, vomi, doulè nan vant oswa respire vit',
        means: 'Sa ka siy asidoz dyabetik (DKA), yon kantite asid danjere ki monte nan san an. Sa ka rive menm lè sik la pa twò wo, sitou ak medikaman SGLT2 tankou Jardiance oswa Farxiga, oswa sou rejim keto.',
        todo: 'Rele 911 oswa ale nan ijans kounye a. Di yo ou gen dyabèt ak ki medikaman ou pran.',
      },
    },
  },
  {
    id: 'slow_heal',
    urgency: 'week',
    words: {
      en: {
        title: 'Cuts that heal slowly, infections that keep coming back, or tired all the time',
        means: 'These can be signs that blood sugar has been high for a while. Many other things can cause them too.',
        todo: 'Check your blood sugar for a few days and write it down. Call your doctor this week. Ask if your A1c is due.',
      },
      es: {
        title: 'Cortadas que tardan en sanar, infecciones que vuelven o cansancio todo el tiempo',
        means: 'Pueden ser señales de que el azúcar ha estado alta por un tiempo. Muchas otras cosas también pueden causarlas.',
        todo: 'Mida su azúcar por unos días y anótela. Llame a su médico esta semana. Pregunte si ya le toca la prueba A1c.',
      },
      ht: {
        title: 'Koupe ki pran tan pou geri, enfeksyon ki toujou tounen, oswa toujou fatige',
        means: 'Sa ka siy ke sik ou te wo pandan yon tan. Anpil lòt bagay ka lakòz sa tou.',
        todo: 'Tcheke sik ou pandan kèk jou epi ekri l. Rele doktè ou semèn sa a. Mande si li lè pou fè tès A1c ou.',
      },
    },
  },
];
