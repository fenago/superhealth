/**
 * Hand-built truth for the graph bench: how the things in each made-up person's health life connect, read only from the raw
 * records in scripts/kb-testset/generate.ts (rosa, leo) and scripts/kb-testset/people2.ts (walt, joan, nina). TODAY 2026-12-17.
 * Written without looking at how the graph is built. Every `why` cites the row id or document id that decides it.
 * Plain data, no imports.
 */
export type TruthLink = { who: string; a: { kind: string; name: string }; rel: string; b: { kind: string; name: string }; from?: string; until?: string; why: string };
export type TruthThing = { who: string; kind: string; name: string; state: 'current' | 'former'; why: string };

export const TRUTH_LINKS: TruthLink[] = [
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Metformin"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2021-03-02",
    "until": "2023-07-18",
    "why": "medications med-metformin500 prescriber_id cc-ruiz (started 2021-03-02, stopped 2023-07-18); prescriptions rx-met500"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Metformin"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2023-07-18",
    "why": "medications med-metformin1000 and med-metformin1000-bottle prescriber_id cc-patel; doc-visit-pcp-2023-07-18 \"Increase metformin ... to 1000 mg\"; rx-met1000-sun, rx-met1000-mp"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Lisinopril"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2018-03-15",
    "until": "2024-04-16",
    "why": "medications med-lisinopril prescriber_id cc-ruiz (2018-03-15 to 2024-04-16); prescriptions rx-lis"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Losartan"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2024-04-16",
    "why": "medications med-losartan prescriber_id cc-patel; doc-visit-pcp-2024-04-16 \"Start losartan 50 mg daily\"; rx-los-sun, rx-los-mp"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Atorvastatin"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-18",
    "why": "medications med-atorvastatin prescriber_id cc-ruiz; doc-visit-pcp-2022-01-18 \"Start Lipitor (atorvastatin) 40 mg\"; rx-ator-sun"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Atorvastatin"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2025-01-21",
    "why": "prescriptions rx-ator-mp prescriber_id cc-patel (written 2025-01-21); MedPost slips list \"Prescriber: PATEL, ANITA\" for atorvastatin"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Sitagliptin"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Grace Okafor"
    },
    "from": "2024-02-06",
    "why": "medications med-sitagliptin prescriber_id cc-okafor; doc-visit-endo-2024-02-06 \"Start Januvia (sitagliptin) 100 mg\"; rx-jan-sun, rx-jan-mp"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Insulin glargine"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Grace Okafor"
    },
    "from": "2025-05-06",
    "why": "medications med-glargine prescriber_id cc-okafor; doc-visit-endo-2025-05-06 \"Start Lantus (insulin glargine)\"; rx-lant-mp"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Aspirin"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-18",
    "why": "medications med-aspirin prescriber_id cc-ruiz; doc-visit-pcp-2022-01-18 \"Start aspirin 81 mg daily.\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "supplement",
      "name": "Vitamin D3"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Harold Brennan"
    },
    "from": "2024-06-20",
    "why": "medications med-vitd prescriber_id cc-brennan; doc-va-bluebutton \"CHOLECALCIFEROL (VIT D3) 2000 UNIT CAP ... Prescribed By: BRENNAN, HAROLD\", issue 20 Jun 2024"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Glucose tablets"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "hospital",
      "name": "St. Lucia Regional Medical Center"
    },
    "from": "2025-08-23",
    "why": "medications med-glucose-tabs prescriber_id cc-er (no doctor contact on the row); doc-discharge-2025-08-24 \"NEW: Glucose tablets 4 g.\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Metformin"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Sunbelt Pharmacy #212"
    },
    "from": "2021-03-02",
    "until": "2025-03-10",
    "why": "medications med-metformin500 pharmacy_id cc-sunbelt; rx-met500 and rx-met1000-sun at Sunbelt; Sunbelt receipts doc-receipt-sunbelt-*; Sunbelt ended 2025-03 \"switched to mail order with the new insurance\" (care_contacts cc-sunbelt ended_on/end_reason); first MedPost shipment 2025-03-10 (doc-mailorder-2025-03-10)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Metformin"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "MedPost Mail Pharmacy"
    },
    "from": "2025-03-10",
    "why": "medications med-metformin1000 pharmacy_id cc-medpost; rx-met1000-mp; Sunbelt ended 2025-03 \"switched to mail order with the new insurance\" (care_contacts cc-sunbelt ended_on/end_reason); first MedPost shipment 2025-03-10 (doc-mailorder-2025-03-10)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Lisinopril"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Sunbelt Pharmacy #212"
    },
    "from": "2018-03-15",
    "until": "2024-04-16",
    "why": "medications med-lisinopril pharmacy_id cc-sunbelt; rx-lis; stopped 2024-04-16"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Losartan"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Sunbelt Pharmacy #212"
    },
    "from": "2024-04-16",
    "until": "2025-03-10",
    "why": "prescriptions rx-los-sun (Sunbelt, written 2024-04-16, inactive); Sunbelt ended 2025-03 \"switched to mail order with the new insurance\" (care_contacts cc-sunbelt ended_on/end_reason); first MedPost shipment 2025-03-10 (doc-mailorder-2025-03-10)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Losartan"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "MedPost Mail Pharmacy"
    },
    "from": "2025-03-10",
    "why": "medications med-losartan pharmacy_id cc-medpost; rx-los-mp; Sunbelt ended 2025-03 \"switched to mail order with the new insurance\" (care_contacts cc-sunbelt ended_on/end_reason); first MedPost shipment 2025-03-10 (doc-mailorder-2025-03-10)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Atorvastatin"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Sunbelt Pharmacy #212"
    },
    "from": "2022-01-18",
    "until": "2025-03-10",
    "why": "prescriptions rx-ator-sun (Sunbelt, written 2022-01-18, inactive); Sunbelt ended 2025-03 \"switched to mail order with the new insurance\" (care_contacts cc-sunbelt ended_on/end_reason); first MedPost shipment 2025-03-10 (doc-mailorder-2025-03-10)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Atorvastatin"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "MedPost Mail Pharmacy"
    },
    "from": "2025-03-10",
    "why": "medications med-atorvastatin pharmacy_id cc-medpost; rx-ator-mp; Sunbelt ended 2025-03 \"switched to mail order with the new insurance\" (care_contacts cc-sunbelt ended_on/end_reason); first MedPost shipment 2025-03-10 (doc-mailorder-2025-03-10)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Sitagliptin"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Sunbelt Pharmacy #212"
    },
    "from": "2024-02-06",
    "until": "2025-03-10",
    "why": "prescriptions rx-jan-sun (Sunbelt, written 2024-02-06, inactive); doc-visit-endo-2025-02-11 \"Restarted this month at Sunbelt ... switching to MedPost\"; Sunbelt ended 2025-03 \"switched to mail order with the new insurance\" (care_contacts cc-sunbelt ended_on/end_reason); first MedPost shipment 2025-03-10 (doc-mailorder-2025-03-10)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Sitagliptin"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "MedPost Mail Pharmacy"
    },
    "from": "2025-03-10",
    "why": "medications med-sitagliptin pharmacy_id cc-medpost; rx-jan-mp; Sunbelt ended 2025-03 \"switched to mail order with the new insurance\" (care_contacts cc-sunbelt ended_on/end_reason); first MedPost shipment 2025-03-10 (doc-mailorder-2025-03-10)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Insulin glargine"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "MedPost Mail Pharmacy"
    },
    "from": "2025-05-06",
    "why": "medications med-glargine pharmacy_id cc-medpost; rx-lant-mp written 2025-05-06; shipped on doc-mailorder-2025-06-09 onward"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Metformin"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Type 2 diabetes"
    },
    "why": "medications med-metformin500 / med-metformin1000 reason \"diabetes\"; condition cond-t2d"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Lisinopril"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "High blood pressure"
    },
    "why": "medications med-lisinopril reason \"blood pressure\"; condition cond-htn"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Losartan"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "High blood pressure"
    },
    "why": "medications med-losartan reason \"blood pressure\"; condition cond-htn"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Atorvastatin"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "High cholesterol"
    },
    "why": "medications med-atorvastatin reason \"cholesterol\"; condition cond-hld; doc-visit-pcp-2022-01-18 \"LDL 162. Start Lipitor\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Sitagliptin"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Type 2 diabetes"
    },
    "why": "medications med-sitagliptin reason \"diabetes\"; condition cond-t2d"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "medicine",
      "name": "Insulin glargine"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Type 2 diabetes"
    },
    "why": "medications med-glargine reason \"diabetes\"; condition cond-t2d"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Hemoglobin A1c"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-10-08",
    "why": "lab_results lr-a1c-<date> for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11, 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "HEMOGLOBIN A1c"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-11-03",
    "why": "lab_results lr-a1c-<date> for 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Hemoglobin A1c"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-04-11",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Hemoglobin A1c"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2023-07-11",
    "until": "2026-11-03",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" (Labcorp 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08) and \"PATEL, ANITA\" (Quest 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03); Labcorp and Quest name this test \"Hemoglobin A1c\" / \"HEMOGLOBIN A1c\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Glucose"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-10-08",
    "why": "lab_results lr-glu-<date> for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11, 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "GLUCOSE"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-11-03",
    "why": "lab_results lr-glu-<date> for 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Glucose"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-04-11",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Glucose"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2023-07-11",
    "until": "2026-11-03",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" (Labcorp 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08) and \"PATEL, ANITA\" (Quest 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03); Labcorp and Quest name this test \"Glucose\" / \"GLUCOSE\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "BUN"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-10-08",
    "why": "lab_results lr-bun-<date> for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11, 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "UREA NITROGEN (BUN)"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-11-03",
    "why": "lab_results lr-bun-<date> for 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "BUN"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-04-11",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "BUN"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2023-07-11",
    "until": "2024-10-08",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" for Labcorp 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "UREA NITROGEN (BUN)"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2025-01-14",
    "until": "2026-11-03",
    "why": "lab_reports rep-<date> ordering_doctor \"PATEL, ANITA\" for Quest 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03; report \"ORDERING PHYSICIAN: PATEL, ANITA\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Creatinine"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-10-08",
    "why": "lab_results lr-creat-<date> for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11, 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "CREATININE"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-11-03",
    "why": "lab_results lr-creat-<date> for 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Creatinine"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-04-11",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Creatinine"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2023-07-11",
    "until": "2026-11-03",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" (Labcorp 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08) and \"PATEL, ANITA\" (Quest 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03); Labcorp and Quest name this test \"Creatinine\" / \"CREATININE\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "eGFR"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-10-08",
    "why": "lab_results lr-egfr-<date> for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11, 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "EGFR"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-11-03",
    "why": "lab_results lr-egfr-<date> for 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "eGFR"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-04-11",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "eGFR"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2023-07-11",
    "until": "2026-11-03",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" (Labcorp 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08) and \"PATEL, ANITA\" (Quest 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03); Labcorp and Quest name this test \"eGFR\" / \"EGFR\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Sodium"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-10-08",
    "why": "lab_results lr-na-<date> for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11, 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "SODIUM"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-11-03",
    "why": "lab_results lr-na-<date> for 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Sodium"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-04-11",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Sodium"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2023-07-11",
    "until": "2026-11-03",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" (Labcorp 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08) and \"PATEL, ANITA\" (Quest 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03); Labcorp and Quest name this test \"Sodium\" / \"SODIUM\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Potassium"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-10-08",
    "why": "lab_results lr-k-<date> for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11, 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "POTASSIUM"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-11-03",
    "why": "lab_results lr-k-<date> for 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03 (lab_id cc-quest; reports rep-<date>); corrected row lr-k-2025-10-14-c also Quest"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Potassium"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-04-11",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2022-04-12, 2022-07-12, 2022-10-11, 2023-01-10, 2023-04-11; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Potassium"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2023-07-11",
    "until": "2026-11-03",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" (Labcorp 2023-07-11, 2023-10-10, 2024-01-09, 2024-04-09, 2024-07-09, 2024-10-08) and \"PATEL, ANITA\" (Quest 2025-01-14, 2025-04-08, 2025-07-08, 2025-10-14, 2026-01-13, 2026-04-14, 2026-07-14, 2026-11-03); Labcorp and Quest name this test \"Potassium\" / \"POTASSIUM\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "ALT (SGPT)"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-07-09",
    "why": "lab_results lr-alt-<date> for 2022-01-11, 2022-07-12, 2023-01-10, 2023-07-11, 2024-01-09, 2024-07-09 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "ALT"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-07-14",
    "why": "lab_results lr-alt-<date> for 2025-01-14, 2025-07-08, 2026-01-13, 2026-07-14 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "ALT (SGPT)"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-01-10",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2022-07-12, 2023-01-10; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "ALT (SGPT)"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2023-07-11",
    "until": "2024-07-09",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" for Labcorp 2023-07-11, 2024-01-09, 2024-07-09"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "ALT"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2025-01-14",
    "until": "2026-07-14",
    "why": "lab_reports rep-<date> ordering_doctor \"PATEL, ANITA\" for Quest 2025-01-14, 2025-07-08, 2026-01-13, 2026-07-14; report \"ORDERING PHYSICIAN: PATEL, ANITA\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Cholesterol, Total"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-07-09",
    "why": "lab_results lr-chol-<date> for 2022-01-11, 2022-07-12, 2023-01-10, 2023-07-11, 2024-01-09, 2024-07-09 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "CHOLESTEROL, TOTAL"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-07-14",
    "why": "lab_results lr-chol-<date> for 2025-01-14, 2025-07-08, 2026-01-13, 2026-07-14 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Cholesterol, Total"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-01-10",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2022-07-12, 2023-01-10; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Cholesterol, Total"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2023-07-11",
    "until": "2026-07-14",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" (Labcorp 2023-07-11, 2024-01-09, 2024-07-09) and \"PATEL, ANITA\" (Quest 2025-01-14, 2025-07-08, 2026-01-13, 2026-07-14); Labcorp and Quest name this test \"Cholesterol, Total\" / \"CHOLESTEROL, TOTAL\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Triglycerides"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-07-09",
    "why": "lab_results lr-tg-<date> for 2022-01-11, 2022-07-12, 2023-01-10, 2023-07-11, 2024-01-09, 2024-07-09 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "TRIGLYCERIDES"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-07-14",
    "why": "lab_results lr-tg-<date> for 2025-01-14, 2025-07-08, 2026-01-13, 2026-07-14 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Triglycerides"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-01-10",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2022-07-12, 2023-01-10; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Triglycerides"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2023-07-11",
    "until": "2026-07-14",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" (Labcorp 2023-07-11, 2024-01-09, 2024-07-09) and \"PATEL, ANITA\" (Quest 2025-01-14, 2025-07-08, 2026-01-13, 2026-07-14); Labcorp and Quest name this test \"Triglycerides\" / \"TRIGLYCERIDES\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "HDL Cholesterol"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-07-09",
    "why": "lab_results lr-hdl-<date> for 2022-01-11, 2022-07-12, 2023-01-10, 2023-07-11, 2024-01-09, 2024-07-09 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "HDL CHOLESTEROL"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-07-14",
    "why": "lab_results lr-hdl-<date> for 2025-01-14, 2025-07-08, 2026-01-13, 2026-07-14 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "HDL Cholesterol"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-01-10",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2022-07-12, 2023-01-10; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "HDL Cholesterol"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2023-07-11",
    "until": "2026-07-14",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" (Labcorp 2023-07-11, 2024-01-09, 2024-07-09) and \"PATEL, ANITA\" (Quest 2025-01-14, 2025-07-08, 2026-01-13, 2026-07-14); Labcorp and Quest name this test \"HDL Cholesterol\" / \"HDL CHOLESTEROL\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "LDL Chol Calc (NIH)"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-07-09",
    "why": "lab_results lr-ldl-<date> for 2022-01-11, 2022-07-12, 2023-01-10, 2023-07-11, 2024-01-09, 2024-07-09 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "LDL-CHOLESTEROL"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-07-14",
    "why": "lab_results lr-ldl-<date> for 2025-01-14, 2025-07-08, 2026-01-13, 2026-07-14 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "LDL Chol Calc (NIH)"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-01-10",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2022-07-12, 2023-01-10; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "LDL Chol Calc (NIH)"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2023-07-11",
    "until": "2024-07-09",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" for Labcorp 2023-07-11, 2024-01-09, 2024-07-09"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "LDL-CHOLESTEROL"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2025-01-14",
    "until": "2026-07-14",
    "why": "lab_reports rep-<date> ordering_doctor \"PATEL, ANITA\" for Quest 2025-01-14, 2025-07-08, 2026-01-13, 2026-07-14; report \"ORDERING PHYSICIAN: PATEL, ANITA\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "TSH"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-01-09",
    "why": "lab_results lr-tsh-<date> for 2022-01-11, 2023-01-10, 2024-01-09 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "TSH"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-01-13",
    "why": "lab_results lr-tsh-<date> for 2025-01-14, 2026-01-13 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "TSH"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-01-10",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2023-01-10; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "TSH"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2024-01-09",
    "until": "2026-01-13",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" (Labcorp 2024-01-09) and \"PATEL, ANITA\" (Quest 2025-01-14, 2026-01-13); Labcorp and Quest name this test \"TSH\" / \"TSH\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Microalbumin/Creatinine Ratio, Random Urine"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-01-09",
    "why": "lab_results lr-uacr-<date> for 2022-01-11, 2023-01-10, 2024-01-09 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "ALBUMIN/CREATININE RATIO, RANDOM URINE"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-01-13",
    "why": "lab_results lr-uacr-<date> for 2025-01-14, 2026-01-13 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Microalbumin/Creatinine Ratio, Random Urine"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-01-10",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2023-01-10; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Microalbumin/Creatinine Ratio, Random Urine"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2024-01-09",
    "until": "2024-01-09",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" for Labcorp 2024-01-09"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "ALBUMIN/CREATININE RATIO, RANDOM URINE"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2025-01-14",
    "until": "2026-01-13",
    "why": "lab_reports rep-<date> ordering_doctor \"PATEL, ANITA\" for Quest 2025-01-14, 2026-01-13; report \"ORDERING PHYSICIAN: PATEL, ANITA\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Hemoglobin"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Labcorp Wellington PSC"
    },
    "from": "2022-01-11",
    "until": "2024-01-09",
    "why": "lab_results lr-hgb-<date> for 2022-01-11, 2023-01-10, 2024-01-09 (lab_id cc-labcorp; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "HEMOGLOBIN"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Quest Diagnostics Royal Palm PSC"
    },
    "from": "2025-01-14",
    "until": "2026-01-13",
    "why": "lab_results lr-hgb-<date> for 2025-01-14, 2026-01-13 (lab_id cc-quest; reports rep-<date>)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Hemoglobin"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "from": "2022-01-11",
    "until": "2023-01-10",
    "why": "lab_reports rep-<date> ordering_doctor \"M RUIZ\" for 2022-01-11, 2023-01-10; Labcorp report \"Ordering Physician: M RUIZ\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "Hemoglobin"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "from": "2024-01-09",
    "until": "2026-01-13",
    "why": "lab_reports rep-<date> ordering_doctor \"A PATEL\" (Labcorp 2024-01-09) and \"PATEL, ANITA\" (Quest 2025-01-14, 2026-01-13); Labcorp and Quest name this test \"Hemoglobin\" / \"HEMOGLOBIN\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "HGB A1C"
    },
    "rel": "tested at",
    "b": {
      "kind": "clinic",
      "name": "Gulf Palms VA Clinic"
    },
    "from": "2022-06-15",
    "until": "2026-06-17",
    "why": "lab_results lr-va-a1c-2022-06-15 .. lr-va-a1c-2026-06-17 (lab_id cc-va-clinic; reports rep-va-*, ordering_doctor \"BRENNAN, HAROLD\")"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "HGB A1C"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Harold Brennan"
    },
    "from": "2022-06-15",
    "until": "2026-06-17",
    "why": "lab_results lr-va-a1c-2022-06-15 .. lr-va-a1c-2026-06-17 (lab_id cc-va-clinic; reports rep-va-*, ordering_doctor \"BRENNAN, HAROLD\")"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "LDL-CHOLESTEROL (CALC)"
    },
    "rel": "tested at",
    "b": {
      "kind": "clinic",
      "name": "Gulf Palms VA Clinic"
    },
    "from": "2022-06-15",
    "until": "2026-06-17",
    "why": "lab_results lr-va-ldl-2022-06-15 .. lr-va-ldl-2026-06-17 (lab_id cc-va-clinic; reports rep-va-*, ordering_doctor \"BRENNAN, HAROLD\")"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "LDL-CHOLESTEROL (CALC)"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Harold Brennan"
    },
    "from": "2022-06-15",
    "until": "2026-06-17",
    "why": "lab_results lr-va-ldl-2022-06-15 .. lr-va-ldl-2026-06-17 (lab_id cc-va-clinic; reports rep-va-*, ordering_doctor \"BRENNAN, HAROLD\")"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "HIV-1/2 AG/AB SCREEN (4TH GEN)"
    },
    "rel": "tested at",
    "b": {
      "kind": "clinic",
      "name": "Gulf Palms VA Clinic"
    },
    "from": "2023-06-14",
    "why": "lab_results lr-va-hiv-2023-06-14 (lab_id cc-va-clinic; report rep-va-2023-06-14); doc-va-bluebutton \"Ordering Provider: BRENNAN, HAROLD\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "HIV-1/2 AG/AB SCREEN (4TH GEN)"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Harold Brennan"
    },
    "from": "2023-06-14",
    "why": "lab_results lr-va-hiv-2023-06-14 (lab_id cc-va-clinic; report rep-va-2023-06-14); doc-va-bluebutton \"Ordering Provider: BRENNAN, HAROLD\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "HEPATITIS C AB"
    },
    "rel": "tested at",
    "b": {
      "kind": "clinic",
      "name": "Gulf Palms VA Clinic"
    },
    "from": "2023-06-14",
    "why": "lab_results lr-va-hcv-2023-06-14 (lab_id cc-va-clinic; report rep-va-2023-06-14); doc-va-bluebutton ordering provider BRENNAN"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "HEPATITIS C AB"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Harold Brennan"
    },
    "from": "2023-06-14",
    "why": "lab_results lr-va-hcv-2023-06-14 (lab_id cc-va-clinic; report rep-va-2023-06-14); doc-va-bluebutton ordering provider BRENNAN"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "CHLAMYDIA TRACHOMATIS RNA, TMA (URINE)"
    },
    "rel": "tested at",
    "b": {
      "kind": "clinic",
      "name": "Gulf Palms VA Clinic"
    },
    "from": "2023-06-14",
    "why": "lab_results lr-va-ct-2023-06-14 (lab_id cc-va-clinic); doc-va-bluebutton \"Ordering Provider: BRENNAN, HAROLD\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "CHLAMYDIA TRACHOMATIS RNA, TMA (URINE)"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Harold Brennan"
    },
    "from": "2023-06-14",
    "why": "lab_results lr-va-ct-2023-06-14 (lab_id cc-va-clinic); doc-va-bluebutton \"Ordering Provider: BRENNAN, HAROLD\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "NEISSERIA GONORRHOEAE RNA, TMA (URINE)"
    },
    "rel": "tested at",
    "b": {
      "kind": "clinic",
      "name": "Gulf Palms VA Clinic"
    },
    "from": "2023-06-14",
    "why": "lab_results lr-va-gc-2023-06-14 (lab_id cc-va-clinic); doc-va-bluebutton \"Ordering Provider: BRENNAN, HAROLD\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "NEISSERIA GONORRHOEAE RNA, TMA (URINE)"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Harold Brennan"
    },
    "from": "2023-06-14",
    "why": "lab_results lr-va-gc-2023-06-14 (lab_id cc-va-clinic); doc-va-bluebutton \"Ordering Provider: BRENNAN, HAROLD\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "25-HYDROXY VITAMIN D"
    },
    "rel": "tested at",
    "b": {
      "kind": "clinic",
      "name": "Gulf Palms VA Clinic"
    },
    "from": "2024-06-12",
    "why": "lab_results lr-va-vitd-2024-06-12 (lab_id cc-va-clinic; report rep-va-2024-06-12); doc-va-bluebutton ordering provider BRENNAN"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "25-HYDROXY VITAMIN D"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Harold Brennan"
    },
    "from": "2024-06-12",
    "why": "lab_results lr-va-vitd-2024-06-12 (lab_id cc-va-clinic; report rep-va-2024-06-12); doc-va-bluebutton ordering provider BRENNAN"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "FECAL IMMUNOCHEMICAL TEST (FIT)"
    },
    "rel": "tested at",
    "b": {
      "kind": "clinic",
      "name": "Gulf Palms VA Clinic"
    },
    "from": "2024-06-24",
    "until": "2025-06-30",
    "why": "lab_results lr-va-fit-2024-06-24 and lr-va-fit-2025-06-30 (lab_id cc-va-clinic); doc-va-bluebutton \"Ordering Provider: BRENNAN, HAROLD\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "lab_test",
      "name": "FECAL IMMUNOCHEMICAL TEST (FIT)"
    },
    "rel": "ordered by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Harold Brennan"
    },
    "from": "2024-06-24",
    "until": "2025-06-30",
    "why": "lab_results lr-va-fit-2024-06-24 and lr-va-fit-2025-06-30 (lab_id cc-va-clinic); doc-va-bluebutton \"Ordering Provider: BRENNAN, HAROLD\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "rel": "works at",
    "b": {
      "kind": "clinic",
      "name": "Ruiz Family Medicine"
    },
    "until": "2023-06-30",
    "why": "Ruiz visit notes doc-visit-pcp-2022-01-18 .. 2023-04-18 header \"RUIZ FAMILY MEDICINE\", \"Provider: Miguel Ruiz, MD\"; doc-msg-ruiz-retire-2023-05-01 retire June 30, 2023"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "rel": "works at",
    "b": {
      "kind": "clinic",
      "name": "Palm Crest Primary Care"
    },
    "why": "care_contacts cc-patel notes \"family medicine, Palm Crest Primary Care\"; doc-visit-pcp-2023-07-18 header"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Grace Okafor"
    },
    "rel": "works at",
    "b": {
      "kind": "clinic",
      "name": "Coastal Endocrine Associates"
    },
    "why": "care_contacts cc-okafor notes \"endocrinology, Coastal Endocrine Associates\"; doc-visit-endo-* header"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Daniel Kim"
    },
    "rel": "works at",
    "b": {
      "kind": "clinic",
      "name": "Clearview Eye Center"
    },
    "why": "care_contacts cc-kim notes \"eye doctor (ophthalmology), Clearview Eye Center\"; doc-visit-eye-* header"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Harold Brennan"
    },
    "rel": "works at",
    "b": {
      "kind": "clinic",
      "name": "Gulf Palms VA Clinic"
    },
    "why": "care_contacts cc-brennan notes \"VA primary care, Gulf Palms VA Clinic\"; doc-va-bluebutton \"Facility: GULF PALMS VA CLINIC ... Provider: BRENNAN, HAROLD MD\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Type 2 diabetes"
    },
    "until": "2023-06-30",
    "why": "Ruiz prescribed metformin (med-metformin500, reason diabetes); doc-visit-pcp-2022-04-19 assessment \"A1c improving slowly. Continue Glucophage\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "High blood pressure"
    },
    "until": "2023-06-30",
    "why": "Ruiz prescribed lisinopril (med-lisinopril, reason blood pressure); Ruiz visit notes \"Hypertension. BP ...\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Miguel Ruiz"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "High cholesterol"
    },
    "until": "2023-06-30",
    "why": "Ruiz prescribed atorvastatin (med-atorvastatin, reason cholesterol); doc-visit-pcp-2022-01-18 \"LDL 162. Start Lipitor\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Type 2 diabetes"
    },
    "why": "doc-visit-pcp-2023-07-18 assessment \"HbA1c 8.2% ... Increase metformin\"; med-metformin1000 prescriber cc-patel"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "High blood pressure"
    },
    "why": "doc-visit-pcp-2024-04-16 \"Start losartan 50 mg\"; med-losartan prescriber cc-patel, reason blood pressure"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "High cholesterol"
    },
    "why": "prescriptions rx-ator-mp prescriber cc-patel for med-atorvastatin (reason cholesterol)"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Anita Patel"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Dry cough"
    },
    "why": "doc-visit-pcp-2024-04-16 assessment \"Dry cough for 3 months ... Likely ACE inhibitor cough from lisinopril. Stop lisinopril\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Grace Okafor"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Type 2 diabetes"
    },
    "why": "doc-visit-endo-2024-02-06 consult for type 2 diabetes; med-sitagliptin and med-glargine prescriber cc-okafor, reason diabetes"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Daniel Kim"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Mild diabetic retinopathy, right eye"
    },
    "why": "doc-visit-eye-2025-06-03 IMPRESSION \"Mild nonproliferative diabetic retinopathy, right eye\" by Daniel Kim, MD; cond-npdr"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Harold Brennan"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Type 2 diabetes"
    },
    "why": "doc-va-bluebutton VA NOTES by BRENNAN, HAROLD MD, assessment \"DM2: A1c ...\" each year; VA problem list Type 2 diabetes, Provider BRENNAN"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "doctor",
      "name": "Dr. Harold Brennan"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "High blood pressure"
    },
    "why": "doc-va-bluebutton VA NOTES by BRENNAN, assessment \"HTN: ...\" (2022, 2023, 2024); problem list Essential hypertension, Provider BRENNAN"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "person",
      "name": "Rosa Delgado"
    },
    "rel": "covered by",
    "b": {
      "kind": "insurance",
      "name": "Seabright Health Plan"
    },
    "from": "2019-08-01",
    "until": "2024-12-31",
    "why": "coverages cov-employer start_on 2019-08-01 end_on 2024-12-31; doc-letter-seabright-term-2024 \"will end on 12/31/2024\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "person",
      "name": "Rosa Delgado"
    },
    "rel": "covered by",
    "b": {
      "kind": "insurance",
      "name": "Harborview Health"
    },
    "from": "2025-01-01",
    "why": "coverages cov-marketplace start_on 2025-01-01; doc-card-harborview-front-2025 \"Effective: 01/01/2025\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "person",
      "name": "Rosa Delgado"
    },
    "rel": "covered by",
    "b": {
      "kind": "insurance",
      "name": "VA health care"
    },
    "from": "1996-02-01",
    "why": "coverages cov-va (Veterans Health Administration, Priority Group 5) start_on 1996-02-01; doc-card-va"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "allergy",
      "name": "Sulfa drugs (sulfamethoxazole)"
    },
    "rel": "allergic to",
    "b": {
      "kind": "substance",
      "name": "Sulfa drugs (sulfamethoxazole)"
    },
    "why": "allergies alg-sulfa (rash); doc-va-bluebutton \"Allergy Name: SULFAMETHOXAZOLE\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "allergy",
      "name": "Lisinopril"
    },
    "rel": "allergic to",
    "b": {
      "kind": "medicine",
      "name": "Lisinopril"
    },
    "why": "allergies alg-lisinopril (type side_effect, dry cough, verified by doctor); doc-visit-pcp-2024-04-16 \"Added lisinopril (cough) to intolerances.\""
  },
  {
    "who": "rosa",
    "a": {
      "kind": "procedure",
      "name": "Emergency room visit: low blood sugar"
    },
    "rel": "done by",
    "b": {
      "kind": "hospital",
      "name": "St. Lucia Regional Medical Center"
    },
    "from": "2025-08-23",
    "why": "procedures proc-er-2025-08-23 facility \"St. Lucia Regional Medical Center\"; doc-er-2025-08-23"
  },
  {
    "who": "rosa",
    "a": {
      "kind": "procedure",
      "name": "Stool test for colon cancer (FIT)"
    },
    "rel": "done by",
    "b": {
      "kind": "clinic",
      "name": "Gulf Palms VA Clinic"
    },
    "from": "2024-06-24",
    "until": "2025-06-30",
    "why": "procedures proc-fit-2024 (2024-06-24) and proc-fit-2025 (2025-06-30) facility \"Gulf Palms VA Clinic\""
  },
  {
    "who": "leo",
    "a": {
      "kind": "medicine",
      "name": "Albuterol"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Maya Chen"
    },
    "from": "2019-04-01",
    "why": "medications med-leo-albuterol prescriber_id cc-chen; rx-leo-albuterol; doc-leo-bottle-albuterol-2026-03-02 \"DR MAYA CHEN\""
  },
  {
    "who": "leo",
    "a": {
      "kind": "medicine",
      "name": "Fluticasone"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Maya Chen"
    },
    "from": "2024-09-10",
    "why": "medications med-leo-fluticasone prescriber_id cc-chen; doc-leo-visit-2024-09-10 \"Start fluticasone HFA 44 mcg\"; rx-leo-fluticasone"
  },
  {
    "who": "leo",
    "a": {
      "kind": "medicine",
      "name": "Albuterol"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Sunbelt Pharmacy #212"
    },
    "why": "medications med-leo-albuterol pharmacy_id cc-leo-sunbelt; rx-leo-albuterol; doc-leo-receipt-2026-03-02"
  },
  {
    "who": "leo",
    "a": {
      "kind": "medicine",
      "name": "Fluticasone"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Sunbelt Pharmacy #212"
    },
    "why": "medications med-leo-fluticasone pharmacy_id cc-leo-sunbelt; rx-leo-fluticasone; doc-leo-receipt-2026-03-02"
  },
  {
    "who": "leo",
    "a": {
      "kind": "medicine",
      "name": "Albuterol"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Asthma"
    },
    "why": "medications med-leo-albuterol reason \"asthma\"; condition cond-leo-asthma"
  },
  {
    "who": "leo",
    "a": {
      "kind": "medicine",
      "name": "Fluticasone"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Asthma"
    },
    "why": "medications med-leo-fluticasone reason \"asthma (controller)\"; condition cond-leo-asthma"
  },
  {
    "who": "leo",
    "a": {
      "kind": "doctor",
      "name": "Dr. Maya Chen"
    },
    "rel": "works at",
    "b": {
      "kind": "clinic",
      "name": "Little Palms Pediatrics"
    },
    "why": "care_contacts cc-chen notes \"pediatrician, Little Palms Pediatrics\"; doc-leo-visit-* header"
  },
  {
    "who": "leo",
    "a": {
      "kind": "doctor",
      "name": "Dr. Maya Chen"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Asthma"
    },
    "why": "doc-leo-visit-2024-09-10 \"Assessment: Asthma, mild persistent, with flare\" by Maya Chen, MD; doc-leo-visit-2026-10-06 asthma check"
  },
  {
    "who": "leo",
    "a": {
      "kind": "person",
      "name": "Leo Delgado"
    },
    "rel": "covered by",
    "b": {
      "kind": "insurance",
      "name": "Florida Medicaid"
    },
    "from": "2014-10-01",
    "why": "coverages cov-leo-medicaid (Sunshine Kids Medicaid) start_on 2014-10-01; doc-leo-card-medicaid"
  },
  {
    "who": "leo",
    "a": {
      "kind": "allergy",
      "name": "Peanuts"
    },
    "rel": "allergic to",
    "b": {
      "kind": "substance",
      "name": "Peanuts"
    },
    "why": "allergies alg-leo-peanut (severe, hives and throat swelling); doc-leo-action-plan-2024-09-10"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Warfarin"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Samuel Hale"
    },
    "from": "2019-03-01",
    "until": "2024-02-12",
    "why": "medications med-w-warfarin prescriber_id cc-w-hale-cardio"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Warfarin"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Larkspur Pharmacy"
    },
    "why": "medications med-w-warfarin pharmacy_id cc-w-larkspur"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Warfarin"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Atrial fibrillation"
    },
    "why": "medications med-w-warfarin reason \"atrial fibrillation (blood thinner)\""
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Apixaban"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Samuel Hale"
    },
    "from": "2024-02-12",
    "why": "medications med-w-apixaban prescriber_id cc-w-hale-cardio"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Apixaban"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Larkspur Pharmacy"
    },
    "why": "medications med-w-apixaban pharmacy_id cc-w-larkspur"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Apixaban"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Atrial fibrillation"
    },
    "why": "medications med-w-apixaban reason \"atrial fibrillation (blood thinner)\""
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Furosemide"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Samuel Hale"
    },
    "from": "2020-05-01",
    "until": "2025-06-03",
    "why": "medications med-w-furosemide prescriber_id cc-w-hale-cardio"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Furosemide"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Larkspur Pharmacy"
    },
    "why": "medications med-w-furosemide pharmacy_id cc-w-larkspur"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Furosemide"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Heart failure with reduced ejection fraction"
    },
    "why": "medications med-w-furosemide reason \"heart failure (fluid)\""
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Torsemide"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Samuel Hale"
    },
    "from": "2025-06-03",
    "why": "medications med-w-torsemide prescriber_id cc-w-hale-cardio"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Torsemide"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Larkspur Pharmacy"
    },
    "why": "medications med-w-torsemide pharmacy_id cc-w-larkspur"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Torsemide"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Heart failure with reduced ejection fraction"
    },
    "why": "medications med-w-torsemide reason \"heart failure (fluid)\""
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Metoprolol"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Samuel Hale"
    },
    "from": "2019-03-01",
    "why": "medications med-w-metoprolol prescriber_id cc-w-hale-cardio"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Metoprolol"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Larkspur Pharmacy"
    },
    "why": "medications med-w-metoprolol pharmacy_id cc-w-larkspur"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Metoprolol"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Heart failure with reduced ejection fraction"
    },
    "why": "medications med-w-metoprolol reason \"heart failure and heart rate\""
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Sacubitril / Valsartan"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Samuel Hale"
    },
    "from": "2023-01-10",
    "why": "medications med-w-entresto prescriber_id cc-w-hale-cardio"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Sacubitril / Valsartan"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Larkspur Pharmacy"
    },
    "why": "medications med-w-entresto pharmacy_id cc-w-larkspur"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Sacubitril / Valsartan"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Heart failure with reduced ejection fraction"
    },
    "why": "medications med-w-entresto reason \"heart failure\""
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Allopurinol"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Lucille Moreau"
    },
    "from": "2022-08-01",
    "why": "medications med-w-allopurinol prescriber_id cc-w-moreau"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Allopurinol"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Larkspur Pharmacy"
    },
    "why": "medications med-w-allopurinol pharmacy_id cc-w-larkspur"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Allopurinol"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Gout"
    },
    "why": "medications med-w-allopurinol reason \"gout\""
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Colchicine"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Lucille Moreau"
    },
    "from": "2022-07-20",
    "until": "2022-09-01",
    "why": "medications med-w-colchicine prescriber_id cc-w-moreau"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Colchicine"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Larkspur Pharmacy"
    },
    "why": "medications med-w-colchicine pharmacy_id cc-w-larkspur"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Colchicine"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Gout"
    },
    "why": "medications med-w-colchicine reason \"gout flare\""
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Potassium chloride"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Samuel Hale"
    },
    "from": "2020-05-01",
    "why": "medications med-w-kcl prescriber_id cc-w-hale-cardio"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Potassium chloride"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Larkspur Pharmacy"
    },
    "why": "medications med-w-kcl pharmacy_id cc-w-larkspur"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Ondansetron"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Lucille Moreau"
    },
    "from": "2025-02-01",
    "until": "2025-03-01",
    "why": "medications med-w-ondansetron prescriber_id cc-w-moreau"
  },
  {
    "who": "walt",
    "a": {
      "kind": "medicine",
      "name": "Ondansetron"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "Larkspur Pharmacy"
    },
    "why": "medications med-w-ondansetron pharmacy_id cc-w-larkspur"
  },
  {
    "who": "walt",
    "a": {
      "kind": "lab_test",
      "name": "Creatinine"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Tidewater Labs"
    },
    "why": "lab_results lr-w-creat-2024-03-04, lr-w-creat-2025-03-10, lr-w-creat-2026-10-05 lab_id cc-w-tidewater"
  },
  {
    "who": "walt",
    "a": {
      "kind": "lab_test",
      "name": "eGFR"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Tidewater Labs"
    },
    "why": "lab_results lr-w-egfr-2024-03-04, lr-w-egfr-2025-03-10, lr-w-egfr-2026-10-05 lab_id cc-w-tidewater"
  },
  {
    "who": "walt",
    "a": {
      "kind": "lab_test",
      "name": "INR"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Tidewater Labs"
    },
    "why": "lab_results lr-w-inr-2023-06-12, lr-w-inr-2023-11-06, lr-w-inr-2024-01-22 lab_id cc-w-tidewater"
  },
  {
    "who": "walt",
    "a": {
      "kind": "lab_test",
      "name": "Uric acid"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Tidewater Labs"
    },
    "why": "lab_results lr-w-uric-2022-07-20, lr-w-uric-2026-03-09 lab_id cc-w-tidewater"
  },
  {
    "who": "walt",
    "a": {
      "kind": "lab_test",
      "name": "BNP (B-type natriuretic peptide)"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Tidewater Labs"
    },
    "why": "lab_results lr-w-bnp-2026-09-02 lab_id cc-w-tidewater"
  },
  {
    "who": "walt",
    "a": {
      "kind": "lab_test",
      "name": "Potassium"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Tidewater Labs"
    },
    "why": "lab_results lr-w-k-2026-10-05 lab_id cc-w-tidewater"
  },
  {
    "who": "walt",
    "a": {
      "kind": "lab_test",
      "name": "HIV-1/2 antigen/antibody screen"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Tidewater Labs"
    },
    "why": "lab_results lr-w-hiv-2025-04-14 lab_id cc-w-tidewater"
  },
  {
    "who": "walt",
    "a": {
      "kind": "lab_test",
      "name": "Hepatitis C antibody"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Tidewater Labs"
    },
    "why": "lab_results lr-w-hcv-2025-04-14 lab_id cc-w-tidewater"
  },
  {
    "who": "walt",
    "a": {
      "kind": "lab_test",
      "name": "Urine drug screen (9 panel)"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Tidewater Labs"
    },
    "why": "lab_results lr-w-uds-2026-02-17 lab_id cc-w-tidewater"
  },
  {
    "who": "walt",
    "a": {
      "kind": "doctor",
      "name": "Dr. Samuel Hale"
    },
    "rel": "works at",
    "b": {
      "kind": "clinic",
      "name": "Bayview Heart Clinic"
    },
    "why": "care_contacts cc-w-hale-cardio notes \"cardiology, Bayview Heart Clinic\"; doc-w-cardio-* header"
  },
  {
    "who": "walt",
    "a": {
      "kind": "doctor",
      "name": "Dr. Rebecca Hale"
    },
    "rel": "works at",
    "b": {
      "kind": "clinic",
      "name": "Bayview Kidney Care"
    },
    "why": "care_contacts cc-w-hale-neph notes \"nephrology (kidney doctor), Bayview Kidney Care\"; doc-w-neph-2026-05-20 header"
  },
  {
    "who": "walt",
    "a": {
      "kind": "doctor",
      "name": "Dr. Lucille Moreau"
    },
    "rel": "works at",
    "b": {
      "kind": "clinic",
      "name": "Harbor Point Primary Care"
    },
    "why": "care_contacts cc-w-moreau notes \"internal medicine, Harbor Point Primary Care\"; doc-w-gout-2022-07-20 header"
  },
  {
    "who": "walt",
    "a": {
      "kind": "doctor",
      "name": "Dr. Samuel Hale"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Heart failure with reduced ejection fraction"
    },
    "why": "doc-w-cardio-2025-06-03 and doc-w-cardio-2026-09-14 heart failure follow-up by Samuel Hale, MD; prescribes furosemide/torsemide/metoprolol/Entresto for HF"
  },
  {
    "who": "walt",
    "a": {
      "kind": "doctor",
      "name": "Dr. Samuel Hale"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Atrial fibrillation"
    },
    "why": "doc-w-cardio-2024-02-12 \"atrial fibrillation follow-up, anticoagulation\" by Samuel Hale, MD; prescribes warfarin/apixaban"
  },
  {
    "who": "walt",
    "a": {
      "kind": "doctor",
      "name": "Dr. Rebecca Hale"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Chronic kidney disease, stage 3b"
    },
    "why": "doc-w-neph-2026-05-20 \"Assessment: Chronic kidney disease stage 3b, stable.\" by Rebecca Hale, MD"
  },
  {
    "who": "walt",
    "a": {
      "kind": "doctor",
      "name": "Dr. Lucille Moreau"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Gout"
    },
    "why": "doc-w-gout-2022-07-20 \"Gouty arthritis flare\" by Lucille Moreau, MD; prescribes allopurinol and colchicine for gout"
  },
  {
    "who": "joan",
    "a": {
      "kind": "medicine",
      "name": "Alendronate"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Osteoporosis"
    },
    "why": "medications med-j-alendronate reason \"osteoporosis\"; condition cond-j-osteo"
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Levothyroxine"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Marcus Webb"
    },
    "from": "2025-01-05",
    "why": "medications med-n-levo prescriber_id cc-n-webb"
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Levothyroxine"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "CareRite Pharmacy"
    },
    "why": "medications med-n-levo pharmacy_id cc-n-carerite"
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Levothyroxine"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Hypothyroidism"
    },
    "why": "medications med-n-levo reason \"hypothyroidism\""
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Prenatal vitamin"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Elena Vidal"
    },
    "from": "2026-06-10",
    "why": "medications med-n-prenatal prescriber_id cc-n-vidal"
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Prenatal vitamin"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "CareRite Pharmacy"
    },
    "why": "medications med-n-prenatal pharmacy_id cc-n-carerite"
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Prenatal vitamin"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Pregnancy"
    },
    "why": "medications med-n-prenatal reason \"pregnancy\""
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Labetalol"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Elena Vidal"
    },
    "from": "2026-09-22",
    "why": "medications med-n-labetalol prescriber_id cc-n-vidal"
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Labetalol"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "CareRite Pharmacy"
    },
    "why": "medications med-n-labetalol pharmacy_id cc-n-carerite"
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Labetalol"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Gestational hypertension"
    },
    "why": "medications med-n-labetalol reason \"high blood pressure in pregnancy (doc-n-ob-2026-09-22 assessment gestational hypertension, \"start labetalol\")\""
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Ondansetron"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Elena Vidal"
    },
    "from": "2026-06-10",
    "until": "2026-08-15",
    "why": "medications med-n-ondansetron prescriber_id cc-n-vidal"
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Ondansetron"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "CareRite Pharmacy"
    },
    "why": "medications med-n-ondansetron pharmacy_id cc-n-carerite"
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Ferrous sulfate"
    },
    "rel": "prescribed by",
    "b": {
      "kind": "doctor",
      "name": "Dr. Elena Vidal"
    },
    "from": "2026-09-22",
    "why": "medications med-n-iron prescriber_id cc-n-vidal"
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Ferrous sulfate"
    },
    "rel": "filled at",
    "b": {
      "kind": "pharmacy",
      "name": "CareRite Pharmacy"
    },
    "why": "medications med-n-iron pharmacy_id cc-n-carerite"
  },
  {
    "who": "nina",
    "a": {
      "kind": "medicine",
      "name": "Ferrous sulfate"
    },
    "rel": "for",
    "b": {
      "kind": "condition",
      "name": "Iron deficiency anemia"
    },
    "why": "medications med-n-iron reason \"iron deficiency anemia\""
  },
  {
    "who": "nina",
    "a": {
      "kind": "lab_test",
      "name": "hCG, quantitative (pregnancy test)"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Biscayne Lab Services"
    },
    "why": "lab_results lr-n-hcg-2026-06-10 lab_id cc-n-lab"
  },
  {
    "who": "nina",
    "a": {
      "kind": "lab_test",
      "name": "RPR (syphilis screen)"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Biscayne Lab Services"
    },
    "why": "lab_results lr-n-rpr-2026-06-10 lab_id cc-n-lab"
  },
  {
    "who": "nina",
    "a": {
      "kind": "lab_test",
      "name": "HIV-1/2 antigen/antibody screen"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Biscayne Lab Services"
    },
    "why": "lab_results lr-n-hiv-2026-06-10 lab_id cc-n-lab"
  },
  {
    "who": "nina",
    "a": {
      "kind": "lab_test",
      "name": "Chlamydia trachomatis NAAT"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Biscayne Lab Services"
    },
    "why": "lab_results lr-n-ct-2026-06-10 lab_id cc-n-lab"
  },
  {
    "who": "nina",
    "a": {
      "kind": "lab_test",
      "name": "TSH"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Biscayne Lab Services"
    },
    "why": "lab_results lr-n-tsh-2025-11-04, lr-n-tsh-2026-06-10 lab_id cc-n-lab"
  },
  {
    "who": "nina",
    "a": {
      "kind": "lab_test",
      "name": "Hemoglobin"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Biscayne Lab Services"
    },
    "why": "lab_results lr-n-hgb-2026-09-22 lab_id cc-n-lab"
  },
  {
    "who": "nina",
    "a": {
      "kind": "lab_test",
      "name": "Ferritin"
    },
    "rel": "tested at",
    "b": {
      "kind": "lab",
      "name": "Biscayne Lab Services"
    },
    "why": "lab_results lr-n-ferritin-2026-09-22 lab_id cc-n-lab"
  },
  {
    "who": "nina",
    "a": {
      "kind": "doctor",
      "name": "Dr. Elena Vidal"
    },
    "rel": "works at",
    "b": {
      "kind": "clinic",
      "name": "Bayfront Women's Health"
    },
    "why": "care_contacts cc-n-vidal notes \"obstetrics and gynecology, Bayfront Women's Health\"; doc-n-ob-2026-09-22 header"
  },
  {
    "who": "nina",
    "a": {
      "kind": "doctor",
      "name": "Dr. Marcus Webb"
    },
    "rel": "works at",
    "b": {
      "kind": "clinic",
      "name": "Riverside Family Clinic"
    },
    "why": "care_contacts cc-n-webb notes \"family medicine, Riverside Family Clinic\"; doc-n-pcp-2025-11-04 header"
  },
  {
    "who": "nina",
    "a": {
      "kind": "doctor",
      "name": "Dr. Marcus Webb"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Hypothyroidism"
    },
    "why": "doc-n-pcp-2025-11-04 \"Hypothyroidism. TSH 5.6 ... increase levothyroxine\" by Marcus Webb, MD; med-n-levo prescriber cc-n-webb"
  },
  {
    "who": "nina",
    "a": {
      "kind": "doctor",
      "name": "Dr. Elena Vidal"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Pregnancy"
    },
    "why": "doc-n-ob-2026-09-22 \"Prenatal visit, 20 weeks pregnant\" by Elena Vidal, MD; med-n-prenatal prescriber cc-n-vidal, reason pregnancy"
  },
  {
    "who": "nina",
    "a": {
      "kind": "doctor",
      "name": "Dr. Elena Vidal"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Gestational hypertension"
    },
    "why": "doc-n-ob-2026-09-22 \"Assessment: gestational hypertension\" ... \"start labetalol\" by Elena Vidal, MD"
  },
  {
    "who": "nina",
    "a": {
      "kind": "doctor",
      "name": "Dr. Elena Vidal"
    },
    "rel": "treats",
    "b": {
      "kind": "condition",
      "name": "Iron deficiency anemia"
    },
    "why": "doc-n-ob-2026-09-22 \"iron deficiency anemia (Hgb 10.4, ferritin 9)\" ... \"Start ferrous sulfate\" by Elena Vidal, MD"
  }
];

export const TRUTH_THINGS: TruthThing[] = [
  {
    "who": "rosa",
    "kind": "medicine",
    "name": "Metformin",
    "state": "current",
    "why": "med-metformin1000 taking yes, no stop (500 mg row med-metformin500 stopped 2023-07-18 when the dose went up); doc-note-medlist-2026-12-11 \"metformin 1000 twice daily\""
  },
  {
    "who": "rosa",
    "kind": "medicine",
    "name": "Lisinopril",
    "state": "former",
    "why": "med-lisinopril stopped_on 2024-04-16, stop_reason side_effect: dry cough; doc-visit-pcp-2024-04-16"
  },
  {
    "who": "rosa",
    "kind": "medicine",
    "name": "Losartan",
    "state": "current",
    "why": "med-losartan started 2024-04-16, no stop; doc-note-medlist-2026-12-11"
  },
  {
    "who": "rosa",
    "kind": "medicine",
    "name": "Atorvastatin",
    "state": "current",
    "why": "med-atorvastatin no stop; doc-visit-pcp-2026-11-10 \"Continue ... atorvastatin 40 mg\""
  },
  {
    "who": "rosa",
    "kind": "medicine",
    "name": "Sitagliptin",
    "state": "current",
    "why": "med-sitagliptin no stop; doc-visit-endo-2026-12-08 \"Continue ... Januvia 100 mg daily\""
  },
  {
    "who": "rosa",
    "kind": "medicine",
    "name": "Insulin glargine",
    "state": "current",
    "why": "med-glargine no stop; doc-visit-endo-2026-12-08 \"Continue Lantus 12 units at bedtime\""
  },
  {
    "who": "rosa",
    "kind": "medicine",
    "name": "Aspirin",
    "state": "current",
    "why": "med-aspirin (otc) no stop; doc-note-medlist-2026-12-11 \"aspirin 81\""
  },
  {
    "who": "rosa",
    "kind": "supplement",
    "name": "Vitamin D3",
    "state": "current",
    "why": "med-vitd kind supplement, no stop; doc-va-bluebutton CHOLECALCIFEROL Status ACTIVE"
  },
  {
    "who": "rosa",
    "kind": "medicine",
    "name": "Glucose tablets",
    "state": "current",
    "why": "med-glucose-tabs taking as_needed, no stop; doc-note-medlist-2026-12-11 \"glucose tabs if under 70\""
  },
  {
    "who": "rosa",
    "kind": "condition",
    "name": "Type 2 diabetes",
    "state": "current",
    "why": "conditions cond-t2d clinical_status active"
  },
  {
    "who": "rosa",
    "kind": "condition",
    "name": "High blood pressure",
    "state": "current",
    "why": "conditions cond-htn clinical_status active"
  },
  {
    "who": "rosa",
    "kind": "condition",
    "name": "High cholesterol",
    "state": "current",
    "why": "conditions cond-hld clinical_status active"
  },
  {
    "who": "rosa",
    "kind": "condition",
    "name": "Dry cough",
    "state": "former",
    "why": "conditions cond-cough clinical_status resolved, resolved_on 2024-06"
  },
  {
    "who": "rosa",
    "kind": "condition",
    "name": "Mild diabetic retinopathy, right eye",
    "state": "current",
    "why": "conditions cond-npdr clinical_status active; doc-visit-eye-2026-05-19 \"stable\""
  },
  {
    "who": "rosa",
    "kind": "doctor",
    "name": "Dr. Miguel Ruiz",
    "state": "former",
    "why": "care_contacts cc-ruiz active 0, ended_on 2023-06, end_reason retired"
  },
  {
    "who": "rosa",
    "kind": "doctor",
    "name": "Dr. Anita Patel",
    "state": "current",
    "why": "care_contacts cc-patel active 1, is_primary 1 (cc-patel-dup \"Anita Patel MD\" is the same doctor)"
  },
  {
    "who": "rosa",
    "kind": "doctor",
    "name": "Dr. Grace Okafor",
    "state": "current",
    "why": "care_contacts cc-okafor active 1; last visit doc-visit-endo-2026-12-08"
  },
  {
    "who": "rosa",
    "kind": "doctor",
    "name": "Dr. Daniel Kim",
    "state": "current",
    "why": "care_contacts cc-kim active 1; open order ord-eye-2027"
  },
  {
    "who": "rosa",
    "kind": "doctor",
    "name": "Dr. Harold Brennan",
    "state": "current",
    "why": "care_contacts cc-brennan active 1; scheduled ev-va-2027-06-16"
  },
  {
    "who": "rosa",
    "kind": "pharmacy",
    "name": "Sunbelt Pharmacy #212",
    "state": "former",
    "why": "care_contacts cc-sunbelt active 0, ended_on 2025-03, end_reason \"switched to mail order with the new insurance\""
  },
  {
    "who": "rosa",
    "kind": "pharmacy",
    "name": "MedPost Mail Pharmacy",
    "state": "current",
    "why": "care_contacts cc-medpost active 1; latest shipment doc-mailorder-2026-12-07"
  },
  {
    "who": "rosa",
    "kind": "lab",
    "name": "Labcorp Wellington PSC",
    "state": "former",
    "why": "last Labcorp draw 2024-10-08 (rep-2024-10-08); doc-visit-pcp-2025-01-21 \"Labs now go to Quest\"; doc-es-2025-01-22 \"ahora son en Quest, no en Labcorp\""
  },
  {
    "who": "rosa",
    "kind": "lab",
    "name": "Quest Diagnostics Royal Palm PSC",
    "state": "current",
    "why": "care_contacts cc-quest; draws 2025-01-14 .. 2026-11-03; open order ord-a1c-2027 to cc-quest"
  },
  {
    "who": "rosa",
    "kind": "clinic",
    "name": "Gulf Palms VA Clinic",
    "state": "current",
    "why": "care_contacts cc-va-clinic; scheduled ev-va-lab-2027-01-12"
  },
  {
    "who": "rosa",
    "kind": "clinic",
    "name": "Ruiz Family Medicine",
    "state": "former",
    "why": "doc-msg-ruiz-retire-2023-05-01 Dr. Ruiz retires June 30, 2023, records transferred to Palm Crest"
  },
  {
    "who": "rosa",
    "kind": "clinic",
    "name": "Palm Crest Primary Care",
    "state": "current",
    "why": "cc-patel notes; doc-visit-pcp-2026-11-10"
  },
  {
    "who": "rosa",
    "kind": "clinic",
    "name": "Coastal Endocrine Associates",
    "state": "current",
    "why": "cc-okafor notes; doc-visit-endo-2026-12-08"
  },
  {
    "who": "rosa",
    "kind": "clinic",
    "name": "Clearview Eye Center",
    "state": "current",
    "why": "cc-kim notes; doc-visit-eye-2026-05-19"
  },
  {
    "who": "rosa",
    "kind": "hospital",
    "name": "St. Lucia Regional Medical Center",
    "state": "current",
    "why": "care_contacts cc-er (kind hospital), no end recorded; one ER visit ev-er-2025-08-23"
  },
  {
    "who": "rosa",
    "kind": "insurance",
    "name": "Seabright Health Plan",
    "state": "former",
    "why": "coverages cov-employer end_on 2024-12-31; doc-letter-seabright-term-2024"
  },
  {
    "who": "rosa",
    "kind": "insurance",
    "name": "Harborview Health",
    "state": "current",
    "why": "coverages cov-marketplace start_on 2025-01-01, no end"
  },
  {
    "who": "rosa",
    "kind": "insurance",
    "name": "VA health care",
    "state": "current",
    "why": "coverages cov-va rank 2, no end"
  },
  {
    "who": "leo",
    "kind": "medicine",
    "name": "Albuterol",
    "state": "current",
    "why": "med-leo-albuterol taking yes, no stop; doc-leo-visit-2026-10-06 \"albuterol as needed before sports\""
  },
  {
    "who": "leo",
    "kind": "medicine",
    "name": "Fluticasone",
    "state": "current",
    "why": "med-leo-fluticasone no stop; doc-leo-msg-chen-2026-10-08 \"Keep the controller inhaler (fluticasone)\""
  },
  {
    "who": "leo",
    "kind": "condition",
    "name": "Asthma",
    "state": "current",
    "why": "conditions cond-leo-asthma clinical_status active"
  },
  {
    "who": "leo",
    "kind": "doctor",
    "name": "Dr. Maya Chen",
    "state": "current",
    "why": "care_contacts cc-chen active 1, is_primary 1"
  },
  {
    "who": "leo",
    "kind": "pharmacy",
    "name": "Sunbelt Pharmacy #212",
    "state": "current",
    "why": "care_contacts cc-leo-sunbelt (Leo's own row, no end); fill ev-leo-fill-2026-03-02"
  },
  {
    "who": "leo",
    "kind": "clinic",
    "name": "Little Palms Pediatrics",
    "state": "current",
    "why": "cc-chen notes; doc-leo-visit-2026-10-06"
  },
  {
    "who": "leo",
    "kind": "insurance",
    "name": "Florida Medicaid",
    "state": "current",
    "why": "coverages cov-leo-medicaid, no end"
  },
  {
    "who": "walt",
    "kind": "medicine",
    "name": "Warfarin",
    "state": "former",
    "why": "medications med-w-warfarin stopped_on 2024-02-12"
  },
  {
    "who": "walt",
    "kind": "medicine",
    "name": "Apixaban",
    "state": "current",
    "why": "medications med-w-apixaban taking yes, no stop"
  },
  {
    "who": "walt",
    "kind": "medicine",
    "name": "Furosemide",
    "state": "former",
    "why": "medications med-w-furosemide stopped_on 2025-06-03"
  },
  {
    "who": "walt",
    "kind": "medicine",
    "name": "Torsemide",
    "state": "current",
    "why": "medications med-w-torsemide taking yes, no stop"
  },
  {
    "who": "walt",
    "kind": "medicine",
    "name": "Metoprolol",
    "state": "current",
    "why": "medications med-w-metoprolol taking yes, no stop"
  },
  {
    "who": "walt",
    "kind": "medicine",
    "name": "Sacubitril / Valsartan",
    "state": "current",
    "why": "medications med-w-entresto taking yes, no stop"
  },
  {
    "who": "walt",
    "kind": "medicine",
    "name": "Allopurinol",
    "state": "current",
    "why": "medications med-w-allopurinol taking yes, no stop"
  },
  {
    "who": "walt",
    "kind": "medicine",
    "name": "Colchicine",
    "state": "former",
    "why": "medications med-w-colchicine stopped_on 2022-09-01"
  },
  {
    "who": "walt",
    "kind": "medicine",
    "name": "Potassium chloride",
    "state": "current",
    "why": "medications med-w-kcl taking yes, no stop"
  },
  {
    "who": "walt",
    "kind": "medicine",
    "name": "Ondansetron",
    "state": "former",
    "why": "medications med-w-ondansetron stopped_on 2025-03-01"
  },
  {
    "who": "walt",
    "kind": "condition",
    "name": "Heart failure with reduced ejection fraction",
    "state": "current",
    "why": "conditions cond-w-hf clinical_status active"
  },
  {
    "who": "walt",
    "kind": "condition",
    "name": "Atrial fibrillation",
    "state": "current",
    "why": "conditions cond-w-afib clinical_status active"
  },
  {
    "who": "walt",
    "kind": "condition",
    "name": "Chronic kidney disease, stage 3b",
    "state": "current",
    "why": "conditions cond-w-ckd clinical_status active"
  },
  {
    "who": "walt",
    "kind": "condition",
    "name": "Gout",
    "state": "current",
    "why": "conditions cond-w-gout clinical_status active"
  },
  {
    "who": "walt",
    "kind": "doctor",
    "name": "Dr. Samuel Hale",
    "state": "current",
    "why": "care_contacts cc-w-hale-cardio active 1; next visit 12/16/2026 per doc-w-medicare-summary-2026-11-30"
  },
  {
    "who": "walt",
    "kind": "doctor",
    "name": "Dr. Rebecca Hale",
    "state": "current",
    "why": "care_contacts cc-w-hale-neph active 1"
  },
  {
    "who": "walt",
    "kind": "doctor",
    "name": "Dr. Lucille Moreau",
    "state": "current",
    "why": "care_contacts cc-w-moreau active 1, is_primary 1"
  },
  {
    "who": "walt",
    "kind": "pharmacy",
    "name": "Larkspur Pharmacy",
    "state": "current",
    "why": "care_contacts cc-w-larkspur active 1"
  },
  {
    "who": "walt",
    "kind": "lab",
    "name": "Tidewater Labs",
    "state": "current",
    "why": "care_contacts cc-w-tidewater; latest result 2026-10-05"
  },
  {
    "who": "walt",
    "kind": "clinic",
    "name": "Bayview Heart Clinic",
    "state": "current",
    "why": "cc-w-hale-cardio notes"
  },
  {
    "who": "walt",
    "kind": "clinic",
    "name": "Bayview Kidney Care",
    "state": "current",
    "why": "cc-w-hale-neph notes"
  },
  {
    "who": "walt",
    "kind": "clinic",
    "name": "Harbor Point Primary Care",
    "state": "current",
    "why": "cc-w-moreau notes"
  },
  {
    "who": "joan",
    "kind": "medicine",
    "name": "Alendronate",
    "state": "current",
    "why": "medications med-j-alendronate taking yes, no stop"
  },
  {
    "who": "joan",
    "kind": "condition",
    "name": "Osteoporosis",
    "state": "current",
    "why": "conditions cond-j-osteo clinical_status active"
  },
  {
    "who": "nina",
    "kind": "medicine",
    "name": "Levothyroxine",
    "state": "current",
    "why": "medications med-n-levo taking yes, no stop"
  },
  {
    "who": "nina",
    "kind": "medicine",
    "name": "Prenatal vitamin",
    "state": "current",
    "why": "medications med-n-prenatal taking yes, no stop"
  },
  {
    "who": "nina",
    "kind": "medicine",
    "name": "Labetalol",
    "state": "current",
    "why": "medications med-n-labetalol taking yes, no stop"
  },
  {
    "who": "nina",
    "kind": "medicine",
    "name": "Ondansetron",
    "state": "former",
    "why": "medications med-n-ondansetron stopped_on 2026-08-15"
  },
  {
    "who": "nina",
    "kind": "medicine",
    "name": "Ferrous sulfate",
    "state": "current",
    "why": "medications med-n-iron taking yes, no stop"
  },
  {
    "who": "nina",
    "kind": "condition",
    "name": "Hypothyroidism",
    "state": "current",
    "why": "conditions cond-n-hypothyroid clinical_status active"
  },
  {
    "who": "nina",
    "kind": "condition",
    "name": "Pregnancy",
    "state": "current",
    "why": "conditions cond-n-preg clinical_status active, since 2026-05"
  },
  {
    "who": "nina",
    "kind": "condition",
    "name": "Gestational hypertension",
    "state": "current",
    "why": "conditions cond-n-ghtn clinical_status active"
  },
  {
    "who": "nina",
    "kind": "condition",
    "name": "Iron deficiency anemia",
    "state": "current",
    "why": "conditions cond-n-anemia clinical_status active"
  },
  {
    "who": "nina",
    "kind": "doctor",
    "name": "Dr. Elena Vidal",
    "state": "current",
    "why": "care_contacts cc-n-vidal active 1"
  },
  {
    "who": "nina",
    "kind": "doctor",
    "name": "Dr. Marcus Webb",
    "state": "current",
    "why": "care_contacts cc-n-webb active 1, is_primary 1"
  },
  {
    "who": "nina",
    "kind": "pharmacy",
    "name": "CareRite Pharmacy",
    "state": "current",
    "why": "care_contacts cc-n-carerite active 1"
  },
  {
    "who": "nina",
    "kind": "lab",
    "name": "Biscayne Lab Services",
    "state": "current",
    "why": "care_contacts cc-n-lab"
  },
  {
    "who": "nina",
    "kind": "clinic",
    "name": "Bayfront Women's Health",
    "state": "current",
    "why": "cc-n-vidal notes"
  },
  {
    "who": "nina",
    "kind": "clinic",
    "name": "Riverside Family Clinic",
    "state": "current",
    "why": "cc-n-webb notes"
  }
];

/*
 * Unsure (left out on purpose; decide before grading on these):
 *
 * ROSA
 * - Device supplies are rows in medications but are not medicines: med-pen-needles (Pen needles 32G 4 mm; prescriber cc-okafor,
 *   pharmacy cc-medpost, reason "insulin") and med-strips (Glucose test strips; prescriber cc-brennan, no pharmacy row, VA CMOP MAIL
 *   per doc-va-bluebutton). If the graph treats them as medicines, they are current, prescribed by Okafor / Brennan.
 * - Metformin is one medicine with two dose rows: med-metformin500 (former, stopped 2023-07-18) and med-metformin1000 (current),
 *   plus the duplicate bottle row med-metformin1000-bottle. Listed once as current; a per-dose graph would have a former 500 mg node.
 * - Aspirin reason "heart": not a recorded condition of hers (cond-fh-heart is her mother's heart disease, family history). No "for" link.
 * - Vitamin D3 reason "low vitamin D": the conditions table has no vitamin D deficiency row, but the VA problem list in
 *   doc-va-bluebutton has "Vitamin D deficiency" (E55.9, ACTIVE). If problem-list entries count as conditions, add
 *   Vitamin D3 -for-> Vitamin D deficiency and Brennan -treats-> Vitamin D deficiency.
 * - Other VA problem-list-only diagnoses (doc-va-bluebutton): Obesity (E66.9, ACTIVE) and "Hypoglycemia due to insulin, history of"
 *   (E11.649, INACTIVE; also the ER diagnosis in doc-er-2025-08-23). Not in the conditions table, so not listed.
 * - Family history "Heart disease (mother)" (cond-fh-heart) is not Rosa's own condition; not listed as a thing.
 * - Glucose tablets: medication row prescriber is the hospital (cc-er); the discharge paper doc-discharge-2025-08-24 is signed by
 *   "Samuel Ortiz, MD" (ER attending), who is not a care contact. Hospital used. Reason "low blood sugar" is not a conditions row.
 * - Vitamin D3 pharmacy: doc-va-bluebutton says "Pharmacy: VA CMOP MAIL"; not a care contact, no medications.pharmacy_id. Left out.
 * - Dr. Samuel Ortiz works at St. Lucia Regional Medical Center (doc-er-2025-08-23 "Attending: Samuel Ortiz, MD") and diagnosed the
 *   hypoglycemia; not a care contact, so not listed.
 * - Brennan (VA) also writes "Lipids:" (2022 note) and "Retinopathy stable" / "Problem list updated" in his VA notes; he does not
 *   manage these (outside PCP / eye doctor do). Brennan -treats-> High cholesterol / retinopathy left out.
 * - Patel -treats-> High cholesterol rests only on rx-ator-mp (prescriber cc-patel) and "Continue atorvastatin" lines; included,
 *   but weaker than the others.
 * - Lisinopril was continued by Patel after Ruiz retired (doc-visit-pcp-2023-07-18 "Continue lisinopril"), but its rows name only
 *   Ruiz as prescriber, so no Lisinopril -prescribed by-> Patel link.
 * - Extra VA tests that appear only inside the Blue Button text (GLUCOSE, UREA NITROGEN, CREATININE, EGFR, SODIUM, POTASSIUM, CHLORIDE,
 *   CO2, CHOLESTEROL, TRIGLYCERIDE, HDL, MICROALB/CREAT RATIO, TSH 2024) have no lab_results rows; only rowed VA tests are listed.
 * - ER point-of-care glucose lr-glu-er-2025-08-23 ("Glucose (POC)") has no lab_id; fingerstick by EMS / ER. No tested-at link.
 * - Filled-at switch date: Sunbelt's row gives only a month (ended_on "2025-03"); 2025-03-10 (first MedPost shipment) is used as
 *   the Sunbelt "until" and MedPost "from".
 * - Sitagliptin had a gap Dec 2024 - Jan 2025 (left at Sunbelt counter) and Lantus dose changed 10 -> 14 -> 12 units; neither changes
 *   current/former.
 * - Insurance named by payer ("Seabright Health Plan", "Harborview Health", "VA health care"); plan names are
 *   "Seabright PPO 1500 (Palm County Schools)", "Harborview Silver 4200 HMO", "Veterans Health Administration, Priority Group 5".
 * - Care orders (referrals to Okafor, A1c recheck to Quest, eye exam, CGM prior auth) are not in the link rules; left out.
 *
 * LEO
 * - EpiPen Jr is mentioned (doc-leo-visit-2025-08-25 "EpiPen Jr renewed") but has no medications row.
 *
 * WALT
 * - people.insurance is "medicare" (and doc-w-medicare-summary-2026-11-30 exists), but there is no coverages row: person -covered by->
 *   Medicare left out.
 * - Potassium chloride reason "low potassium from the water pill" and Ondansetron reason "nausea after a stomach bug" are not
 *   conditions: no "for" links.
 * - No lab test has a recorded orderer. ord-w-bmp (Hale cardio -> Tidewater, BMP recheck due 2026-09-28) likely produced the
 *   2026-10-05 creatinine/eGFR/potassium rows, and Moreau's gout note cites uric acid 9.4, but neither says so; no "ordered by" links.
 * - lr-w-uric-2022-07-20 has observed_on 2023-01-05 (the id and the gout note say 07/20/2022).
 * - Moreau -treats-> Gout rests on a 2022 note; she is still the active primary doctor.
 * - Stroke (father) is family history, not Walt's own condition.
 *
 * JOAN
 * - Alendronate has no prescriber or pharmacy; the knee replacement (proc-j-knee) has no doctor or facility. No links.
 *
 * NINA
 * - Ondansetron reason "nausea of pregnancy": arguably for Pregnancy, but nausea is not the recorded condition; no "for" link.
 * - Labetalol reason text is "high blood pressure in pregnancy"; mapped to the recorded condition Gestational hypertension
 *   (doc-n-ob-2026-09-22 assessment + plan). Prenatal vitamin is a rx row (kind rx), listed as medicine.
 * - No lab orderer is recorded (Webb's note cites TSH 5.6, Vidal's note cites Hgb 10.4 and ferritin 9); no "ordered by" links.
 */
