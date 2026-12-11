/**
 * Federal poverty guidelines and Medicaid expansion status, for rough eligibility checks.
 * Source: HHS/ASPE 2025 poverty guidelines (the newest year's numbers are usually a few percent higher).
 * Programs decide eligibility themselves; these checks only point people to where to apply.
 */
export const FPL_YEAR = 2025;
const BASE = { main: [15650, 5500], AK: [19560, 6880], HI: [17990, 6325] } as const;

export function povertyLine(size: number, state = '') {
  const [a, b] = state === 'AK' ? BASE.AK : state === 'HI' ? BASE.HI : BASE.main;
  return a + b * (Math.max(1, size) - 1);
}

export const fplPercent = (income: number, size: number, state = '') => Math.round((income / povertyLine(size, state)) * 100);

/** States that had not expanded Medicaid to adults (as of 2025). Wisconsin covers adults up to 100%. */
export const NON_EXPANSION = ['AL', 'FL', 'GA', 'KS', 'MS', 'SC', 'TN', 'TX', 'WI', 'WY'];

export const STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');

export const FPL_LINK = 'https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines';
