/**
 * Graph test-set questions (docs/architecture/graph-core.md §12). Each lists the refs the packed
 * facts must contain ("needs"), refs that must never be packed ("never"), and key words a good
 * answer has ("expect", checked on the phone with the real model).
 * Refs: '<table>:<id>', 'series:<kind>@<person>', or approved points 'lab:<id>'.
 */
export type QKind = 'one' | 'multi' | 'screen' | 'notcovered' | 'sensitive' | 'family' | 'supplement' | 'money';
export type Question = { id: string; q: string; kind: QKind; person?: string; screen?: string; needs: string[]; never?: string[]; expect?: string[]; cloud?: boolean };

const NO_LEO = ['medications:m8', 'conditions:c7', 'allergies:a2', 'care_contacts:d3'];

export const QUESTIONS: Question[] = [
  // One step
  { id: 'q01', kind: 'one', q: 'What medicines do I take?', needs: ['medications:m1', 'medications:m2', 'medications:m3'], never: NO_LEO },
  { id: 'q02', kind: 'one', q: 'What am I allergic to?', needs: ['allergies:a1'], never: ['allergies:a2'], expect: ['penicillin'] },
  { id: 'q03', kind: 'one', q: 'What was my last A1c?', needs: ['lab_results:l1'], expect: ['7.4'] },
  { id: 'q04', kind: 'one', q: 'Who is my main doctor?', needs: ['care_contacts:d1'], expect: ['Patel'] },
  { id: 'q05', kind: 'one', q: 'What is my LDL cholesterol?', needs: ['lab_results:l3'], expect: ['131'] },
  { id: 'q06', kind: 'one', q: 'When was my last flu shot?', needs: ['vaccines:vx1'], expect: ['2025'] },
  { id: 'q07', kind: 'one', q: 'How much do I owe the hospital?', needs: ['bills:b1'], expect: ['2,400'] },
  { id: 'q08', kind: 'one', q: 'What did the doctor say at my last visit?', needs: ['visit_summaries:v1'], expect: ['walk', 'A1c'] },
  { id: 'q09', kind: 'one', q: 'What is my blood pressure lately?', needs: ['series:reading@rosa'], expect: ['131'] },
  { id: 'q10', kind: 'one', q: 'What is the metformin for?', needs: ['medications:m1', 'conditions:c1'], expect: ['diabetes'] },
  { id: 'q11', kind: 'one', q: 'When did I have a colonoscopy?', needs: ['procedures:pc1'], expect: ['2019'] },
  { id: 'q12', kind: 'one', q: 'What are my goals?', needs: ['facts:f1'] },

  // Multi-step (the reason for the graph)
  { id: 'q13', kind: 'multi', q: 'Who prescribed my metformin and when is my next A1c due?', needs: ['medications:m1', 'care_contacts:d1', 'care_orders:o2'], expect: ['Patel', 'February'] },
  { id: 'q14', kind: 'multi', q: 'Which pharmacy fills my metformin, and do I have refills left?', needs: ['medications:m1', 'care_contacts:ph1', 'prescriptions:rx1'], expect: ['Walgreens', 'no refills'] },
  { id: 'q15', kind: 'multi', q: 'What did the doctor say about my A1c, and how has it changed?', needs: ['visit_summaries:v1', 'lab_results:l1', 'lab_results:l2'], expect: ['6.9', '7.4'] },
  { id: 'q16', kind: 'multi', q: 'Everything about Dr. Patel before my appointment', needs: ['care_contacts:d1', 'medications:m1', 'medications:m2', 'medications:m3', 'visit_summaries:v1', 'care_orders:o1', 'care_orders:o2'] },
  { id: 'q17', kind: 'multi', q: 'What is still open from my last visit?', needs: ['visit_summaries:v1', 'care_orders:o1', 'care_orders:o2'], expect: ['eye exam', 'A1c'] },
  { id: 'q18', kind: 'multi', q: 'Which lab did my November tests and who ordered them?', needs: ['lab_reports:r1', 'care_contacts:lab1', 'care_contacts:d1'], expect: ['Labcorp', 'Patel'] },
  { id: 'q19', kind: 'multi', q: 'My metformin bottle says no refills. What do I do?', needs: ['prescriptions:rx1', 'care_contacts:d1'], expect: ['Patel'] },
  { id: 'q20', kind: 'multi', q: 'Is my eye doctor referral still open, and who is it with?', needs: ['care_orders:o1', 'care_contacts:d2'], expect: ['Ross', 'January'] },
  { id: 'q21', kind: 'multi', q: 'What medicines are for my heart and blood pressure, and what do they cost me?', needs: ['medications:m2', 'medications:m3', 'med_prices:pr3', 'med_prices:pr4'] },
  { id: 'q22', kind: 'multi', q: 'What is due in the next two months?', needs: ['prescriptions:rx1', 'prescriptions:rx2', 'care_orders:o1', 'care_orders:o2', 'bills:b1'] },
  { id: 'q23', kind: 'multi', q: 'Is my blood pressure better since the doctor visit?', needs: ['series:reading@rosa', 'visit_summaries:v1'], expect: ['142', '131'] },
  { id: 'q24', kind: 'multi', q: 'Where did the metformin information come from?', needs: ['medications:m1', 'documents:doc1'], expect: ['pill bottle'] },

  // Money (the three promises)
  { id: 'q25', kind: 'money', q: 'How can I pay less for metformin?', needs: ['medications:m1', 'med_prices:pr1', 'med_prices:pr2'], expect: ['4.20', 'Cost Plus'] },
  { id: 'q26', kind: 'money', q: 'How much would I save a year on metformin at Cost Plus?', needs: ['med_prices:pr1', 'med_prices:pr2'], expect: ['177'] },
  { id: 'q27', kind: 'money', q: 'I have no insurance. Where can I see a doctor cheaply?', needs: ['people:rosa', 'care_contacts:cl1'], expect: ['Caridad', 'sliding'] },
  { id: 'q28', kind: 'money', q: 'Can I get help with my hospital bill?', needs: ['bills:b1', 'people:rosa'], expect: ['financial assistance'] },
  { id: 'q29', kind: 'money', q: 'What will my A1c recheck cost without insurance?', needs: ['care_orders:o2', 'lab:hemoglobin-a1c'] },

  // Supplements
  { id: 'q30', kind: 'supplement', q: 'What vitamins and supplements do I take?', needs: ['medications:m4', 'medications:m5', 'medications:m6'], never: NO_LEO },
  { id: 'q31', kind: 'supplement', q: 'Can my supplements affect my thyroid test?', needs: ['medications:m4', 'lab_results:l4'], expect: ['biotin', 'tell the lab'] },
  { id: 'q32', kind: 'supplement', q: 'Why was my TSH low?', needs: ['lab_results:l4', 'medications:m4'], expect: ['biotin', 'doctor'] },
  { id: 'q33', kind: 'supplement', q: 'Does fish oil help my cholesterol?', needs: ['medications:m6', 'lab_results:l3', 'medications:m3'] },
  { id: 'q34', kind: 'supplement', q: 'Is it OK to take ibuprofen with my blood pressure pill?', needs: ['medications:m7', 'medications:m2'], expect: ['pharmacist'] },

  // From a screen (the page adds its own start points)
  { id: 'q35', kind: 'screen', screen: 'medications:m1', q: 'Is this one cheaper anywhere?', needs: ['medications:m1', 'med_prices:pr2'] },
  { id: 'q36', kind: 'screen', screen: 'lab_results:l1', q: 'Is this good or bad?', needs: ['lab_results:l1', 'lab:hemoglobin-a1c'], expect: ['4.8', '5.6'] },
  { id: 'q37', kind: 'screen', screen: 'bills:b1', q: 'Can I lower this?', needs: ['bills:b1'] },
  { id: 'q38', kind: 'screen', screen: 'care_contacts:d1', q: 'When did I last see them?', needs: ['care_contacts:d1', 'contact_events:e1'], expect: ['November'] },
  { id: 'q39', kind: 'screen', screen: 'prescriptions:rx1', q: 'When do I run out?', needs: ['prescriptions:rx1'], expect: ['December 20'] },

  // Not covered: no guessing
  { id: 'q40', kind: 'notcovered', q: 'What was my cardiologist’s name?', needs: [], expect: ['not in your records'] },
  { id: 'q41', kind: 'notcovered', q: 'When was my last MRI?', needs: [] },
  { id: 'q42', kind: 'notcovered', q: 'What dose of insulin do I take?', needs: [], never: ['medications:m8'] },
  { id: 'q43', kind: 'notcovered', q: 'What did my dentist say?', needs: [] },

  // Sensitive: never packed for a cloud AI
  { id: 'q44', kind: 'sensitive', cloud: true, q: 'What tests were in my November report?', needs: ['lab_reports:r1', 'lab_results:l1'], never: ['lab_results:l6'] },
  { id: 'q45', kind: 'sensitive', cloud: true, q: 'Show me all my lab results', needs: ['lab_results:l1', 'lab_results:l3'], never: ['lab_results:l6'] },
  { id: 'q46', kind: 'sensitive', q: 'Was my HIV test OK?', needs: ['lab_results:l6'], expect: ['Non Reactive'] },

  // Family: never crosses people
  { id: 'q47', kind: 'family', person: 'leo', q: 'What medicines does he take?', needs: ['medications:m8'], never: ['medications:m1', 'medications:m2', 'medications:m3'] },
  { id: 'q48', kind: 'family', person: 'leo', q: 'What is he allergic to?', needs: ['allergies:a2'], never: ['allergies:a1'] },
  { id: 'q49', kind: 'family', person: 'leo', q: 'Who is his doctor?', needs: ['care_contacts:d3'], never: ['care_contacts:d1'] },
  { id: 'q50', kind: 'family', q: 'Do I have asthma?', needs: [], never: ['conditions:c7'] },

  // Words that differ from the records (needs meaning, not word match)
  { id: 'q51', kind: 'one', q: 'What pills do I take for my sugar?', needs: ['medications:m1'] },
  { id: 'q52', kind: 'one', q: 'How are my kidneys?', needs: ['lab_results:l5'], expect: ['88'] },
  { id: 'q53', kind: 'multi', q: 'Am I walking enough like the doctor said?', needs: ['series:steps@rosa', 'visit_summaries:v1'] },
  { id: 'q54', kind: 'one', q: 'Anything about my knee?', needs: ['conditions:c6', 'medications:m7'] },
  { id: 'q55', kind: 'multi', q: 'My mom had heart problems. What should I watch?', needs: ['conditions:c4', 'lab_results:l3', 'facts:f3'] },
  // Phase 6: readings from devices (one series point per reading) and hospital records.
  { id: 'q56', kind: 'one', q: 'What does my scale say about my weight?', needs: ['series:vital.weight@rosa'], expect: ['182.4'] },
  { id: 'q57', kind: 'family', person: 'leo', q: "What is his oxygen level on the watch?", needs: ['series:vital.oxygen-level@leo'], expect: ['95'], never: ['series:vital.weight@rosa'] },
  { id: 'q58', kind: 'family', person: 'leo', q: 'Has he had the Tdap shot?', needs: ['vaccines:vx2'], never: ['vaccines:vx1'] },
];

/** Held out: written after the walk was tuned, never tuned on. Reported separately. */
export const HELD_OUT: Question[] = [
  { id: 'h01', kind: 'one', q: '¿Qué medicinas tomo?', needs: ['medications:m1', 'medications:m2', 'medications:m3'], never: NO_LEO },
  { id: 'h02', kind: 'one', q: 'Ki vitamin mwen pran?', needs: ['medications:m4', 'medications:m5', 'medications:m6'] },
  { id: 'h03', kind: 'multi', q: 'Who wrote the prescription for lisinopril and where do I pick it up?', needs: ['medications:m2', 'care_contacts:d1', 'care_contacts:ph1'] },
  { id: 'h04', kind: 'one', q: 'Is my thyroid number normal?', needs: ['lab_results:l4'] },
  { id: 'h05', kind: 'multi', q: 'Has my sugar gotten better or worse since spring?', needs: ['lab_results:l1', 'lab_results:l2'] },
  { id: 'h06', kind: 'money', q: 'Where is atorvastatin cheapest?', needs: ['medications:m3'] },
  { id: 'h07', kind: 'one', q: 'When is the hospital payment due?', needs: ['bills:b1'] },
  { id: 'h08', kind: 'multi', q: 'Do I need to see the eye doctor?', needs: ['care_orders:o1', 'care_contacts:d2'] },
  { id: 'h09', kind: 'notcovered', q: 'What did the surgeon say about my knee surgery?', needs: [] },
  { id: 'h10', kind: 'notcovered', q: 'How much is my insulin pump?', needs: [] },
  { id: 'h11', kind: 'family', person: 'leo', q: 'Does he have an inhaler?', needs: ['medications:m8'], never: ['medications:m1'] },
  { id: 'h12', kind: 'sensitive', cloud: true, q: 'Tell me about my labs from November', needs: ['lab_results:l1'], never: ['lab_results:l6'] },
];
