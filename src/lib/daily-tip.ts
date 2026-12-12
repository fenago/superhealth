/** Short, plain health and money tips for families. One a day, picked by day of the year. */
export const TIPS: string[] = [
  'Ask for the cash price. It can be cheaper than your copay.',
  'Urgent care costs far less than the ER for a sprain, a cut or a fever.',
  'Ask your pharmacist if there is a generic. It is often the same medicine for much less.',
  'A yearly checkup is usually free with insurance. Book it on your birthday so you never forget.',
  'Keep a list of your medicines in your phone. Show it at every visit.',
  'Drink a glass of water before each meal. It helps with energy and fullness.',
  'A 10-minute walk after dinner helps lower blood sugar.',
  'Ask for an itemized bill. Mistakes are common, and you can dispute them.',
  'Many hospitals have charity care. Ask the billing office about financial assistance.',
  'A 90-day supply of a regular medicine often costs less than three 30-day fills.',
  'Check your blood pressure at the same time of day for readings you can compare.',
  'Sleep and screens do not mix. Put phones away 30 minutes before bed.',
  'Telehealth visits can cost less than an office visit for simple problems.',
  'Wash hands for 20 seconds, about two rounds of Happy Birthday.',
  'Pharmacy discount cards can beat your insurance price. Compare before you pay.',
  'Keep a small first-aid kit at home and one in the car.',
  'Kids need their vaccines on time. Keep their shot record in a safe place.',
  'Ask: "Is this test really needed today?" It is a fair question.',
  'Community health centers charge by income. Look for one near you.',
  'Stand up and stretch once an hour if you sit all day.',
  'A payment plan for a medical bill is often interest-free. Just ask.',
  'Write down your questions before a doctor visit, most important first.',
  'Fruits and vegetables in season cost less and taste better.',
  'Frozen vegetables are just as healthy as fresh, and they keep.',
  'Know your numbers: blood pressure, blood sugar and cholesterol.',
  'Take medicines with a daily habit, like brushing your teeth, so you remember.',
  'Never share prescription medicines, even with family.',
  'Throw out expired medicines at a pharmacy take-back box.',
  'Ask if the lab is in your network before blood work. Out-of-network labs cost more.',
  'Free flu shots are offered at many pharmacies each fall.',
  'Laughing with family really helps with stress. Plan something fun this week.',
  'Five minutes of slow breathing can calm a racing heart.',
  'Dental cleanings twice a year cost less than fixing a cavity.',
  'Keep emergency numbers on the fridge for kids and sitters.',
  'Ask for a written estimate before a planned procedure.',
  'Sugary drinks add up fast. Try water with lemon or fruit.',
  'Get your eyes checked if headaches come after reading or screens.',
  'Your health savings account (HSA or FSA) can pay for glasses, bandages and more.',
  'Talk to someone if you feel low for two weeks or more. Help is out there.',
  'Store medicines up high and out of sight of small children.',
  'Morning sunlight helps you sleep better at night.',
  'Check your explanation of benefits (EOB) before you pay a bill.',
];

/** Day of the year, 1-366. */
function dayOfYear(d: Date) {
  const start = new Date(d.getFullYear(), 0, 0);
  return Math.floor((d.getTime() - start.getTime()) / 86_400_000);
}

/** The tip for a given date (today by default). Same tip all day. */
export function tipFor(d: Date = new Date()): string {
  return TIPS[dayOfYear(d) % TIPS.length];
}
