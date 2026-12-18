# Fall-risk check: open datasets used

The data stayed on the rented training machine (`~/work/fall/data`) and is not in this repository. Only
aggregate metrics (`out/metrics.json`) came back. Downloaded 2026-12-16 from the public open-access URLs below,
with no sign-in and no terms to click.

## 1. LTMM: Long Term Movement Monitoring Database

- License: Open Data Commons Attribution License v1.0 (ODC-By 1.0), https://opendatacommons.org/licenses/by/1-0/
- URL: https://physionet.org/content/ltmm/1.0.0/ (files: https://physionet.org/files/ltmm/1.0.0/)
- Version 1.0.0, published June 20, 2016. DOI: 10.13026/C2S59C
- Used: `LabWalks/` (73 one-minute lab walks, lower-back 3D accelerometer and gyroscope, 100 Hz),
  `ClinicalDemogData_COFL.xlsx`. We did not download the 3-day home recordings (about 20 GB): the app's checks are
  short walks, and the lab walks match them.
- Checksums: SHA-256 checked against the published `SHA256SUMS.txt`: 148 of 148 files OK.
- Cite: Weiss A, Brozgol M, Dorfman M, Herman T, Shema S, Giladi N, Hausdorff JM. Does the evaluation of gait quality
  during daily life provide insight into fall risk? A novel approach using 3-day accelerometer recordings.
  Neurorehabil Neural Repair, 17 June 2013. doi:10.1177/1545968313491004 (the citation PhysioNet asks for)
- And PhysioNet's standard citation (shown on each dataset page).

## 2. HBEDB: Human Balance Evaluation Database

- License: Open Data Commons Attribution License v1.0 (ODC-By 1.0)
- URL: https://physionet.org/content/hbedb/1.0.0/ (files: https://physionet.org/files/hbedb/1.0.0/)
- Version 1.0.0, published May 19, 2016. DOI: 10.13026/C2WW2W
- Used: all 1,930 force-plate trials (163 people with height and weight; 60 s, 100 Hz) and `BDSinfo.txt`.
- Checksums: SHA-256 checked against `SHA256SUMS.txt`: 3,862 of 3,862 files OK.
- Cite (as PhysioNet asks): Santos DA, Duarte M. A Public Database of Human Balance Evaluations. PeerJ Preprints
  4:e2162v1, 2016. doi:10.7287/peerj.preprints.2162v1
- And PhysioNet (as above).

## 3. GSTRIDE

- License: Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/
- URL: https://zenodo.org/records/6883292 (file `GSTRIDE_database.zip`, 1,371,421,673 bytes)
- Version: Zenodo record 6883292 (v0). DOI: 10.5281/zenodo.6883292
- Used: `Database_register.xlsx` (163 people: falls in the past year, age, sex, height, 4-m gait speed, TUG, SPPB,
  foot-IMU gait summary) and `Test_outputs_gait_analysis/`. We did not run the dataset's own Python code.
- Checksum: MD5 64a658eb93e414f3975db056b41f187f, matches the one Zenodo publishes.
- Cite (as the Zenodo record lists it): García-Villamil Neira G, Neira Álvarez M, Huertas Hoyas E, Ruiz Ruiz L,
  García-de-Villa S, del-Ama AJ, Rodríguez Sánchez MC, Jiménez Ruiz A. GSTRIDE: A database of frailty and functional
  assessments with inertial gait data from elderly fallers and non-fallers populations. Zenodo, 2022.
  doi:10.5281/zenodo.6883292

## 4. Mendeley Data 8s2chwtzjw (modified 30-second chair stand and 6-month falls): SKIPPED

- License listed: CC BY 4.0. DOI: 10.17632/8s2chwtzjw.2 (Siriphorn A; article: Ann Phys Rehabil Med 2019,
  doi:10.1016/j.rehab.2019.08.003)
- Why skipped: the public file URL (`https://data.mendeley.com/public-files/datasets/8s2chwtzjw/files/6d83d86b-…/file_downloaded`)
  answers with a Cloudflare "Just a moment…" bot check instead of the file, from both the training machine and
  this Mac. Getting past it would mean defeating a bot check, which we don't do. No data from it was used. The app keeps
  the CDC STEADI 30-second chair stand norms (src/lib/motion-checks-math.ts) for chair stands.

## Published cut-points and medicine lists used by the app (not data)

- CDC STEADI: Timed Up and Go (12 s or longer), 30-Second Chair Stand norms by age and sex, "Medications Linked to
  Falls". https://www.cdc.gov/steadi/
- Studenski S, et al. Gait speed and survival in older adults. JAMA 2011;305(1):50-58 (walking speed below 1.0 m/s);
  Montero-Odasso M, et al. J Gerontol A Biol Sci Med Sci 2005;60(10):1304-1309.
- Shumway-Cook A, Brauer S, Woollacott M. Phys Ther 2000;80(9):896-903 (TUG 13.5 s, compared only).
- 2023 American Geriatrics Society Beers Criteria Update Expert Panel. J Am Geriatr Soc 2023;71(7):2052-2081.
  doi:10.1111/jgs.18372
