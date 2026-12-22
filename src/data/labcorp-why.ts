/**
 * Why each Labcorp OnDemand test matters, in our own plain words (about a 6th-grade reading level).
 * `checks`: what it measures, in a few words. `why`: who it's for and why it matters.
 *
 * Keyed by the test's page name (https://www.ondemand.labcorp.com/lab-tests/<slug>). The prices and
 * details come from Labcorp's pages each week (scripts/update-labcorp.ts); these lines are copied into
 * public-data/labcorp-ondemand.json by that script, so a new or fixed line reaches phones the next Monday.
 * A test Labcorp adds that has no line here still shows, with its price and a link.
 *
 * Education, not a diagnosis: every line points to talking about the result with a doctor.
 * NEEDS CLINICIAN REVIEW before launch, like the other health wording.
 */
export type LabcorpWhy = { checks: string; why: string };

export const LABCORP_WHY: Record<string, LabcorpWhy> = {
  /* ------------------------------ featured ------------------------------ */
  'advanced-health-panel': {
    checks: '65+ markers: blood count, kidney and liver, cholesterol and ApoB, A1C and insulin, thyroid, testosterone, vitamin D, B12, iron stores, inflammation and urine.',
    why: 'Labcorp’s biggest checkup in one visit, for men and women. It gives you a full starting point for heart, sugar, hormones and vitamins, so you can track changes each year and bring one clear report to your doctor.',
  },
  'marker-by-labcorp-genetic-health-panel': {
    checks: '163 genes linked to inherited risk for some cancers (like breast, colon and ovarian), heart conditions and high cholesterol.',
    why: 'For healthy adults who want to know if their DNA raises their risk, so they can start screenings earlier. You only need it once. A genetic counselor call is included. If cancer or heart disease runs strongly in your family, ask a doctor for a different genetic test.',
  },

  /* ------------------------------ at-home kits (mailed to you) ------------------------------ */
  'colofit-colon-cancer-test': {
    checks: 'Hidden blood in stool (FIT), from a kit you use at home and mail back.',
    why: 'A yearly colon cancer screening for adults 45 and up who are at average risk, with no clinic visit. A positive result does not mean cancer, but it does mean you need a follow-up test, often a colonoscopy.',
  },
  'mens-rapid-fertility-test': {
    checks: 'Sperm count and semen volume, read at home the same day.',
    why: 'For couples trying for a baby who want a private first check. A low result is a reason to see a doctor, not a final answer: one test can be off, so a doctor will often repeat it.',
  },
  'mens-rapid-fertility-test-refill-kit': {
    checks: 'Refill for the Men’s Rapid Fertility Test: sperm count and semen volume.',
    why: 'To repeat the home fertility check, since sperm counts change from week to week. Needs the reader from the first kit.',
  },
  'first-to-know-syphilis-test': {
    checks: 'Syphilis antibodies from a finger-stick, with a result at home in about 15 minutes.',
    why: 'For anyone who may have been exposed. A positive result needs a clinic test to confirm; syphilis is cured with antibiotics. Free testing is also at gettested.cdc.gov.',
  },

  /* ------------------------------ checkups and panels ------------------------------ */
  'expanded-mens-health-test': {
    checks: 'Cholesterol, blood count, kidney and liver, A1C, testosterone, thyroid, PSA, inflammation and more.',
    why: 'A full yearly checkup for men in one blood draw: heart, sugar, hormones and prostate. Good if you have not had blood work in a while.',
  },
  'expanded-womens-health-test': {
    checks: 'Cholesterol, blood count, kidney and liver, A1C, estrogen, thyroid, vitamin D, inflammation and more.',
    why: 'A full yearly checkup for women in one blood draw: heart, sugar, thyroid, hormones and vitamins. Good if you have not had blood work in a while.',
  },
  'mens-health': {
    checks: 'Kidney and liver, blood count, urine, cholesterol, A1C and testosterone.',
    why: 'A basic yearly checkup for men. It catches common silent problems like high sugar, high cholesterol or low testosterone.',
  },
  'womens-health': {
    checks: 'Kidney and liver, blood count, urine, cholesterol, A1C and thyroid (TSH).',
    why: 'A basic yearly checkup for women. It catches common silent problems like high sugar, high cholesterol or a slow thyroid.',
  },
  'comprehensive-health-screening': {
    checks: 'Kidney and liver, blood count, urine, cholesterol and A1C.',
    why: 'A full yearly checkup for anyone. Many problems, like diabetes or kidney trouble, have no signs at first. This finds them early.',
  },
  'basic-wellness': {
    checks: 'Kidney and liver, blood sugar, salts, blood count and urine.',
    why: 'A low-cost starter checkup. It shows how your kidneys, liver and blood are doing.',
  },
  'healthy-aging-panel': {
    checks: 'Blood count, kidney and liver, thyroid, vitamins and heart markers.',
    why: 'For adults who want to stay ahead of changes that come with age. It checks heart, thyroid and vitamin levels in one visit.',
  },
  'thrive-five-health-test': {
    checks: 'A1C, ApoB, inflammation (hs-CRP), plus your weight and blood pressure.',
    why: 'Five key numbers for heart and sugar health in one visit. Good for a quick yearly check on your heart risk.',
  },
  'fatigue-test': {
    checks: 'Thyroid, blood count, A1C, kidney and liver, and iron stores.',
    why: 'Tired all the time? This looks for common causes you can fix, like low iron, a slow thyroid or high sugar.',
  },
  'diabetes-management-blood-test': {
    checks: 'A1C, kidney and liver, cholesterol, and protein in the urine.',
    why: 'For people living with diabetes. These are the tests doctors check a few times a year to protect your kidneys and heart.',
  },
  'weight-management-baseline-test': {
    checks: 'Blood sugar, salts, cholesterol, kidney and liver, and more.',
    why: 'Starting a weight plan or a weight-loss medicine? This gives you numbers to compare against later.',
  },
  'weight-management-tracking-test': {
    checks: 'Cholesterol and A1C.',
    why: 'A cheaper follow-up during a weight plan. See if your cholesterol and sugar are getting better.',
  },

  /* ------------------------------ heart ------------------------------ */
  'cholesterol-test-lipid-panel': {
    checks: 'Total, LDL (bad), HDL (good) cholesterol and triglycerides.',
    why: 'High cholesterol has no symptoms but raises heart attack and stroke risk. Adults should check it every few years, more often with diabetes or high blood pressure.',
  },
  'heart-health-test': {
    checks: 'Cholesterol panel plus inflammation (hs-CRP).',
    why: 'Adds an inflammation marker to the usual cholesterol test for a better look at heart risk.',
  },
  'complete-heart-health-apob-test': {
    checks: 'Cholesterol panel, ApoB, GlycA and a diabetes risk score.',
    why: 'A deeper heart check. ApoB counts the particles that clog arteries, which can show risk a normal cholesterol test misses.',
  },
  'comprehensive-heart-health-test': {
    checks: 'Advanced cholesterol (NMR), Lp(a), ApoB, Lp-PLA2, GlycA, hs-CRP and a diabetes risk score.',
    why: 'Labcorp’s most detailed heart test. For people with heart disease in the family, or whose regular cholesterol looks fine but still worry.',
  },
  'apob-test': {
    checks: 'Apolipoprotein B (ApoB).',
    why: 'ApoB counts the particles that build up in arteries. Many heart doctors find it a sharper sign of risk than LDL alone.',
  },
  'lipoprotein-a-test': {
    checks: 'Lipoprotein(a), or Lp(a).',
    why: 'Lp(a) is set by your genes and raises heart risk. Most people need it checked only once, and it is low cost.',
  },
  'nmr-lipoprofile-test': {
    checks: 'The number and size of cholesterol particles (NMR).',
    why: 'Shows how many LDL particles you have, not just how much cholesterol. Useful when regular numbers and your risk don’t match.',
  },
  'inflammation-hs-crp-test': {
    checks: 'High-sensitivity C-reactive protein (hs-CRP).',
    why: 'A sign of low, hidden inflammation in the body, which is linked to heart disease. Best read together with a cholesterol test.',
  },
  'insulin-resistance-test': {
    checks: 'A score for insulin resistance (LP-IR).',
    why: 'Insulin resistance can start years before diabetes. Finding it early gives you time to change habits.',
  },
  'diabetes-risk-hbA1c-test': {
    checks: 'Hemoglobin A1c: your average blood sugar over about 3 months.',
    why: 'The main test for prediabetes and diabetes. No fasting needed. Adults 35 and up, or anyone overweight, should check it.',
  },
  'diabetes-risk-hba1c-cholesterol-test': {
    checks: 'A1C plus the cholesterol panel.',
    why: 'Checks your two biggest silent heart risks, sugar and cholesterol, in one visit for less.',
  },
  'fasting-glucose-test': {
    checks: 'Blood sugar after fasting.',
    why: 'A simple check for high blood sugar. An A1C test shows a longer average.',
  },
  'diabetes-autoimmune-test': {
    checks: 'Antibodies linked to type 1 diabetes.',
    why: 'Helps tell type 1 from type 2 diabetes, or checks risk if a close family member has type 1. Talk with a doctor about the results.',
  },
  'homocysteine-test': {
    checks: 'Homocysteine.',
    why: 'High levels can come from low B12 or folate and are linked to heart and blood vessel problems.',
  },
  'metabolic-vulnerability-index-mvx-test': {
    checks: 'Scores for metabolic health, inflammation and nutrition (MVX).',
    why: 'A newer score that looks at overall body stress and nutrition. Best used with your doctor, alongside standard tests.',
  },
  'leptin-test': {
    checks: 'Leptin, a hormone that controls hunger.',
    why: 'Leptin tells your brain you are full. Odd levels can make weight loss harder. Mostly useful for weight specialists.',
  },
  'adiponectin-test': {
    checks: 'Adiponectin, a hormone made by fat tissue.',
    why: 'Low levels are linked to insulin resistance and heart risk. A specialty test, best read with your doctor.',
  },

  /* ------------------------------ everyday blood tests ------------------------------ */
  'complete-blood-count': {
    checks: 'Red cells, white cells, hemoglobin and platelets.',
    why: 'One of the most common tests. It can show anemia, infection and some blood problems, and it is the cheapest test here.',
  },
  'comprehensive-metabolic-panel': {
    checks: 'Blood sugar, kidney and liver, salts (electrolytes), calcium and protein.',
    why: 'A basic look at how your kidneys and liver are working and whether your body’s salts are balanced.',
  },
  'urine-analysis': {
    checks: 'Protein, sugar, blood and signs of infection in urine.',
    why: 'Can show kidney problems, diabetes or a bladder infection early.',
  },
  'kidney-health-test': {
    checks: 'Creatinine, eGFR and protein in the urine (ACR).',
    why: 'Kidney disease is silent until late. Check yearly if you have diabetes, high blood pressure or are over 60.',
  },
  'albumin-creatinine-ratio-acr-test': {
    checks: 'Protein (albumin) in the urine.',
    why: 'The earliest sign of kidney damage from diabetes or high blood pressure. People with diabetes should check it every year.',
  },
  'liver-health-test': {
    checks: 'Liver enzymes, bilirubin, protein, platelets and a liver scarring score (FIB-4).',
    why: 'Fatty liver is common and silent. This checks how your liver is doing and estimates scarring risk.',
  },
  'nashnext-advanced-liver-risk-test': {
    checks: 'A blood score for advanced fatty liver disease (NASH).',
    why: 'For people with fatty liver, diabetes or obesity who want to know if the liver is getting damaged, without a biopsy.',
  },
  'ggt-test': {
    checks: 'Gamma-glutamyl transferase (GGT), a liver enzyme.',
    why: 'Can rise with liver or bile duct problems, or heavy drinking.',
  },
  'electrolyte-test': {
    checks: 'Sodium, potassium, chloride and CO2.',
    why: 'Checks your body’s salt and water balance. Useful if you take water pills or have been sick with vomiting or diarrhea.',
  },
  'uric-acid-test': {
    checks: 'Uric acid.',
    why: 'High uric acid can cause gout, a painful joint swelling, and kidney stones.',
  },
  'amylase-test': {
    checks: 'Amylase, an enzyme from the pancreas.',
    why: 'Can be high when the pancreas is swollen. Severe belly pain needs urgent care, not a mail-order test.',
  },
  'lipase-test': {
    checks: 'Lipase, an enzyme from the pancreas.',
    why: 'A key check for pancreas problems. Severe belly pain needs urgent care, not a mail-order test.',
  },
  'esr-test': {
    checks: 'Erythrocyte sedimentation rate (ESR).',
    why: 'A general sign of inflammation. It can’t say where it comes from, so a doctor reads it with other tests.',
  },
  'blood-type-test': {
    checks: 'Your blood type (A, B, AB or O) and Rh factor.',
    why: 'Good to know for pregnancy, giving blood, or just to have on file.',
  },
  'prothrombin-time-inr-pt-inr-test': {
    checks: 'How fast your blood clots (PT/INR).',
    why: 'Mostly for people on warfarin, who need this checked often to keep the dose safe.',
  },
  'd-dimer-test': {
    checks: 'D-dimer, a sign of blood clotting.',
    why: 'Doctors use it to help rule out blood clots. Leg swelling with chest pain or trouble breathing needs 911, not a test.',
  },
  'sickle-cell-trait-screening-test': {
    checks: 'Whether you carry the sickle cell gene.',
    why: 'Useful before having children, or for athletes. Carriers are usually healthy but can pass it on.',
  },
  'rheumatoid-arthritis-test': {
    checks: 'Rheumatoid factor and anti-CCP antibodies.',
    why: 'For joint pain and stiffness, mostly in hands and feet. It helps find rheumatoid arthritis early, when treatment works best.',
  },
  'h-pylori-urea-breath-test': {
    checks: 'H. pylori bacteria in the stomach, by a breath test.',
    why: 'This germ causes many stomach ulcers. It can be cured with medicine once found.',
  },
  'fecal-calprotectin-test': {
    checks: 'Calprotectin in stool, a sign of gut inflammation.',
    why: 'Helps tell irritable bowel (IBS) from inflammatory bowel disease like Crohn’s. Blood in stool needs a doctor soon.',
  },
  'standard-heavy-metals-test': {
    checks: 'Arsenic, cadmium, lead and mercury in urine.',
    why: 'For people exposed at work, in old homes, or through some foods or remedies.',
  },
  'lead-test': {
    checks: 'Lead in the blood.',
    why: 'Lead harms the brain and kidneys. Check if you live in an older home, work with lead, or use some imported products.',
  },

  /* ------------------------------ thyroid and hormones ------------------------------ */
  'thyroid-stimulating-hormone-tsh-test': {
    checks: 'Thyroid-stimulating hormone (TSH).',
    why: 'The first test for a slow or fast thyroid, which can cause tiredness, weight changes or feeling cold or hot.',
  },
  'thyroid-test': {
    checks: 'TSH and free T4.',
    why: 'A fuller thyroid check than TSH alone. Good if you have thyroid symptoms or take thyroid medicine.',
  },
  'free-t3-test': {
    checks: 'Free T3, the active thyroid hormone.',
    why: 'Adds detail when TSH or T4 is off, mostly for an overactive thyroid.',
  },
  'thyroid-peroxidase-tpo-antibody-test': {
    checks: 'TPO antibodies.',
    why: 'Shows if your immune system is attacking your thyroid (Hashimoto’s), a common cause of a slow thyroid.',
  },
  'thyrotropin-receptor-antibody-test': {
    checks: 'TSH receptor antibodies (TRAb).',
    why: 'Helps find Graves’ disease, a common cause of an overactive thyroid.',
  },
  'total-testosterone-blood-test': {
    checks: 'Total testosterone.',
    why: 'Low testosterone can cause low energy, low sex drive and mood changes. Best done in the morning.',
  },
  'comprehensive-testosterone-test': {
    checks: 'Total and free testosterone, SHBG and albumin.',
    why: 'A fuller look than total testosterone alone. It shows how much your body can actually use.',
  },
  'total-testosterone-test-for-women': {
    checks: 'Total testosterone, with a test made for women’s lower levels.',
    why: 'High testosterone in women can cause acne, extra hair or missed periods, and is common with PCOS.',
  },
  'dht-test': {
    checks: 'Dihydrotestosterone (DHT).',
    why: 'A strong form of testosterone tied to hair loss and prostate growth. Mostly for specialists.',
  },
  'dheas-blood-test': {
    checks: 'DHEA-S, a hormone from the adrenal glands.',
    why: 'Helps look into extra hair, acne or irregular periods, often with other hormone tests.',
  },
  'estradiol-test': {
    checks: 'Estradiol (E2), the main estrogen.',
    why: 'Helps track periods, fertility, menopause or hormone therapy.',
  },
  'progesterone-test': {
    checks: 'Progesterone.',
    why: 'Can show if you ovulated, which helps when trying to get pregnant.',
  },
  'follicle-stimulating-hormone-test': {
    checks: 'Follicle-stimulating hormone (FSH).',
    why: 'Helps check fertility and whether menopause is near.',
  },
  'luteinizing-hormone-lh-test': {
    checks: 'Luteinizing hormone (LH).',
    why: 'Helps check ovulation, fertility and hormone balance in women and men.',
  },
  'prolactin-blood-test': {
    checks: 'Prolactin.',
    why: 'High prolactin can cause missed periods, breast milk when not nursing, or low sex drive.',
  },
  'menopause-test': {
    checks: 'FSH, estradiol, LH and progesterone.',
    why: 'Hot flashes or changing periods? This shows where your hormones are, to talk through with your doctor.',
  },
  'pcos-test': {
    checks: 'Testosterone, LH, FSH, prolactin, thyroid and other hormones linked to PCOS.',
    why: 'For irregular periods, acne or extra hair. PCOS is common and treatable, and this helps your doctor find it.',
  },
  'cortisol-test': {
    checks: 'Cortisol, the stress hormone.',
    why: 'Very high or very low cortisol can point to adrenal problems. Best done in the morning.',
  },
  'acth-test': {
    checks: 'ACTH, the hormone that tells your adrenals to make cortisol.',
    why: 'Read with a cortisol test to find where an adrenal problem starts. Mostly for specialists.',
  },
  'aldosterone-renin-ratio-test': {
    checks: 'Aldosterone and renin.',
    why: 'A hidden cause of high blood pressure that is hard to control. Ask your doctor if you take 3 or more blood pressure pills.',
  },
  'igf-test': {
    checks: 'Insulin-like growth factor 1 (IGF-1).',
    why: 'Shows growth hormone levels. Mostly used by specialists.',
  },
  'parathyroid-hormone-pth-intact-test': {
    checks: 'Parathyroid hormone (PTH).',
    why: 'Controls calcium in your blood and bones. Checked when calcium is high or low.',
  },
  'psa-prostate-cancer-screening-test': {
    checks: 'Prostate-specific antigen (PSA).',
    why: 'Screens for prostate cancer. Men 55 to 69 should talk with a doctor about whether it’s right for them, earlier for Black men or with family history.',
  },

  /* ------------------------------ vitamins and nutrition ------------------------------ */
  'vitamin-d-test': {
    checks: 'Vitamin D (25-hydroxy).',
    why: 'Low vitamin D is common and affects bones and mood. Check if you get little sun, have darker skin or take vitamin D pills.',
  },
  'vitamin-b12-test': {
    checks: 'Vitamin B12.',
    why: 'Low B12 can cause tiredness, numb hands or feet and memory trouble. Common with metformin, acid pills, older age or a vegan diet.',
  },
  'vitamin-b12-and-folate-test': {
    checks: 'Vitamin B12 and folate.',
    why: 'Both are needed to make healthy blood cells. Folate matters a lot before and during pregnancy.',
  },
  'vitamin-deficiency-test': {
    checks: 'Vitamin B12, folate and vitamin D.',
    why: 'Checks the three vitamins people run low on most often, in one visit.',
  },
  'micronutrient-test': {
    checks: 'Vitamin D, B12, folate, magnesium, iodine and zinc.',
    why: 'A wide check of key vitamins and minerals. Useful with a limited diet, gut problems or weight-loss surgery.',
  },
  'ferritin-test': {
    checks: 'Ferritin, your iron stores.',
    why: 'Low iron stores cause tiredness, even before anemia shows. Common with heavy periods.',
  },
  'anemia-test': {
    checks: 'Blood count, iron, ferritin, B12, folate and more.',
    why: 'Pale, tired or short of breath? This looks for anemia and its most common causes in one test.',
  },
  'magnesium-test': {
    checks: 'Magnesium.',
    why: 'Low magnesium can cause cramps or an uneven heartbeat. More common with water pills or acid pills.',
  },
  'calcium-test': {
    checks: 'Calcium.',
    why: 'Calcium keeps bones, nerves and the heart working. Odd levels can point to gland or kidney problems.',
  },
  'zinc-test': {
    checks: 'Zinc.',
    why: 'Zinc helps you heal and fight germs. Low levels are more common with gut problems.',
  },
  'copper-test': {
    checks: 'Copper.',
    why: 'Copper helps make blood and nerves. Low levels can follow weight-loss surgery or too much zinc.',
  },
  'iodine-test': {
    checks: 'Iodine.',
    why: 'Your thyroid needs iodine. Low levels are rare in the US but possible without iodized salt.',
  },
  'selenium-test': {
    checks: 'Selenium.',
    why: 'Selenium helps your thyroid and immune system. Too little or too much can both cause problems.',
  },
  'vitamin-a-test': {
    checks: 'Vitamin A.',
    why: 'Helps with eyesight and skin. Low levels are rare but possible with gut problems.',
  },
  'vitamin-e-test': {
    checks: 'Vitamin E.',
    why: 'Protects nerves and cells. Low levels are rare but can happen when the body can’t absorb fat.',
  },
  'vitamin-c-test': {
    checks: 'Vitamin C.',
    why: 'Helps heal wounds and gums. Very low levels (scurvy) can happen with a very limited diet.',
  },
  'vitamin-b7-biotin-test': {
    checks: 'Biotin (vitamin B7).',
    why: 'Rarely low. Mostly useful if you take high-dose biotin, which can throw off other lab tests.',
  },
  'coenzyme-q10-test': {
    checks: 'Coenzyme Q10 (CoQ10).',
    why: 'Helps cells make energy. Some people check it while on statins. A specialty test.',
  },
  'celiac-disease-antibody-test': {
    checks: 'Celiac antibodies (tTG and DGP) and total IgA.',
    why: 'For belly pain, bloating or low iron that won’t go away. Keep eating gluten before the test or it may miss celiac.',
  },
  'celiac-hla-genetic-test': {
    checks: 'The genes linked to celiac disease (HLA-DQ2, DQ8).',
    why: 'If you don’t have these genes, celiac is very unlikely. Useful if you already stopped eating gluten.',
  },

  /* ------------------------------ allergy ------------------------------ */
  'comprehensive-food-allergy-test': {
    checks: 'IgE allergy antibodies to common foods.',
    why: 'Helps sort out which foods may cause reactions. A positive result needs a doctor to read it. Swelling or trouble breathing after eating needs 911.',
  },
  'tree-nut-and-peanut-allergy-test': {
    checks: 'IgE allergy antibodies to peanuts and tree nuts.',
    why: 'Checks for the nut allergies that can cause serious reactions. Share results with a doctor or allergist.',
  },
  'seafood-and-shellfish-allergy-test': {
    checks: 'IgE allergy antibodies to fish and shellfish.',
    why: 'Checks for seafood allergies, which often start in adults.',
  },
  'alpha-gal-allergy-test': {
    checks: 'Alpha-gal and beef, pork and lamb allergy antibodies.',
    why: 'A tick bite can cause a red meat allergy that shows up hours after eating. This finds it.',
  },
  'indoor-outdoor-allergy-test': {
    checks: 'IgE allergy antibodies to pollen, dust mites, pets and mold.',
    why: 'Sneezing, itchy eyes or asthma? This shows what you react to, so you know what to avoid.',
  },
  'comprehensive-mold-allergy-test': {
    checks: 'IgE allergy antibodies to common molds.',
    why: 'For allergy or asthma symptoms that get worse in damp places.',
  },
  'dog-and-cat-allergy-test': {
    checks: 'IgE allergy antibodies to dog and cat dander.',
    why: 'Helpful before getting a pet, or if pets make you sneeze or wheeze.',
  },

  /* ------------------------------ infections and immunity ------------------------------ */
  'tuberculosis-test': {
    checks: 'TB blood test (QuantiFERON, an IGRA).',
    why: 'Often needed for work, school or travel. One visit, no return trip to read a skin test.',
  },
  'standard-immunity-test': {
    checks: 'Immunity to chickenpox, measles, mumps, rubella and hepatitis B.',
    why: 'Shows if your past shots or illness still protect you. Often needed for school, nursing or health care jobs.',
  },
  'measles-mumps-rubella-mmr-immunity-test': {
    checks: 'Immunity to measles, mumps and rubella.',
    why: 'Shows if you are protected, for school, work, travel or before pregnancy.',
  },
  'measles-immunity-test': {
    checks: 'Immunity to measles.',
    why: 'Measles is spreading again. This shows if you are protected or need a shot.',
  },
  'chickenpox-immunity-test': {
    checks: 'Immunity to chickenpox.',
    why: 'Shows if you had chickenpox or the shot, for work, school or before pregnancy.',
  },
  'hepatitis-b-immunity-test': {
    checks: 'Hepatitis B surface antibody.',
    why: 'Shows if your hepatitis B shots worked. Often needed for health care jobs.',
  },
  'hepatitis-a-antibody-test': {
    checks: 'Hepatitis A antibodies.',
    why: 'Shows if you are already protected from hepatitis A, for example before travel.',
  },
  'tetanus-and-diphtheria-antibody-test': {
    checks: 'Tetanus and diphtheria antibodies.',
    why: 'Shows if your shots still protect you. Not sure when your last tetanus shot was? Ask about a booster too.',
  },
  'pertussis-antibody-test': {
    checks: 'Whooping cough (pertussis) antibodies.',
    why: 'Can help explain a long, hard cough. A doctor reads it with your symptoms.',
  },
  'hepatitis-c-test': {
    checks: 'Hepatitis C antibodies.',
    why: 'Every adult should be tested for hepatitis C at least once. It can be cured with pills.',
  },
  'hiv-test': {
    checks: 'HIV antibodies and antigen.',
    why: 'Everyone 13 to 64 should be tested at least once. HIV treatment today works very well.',
  },
  'mono-epstein-barr-virus-antibody-test': {
    checks: 'Epstein-Barr virus antibodies (mono).',
    why: 'Sore throat, fever and deep tiredness that won’t go away? This checks for mono.',
  },
  'lyme-disease-antibody-test': {
    checks: 'Lyme disease antibodies.',
    why: 'For fever, aches or a rash after a tick bite. It can take a few weeks after the bite to show.',
  },
  'covid-19-antibody-test': {
    checks: 'COVID-19 antibodies.',
    why: 'Shows a past infection or a vaccine response. It can’t tell if you are sick now.',
  },
  'covid-19-pcr-test-labcorp-visit': {
    checks: 'COVID-19 PCR nose swab.',
    why: 'Shows if you have COVID now. Useful for travel or when a home test isn’t enough.',
  },

  /* ------------------------------ sexual health ------------------------------ */
  'complete-sti-test': {
    checks: 'Chlamydia, gonorrhea, trichomoniasis, syphilis, HIV, hepatitis B and C.',
    why: 'The full set of common STI tests in one private visit. Many STIs have no symptoms but can be treated.',
  },
  'sti-test-chlamydia-gonorrhea-trichomoniasis': {
    checks: 'Chlamydia, gonorrhea and trichomoniasis, from urine.',
    why: 'The most common STIs, often with no symptoms. Sexually active women under 25 should test every year.',
  },
  'herpes-antibody-test': {
    checks: 'Herpes (HSV-1 and HSV-2) antibodies.',
    why: 'Shows past herpes infection. Many people have it without knowing.',
  },
  'syphilis-rpr-test': {
    checks: 'Syphilis.',
    why: 'Syphilis is rising and easy to cure when found. Important in pregnancy too.',
  },
  'male-mycoplasma-genitalium-mgen-test': {
    checks: 'Mycoplasma genitalium, from urine.',
    why: 'An STI that can cause burning or discharge when other tests come back clear.',
  },
  'female-mycoplasma-genitalium-mgen-test': {
    checks: 'Mycoplasma genitalium, from a vaginal swab.',
    why: 'An STI that can cause discharge or pelvic pain when other tests come back clear.',
  },
  'hpv-cervical-cancer-screening-test': {
    checks: 'High-risk HPV types, from a vaginal swab.',
    why: 'HPV causes most cervical cancer. Women 30 to 65 should screen every 5 years.',
  },

  /* ------------------------------ fertility and pregnancy ------------------------------ */
  'pregnancy-test-hcg-quantitative': {
    checks: 'The pregnancy hormone hCG, measured in blood.',
    why: 'Finds pregnancy earlier than a urine test and shows the exact level.',
  },
  'amh-blood-test': {
    checks: 'Anti-Müllerian hormone (AMH).',
    why: 'Gives a rough idea of your egg supply. Helpful when planning when to have children.',
  },
  'womens-fertility-amh-test': {
    checks: 'AMH, FSH and estradiol.',
    why: 'A fuller look at egg supply than AMH alone, for family planning.',
  },

  /* ------------------------------ drug, alcohol and nicotine ------------------------------ */
  'standard-drug-test': {
    checks: 'Urine test for 6 drug groups, like marijuana, cocaine and opioids.',
    why: 'For a job, school or your own peace of mind. Results are private.',
  },
  'complete-drug-test': {
    checks: 'Urine test for 11 drug groups, including fentanyl.',
    why: 'A wider drug test that includes fentanyl. Results are private.',
  },
  'alcohol-peth-blood-test': {
    checks: 'Phosphatidylethanol (PEth).',
    why: 'Shows alcohol use over the past few weeks, not just one day.',
  },
  'nicotine-cotinine-drug-test': {
    checks: 'Cotinine, which the body makes from nicotine.',
    why: 'Shows recent nicotine use, often for insurance or a job.',
  },

  /* ------------------------------ build your own ------------------------------ */
  // The parts you can pick are listed on each test's page. The price grows with each part you add.
  'custom-thyroid-test': { checks: 'You pick from thyroid tests.', why: 'Build your own thyroid check and pay only for the parts you want.' },
  'custom-micronutrient-panel': { checks: 'You pick from vitamin and mineral tests.', why: 'Build your own vitamin and mineral check and pay only for what you need.' },
  'custom-sti-test': { checks: 'You pick which STIs to test for.', why: 'Test only for the STIs you want, privately. The full set costs more.' },
  'custom-male-hormone-test': { checks: 'You pick from men’s hormone tests.', why: 'Build your own hormone check and pay only for what you pick.' },
  'custom-female-hormone-test': { checks: 'You pick from women’s hormone tests.', why: 'Build your own hormone check and pay only for what you pick.' },
  'custom-fitness-test': { checks: 'You pick from tests for people who train.', why: 'See how exercise and training affect your body, with only the tests you want.' },
  'custom-digestive-health-test': { checks: 'You pick from stomach and gut tests.', why: 'Pick tests for stomach and gut problems. Blood in your stool needs a doctor soon.' },
  'custom-metabolism-test': { checks: 'You pick from blood sugar and metabolism tests.', why: 'Build your own check of blood sugar and how your body uses energy.' },
  'custom-inflammation-test': { checks: 'You pick from inflammation tests.', why: 'Build your own check of inflammation markers, starting at a low price.' },
  'custom-immunity-and-tb-test': { checks: 'You pick from immunity and TB tests.', why: 'Get just the immunity and TB tests your school or job asks for.' },
  'custom-preconception-test': { checks: 'You pick from tests to take before pregnancy.', why: 'Planning a pregnancy? Pick the tests you want to get ready, then talk them over with your doctor.' },
  'custom-prenatal-test': { checks: 'You pick from tests used in pregnancy.', why: 'Pick common pregnancy tests. Keep seeing your prenatal care team.' },
  'custom-postpartum-test': { checks: 'You pick from tests for after birth.', why: 'After having a baby, pick the tests you want to see how your body is recovering.' },
  'custom-vital-organ-function-test': { checks: 'You pick from tests of your main organs.', why: 'Build your own check of organs like your kidneys and liver.' },
  'custom-pancreatic-function-test': { checks: 'You pick from pancreas tests.', why: 'Build your own pancreas check. Severe belly pain needs urgent care, not a test.' },
  'custom-bone-health-test': { checks: 'You pick from bone health tests.', why: 'Build your own check of the things that keep bones strong.' },
  'custom-adrenal-function-test': { checks: 'You pick from adrenal hormone tests.', why: 'Build your own adrenal hormone check, best with a doctor’s advice.' },
  'custom-high-fat-keto-diet-health-test': { checks: 'You pick from tests for people on keto.', why: 'On a keto diet? Pick tests to see how it affects you.' },
  'custom-vegetarian-vegan-nutrient-test': { checks: 'You pick from nutrients plant-based eaters can run low on.', why: 'Vegan or vegetarian? Check the nutrients plant diets can lack.' },
};
