"""Tests a synthetic lab report can print, keyed by the LOINC code Synthea writes.

Each entry: how each layout prints the name, the units, the adult reference range, the decimals.
Layouts are look-alikes of public SAMPLE reports (column order and wording only): no logos, no
trademarks, no real lab names. Ranges are typical adult ranges, close to what US labs print.
"""

# loinc: (quest_name, labcorp_name, quest_unit, labcorp_unit, lo, hi, decimals, kind)
# kind: 'num' numeric; 'ua' urinalysis word result. lo/hi None = one-sided or no range.
T = {
    # Chemistry (blood and serum codes print the same)
    "2345-7": ("GLUCOSE", "Glucose", "mg/dL", "mg/dL", 65, 99, 0, "num"),
    "2339-0": ("GLUCOSE", "Glucose", "mg/dL", "mg/dL", 65, 99, 0, "num"),
    "6299-2": ("UREA NITROGEN (BUN)", "BUN", "mg/dL", "mg/dL", 7, 25, 0, "num"),
    "3094-0": ("UREA NITROGEN (BUN)", "BUN", "mg/dL", "mg/dL", 7, 25, 0, "num"),
    "38483-4": ("CREATININE", "Creatinine", "mg/dL", "mg/dL", 0.50, 1.10, 2, "num"),
    "2160-0": ("CREATININE", "Creatinine", "mg/dL", "mg/dL", 0.50, 1.10, 2, "num"),
    "33914-3": ("EGFR", "eGFR", "mL/min/1.73m2", "mL/min/1.73", 60, None, 0, "num"),
    "2947-0": ("SODIUM", "Sodium", "mmol/L", "mmol/L", 135, 146, 0, "num"),
    "2951-2": ("SODIUM", "Sodium", "mmol/L", "mmol/L", 135, 146, 0, "num"),
    "6298-4": ("POTASSIUM", "Potassium", "mmol/L", "mmol/L", 3.5, 5.3, 1, "num"),
    "2823-3": ("POTASSIUM", "Potassium", "mmol/L", "mmol/L", 3.5, 5.3, 1, "num"),
    "2069-3": ("CHLORIDE", "Chloride", "mmol/L", "mmol/L", 98, 110, 0, "num"),
    "2075-0": ("CHLORIDE", "Chloride", "mmol/L", "mmol/L", 98, 110, 0, "num"),
    "20565-8": ("CARBON DIOXIDE", "Carbon Dioxide, Total", "mmol/L", "mmol/L", 20, 32, 0, "num"),
    "2028-9": ("CARBON DIOXIDE", "Carbon Dioxide, Total", "mmol/L", "mmol/L", 20, 32, 0, "num"),
    "49765-1": ("CALCIUM", "Calcium", "mg/dL", "mg/dL", 8.6, 10.3, 1, "num"),
    "17861-6": ("CALCIUM", "Calcium", "mg/dL", "mg/dL", 8.6, 10.3, 1, "num"),
    "4548-4": ("HEMOGLOBIN A1c", "Hemoglobin A1c", "%", "%", None, 5.7, 1, "num"),
    "2093-3": ("CHOLESTEROL, TOTAL", "Cholesterol, Total", "mg/dL", "mg/dL", None, 200, 0, "num"),
    "2085-9": ("HDL CHOLESTEROL", "HDL Cholesterol", "mg/dL", "mg/dL", 40, None, 0, "num"),
    "2571-8": ("TRIGLYCERIDES", "Triglycerides", "mg/dL", "mg/dL", None, 150, 0, "num"),
    "18262-6": ("LDL-CHOLESTEROL", "LDL Cholesterol", "mg/dL", "mg/dL", None, 100, 0, "num"),
    "2885-2": ("PROTEIN, TOTAL", "Protein, Total", "g/dL", "g/dL", 6.1, 8.1, 1, "num"),
    "1751-7": ("ALBUMIN", "Albumin", "g/dL", "g/dL", 3.6, 5.1, 1, "num"),
    "10834-0": ("GLOBULIN", "Globulin, Total", "g/dL", "g/dL", 1.9, 3.7, 1, "num"),
    "1975-2": ("BILIRUBIN, TOTAL", "Bilirubin, Total", "mg/dL", "mg/dL", 0.2, 1.2, 1, "num"),
    "6768-6": ("ALKALINE PHOSPHATASE", "Alkaline Phosphatase", "U/L", "IU/L", 37, 153, 0, "num"),
    "1920-8": ("AST", "AST (SGOT)", "U/L", "IU/L", 10, 35, 0, "num"),
    "1742-6": ("ALT", "ALT (SGPT)", "U/L", "IU/L", 6, 29, 0, "num"),
    "14959-1": ("ALBUMIN/CREATININE RATIO, RANDOM URINE", "Albumin/Creatinine Ratio, Urine", "mg/g creat", "mg/g creat", None, 30, 0, "num"),
    "2777-1": ("PHOSPHATE (AS PHOSPHORUS)", "Phosphorus", "mg/dL", "mg/dL", 2.1, 4.3, 1, "num"),
    "19123-9": ("MAGNESIUM", "Magnesium", "mg/dL", "mg/dL", 1.5, 2.5, 1, "num"),
    "2276-4": ("FERRITIN", "Ferritin", "ng/mL", "ng/mL", 16, 232, 0, "num"),
    "6301-6": ("INR", "INR", "", "", 0.9, 1.1, 1, "num"),
    "5902-2": ("PROTHROMBIN TIME", "Prothrombin Time", "sec", "sec", 9.0, 11.5, 1, "num"),
    # CBC
    "6690-2": ("WHITE BLOOD CELL COUNT", "WBC", "Thousand/uL", "x10E3/uL", 3.8, 10.8, 1, "num"),
    "789-8": ("RED BLOOD CELL COUNT", "RBC", "Million/uL", "x10E6/uL", 3.80, 5.10, 2, "num"),
    "718-7": ("HEMOGLOBIN", "Hemoglobin", "g/dL", "g/dL", 11.7, 15.5, 1, "num"),
    "4544-3": ("HEMATOCRIT", "Hematocrit", "%", "%", 35.0, 45.0, 1, "num"),
    "787-2": ("MCV", "MCV", "fL", "fL", 80, 100, 1, "num"),
    "785-6": ("MCH", "MCH", "pg", "pg", 27.0, 33.0, 1, "num"),
    "786-4": ("MCHC", "MCHC", "g/dL", "g/dL", 32.0, 36.0, 1, "num"),
    "788-0": ("RDW", "RDW", "%", "%", 11.0, 15.0, 1, "num"),
    "777-3": ("PLATELET COUNT", "Platelets", "Thousand/uL", "x10E3/uL", 140, 400, 0, "num"),
    "32623-1": ("MPV", "MPV", "fL", "fL", 7.5, 12.5, 1, "num"),
    # Urinalysis words
    "5778-6": ("COLOR", "Color", "", "", None, None, 0, "ua"),
    "5767-9": ("APPEARANCE", "Appearance", "", "", None, None, 0, "ua"),
    "5811-5": ("SPECIFIC GRAVITY", "Specific Gravity", "", "", 1.001, 1.035, 3, "num"),
    "5803-2": ("PH", "pH", "", "", 5.0, 8.0, 1, "num"),
    "25428-4": ("GLUCOSE", "Glucose", "", "", None, None, 0, "ua"),
    "20454-5": ("PROTEIN", "Protein", "", "", None, None, 0, "ua"),
    "2514-8": ("KETONES", "Ketones", "", "", None, None, 0, "ua"),
    "5794-3": ("OCCULT BLOOD", "Occult Blood", "", "", None, None, 0, "ua"),
    "5802-4": ("NITRITE", "Nitrite", "", "", None, None, 0, "ua"),
    "5799-2": ("LEUKOCYTE ESTERASE", "Leukocyte Esterase", "", "", None, None, 0, "ua"),
}
# Synthea codes that duplicate a printed urine row (mass/volume twins, odor, clarity): left off the page.
SKIP = {"5792-7", "5804-0", "5770-3", "32167-9", "34533-0", "20505-4", "5797-6"}
# Ketones presence in this Synthea build is 2514-8 (mass) and 33903-7 sometimes; map presence text too.
PANELS_Q = {"chem": "COMPREHENSIVE METABOLIC PANEL", "cbc": "CBC (INCLUDES DIFF/PLT)", "lipid": "LIPID PANEL, STANDARD", "ua": "URINALYSIS, COMPLETE", "other": ""}
PANELS_L = {"chem": "Comp. Metabolic Panel (14)", "cbc": "CBC With Differential/Platelet", "lipid": "Lipid Panel", "ua": "Urinalysis, Complete", "other": ""}
PANEL_OF = {}
for c in ["2345-7","2339-0","6299-2","3094-0","38483-4","2160-0","33914-3","2947-0","2951-2","6298-4","2823-3","2069-3","2075-0","20565-8","2028-9","49765-1","17861-6","2885-2","1751-7","10834-0","1975-2","6768-6","1920-8","1742-6","2777-1","19123-9"]:
    PANEL_OF[c] = "chem"
for c in ["6690-2","789-8","718-7","4544-3","787-2","785-6","786-4","788-0","777-3","32623-1"]:
    PANEL_OF[c] = "cbc"
for c in ["2093-3","2085-9","2571-8","18262-6"]:
    PANEL_OF[c] = "lipid"
for c in ["5778-6","5767-9","5811-5","5803-2","25428-4","20454-5","2514-8","5794-3","5802-4","5799-2"]:
    PANEL_OF[c] = "ua"


def ua_word(code, text):
    """A Synthea SNOMED finding as a lab prints it (Quest upper case; the caller title-cases for Labcorp)."""
    t = text.lower()
    if code == "5778-6":
        return "AMBER" if "brown" in t or "amber" in t else ("DARK YELLOW" if "dark" in t else "YELLOW")
    if code == "5767-9":
        return "CLOUDY" if "cloudy" in t else ("HAZY" if "hazy" in t else "CLEAR")
    if "not detected" in t or "negative" in t:
        return "NEGATIVE"
    if "trace" in t:
        return "TRACE"
    if "+++" in t:
        return "3+"
    if "++" in t:
        return "2+"
    if "= +" in t or "one plus" in t:
        return "1+"
    if "detected" in t or "finding of" in t:
        return "POSITIVE"
    return "NEGATIVE"


UA_NORMAL = {"5778-6": "YELLOW", "5767-9": "CLEAR"}
