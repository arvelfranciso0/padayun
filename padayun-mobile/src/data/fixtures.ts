/**
 * Static fixtures lifted from Padayon.dc.html. No network, no persistence:
 * each stands in for an API that doesn't exist yet, and goes when it does.
 * Topics, analysis, plans and the calendar now come from the API; what is
 * left here is the session player, feedback and the paywall (milestones 8–10).
 */

import type { SectionArtKey } from './images';

export const REVIEW_MULTIPLIER = 1.25;

export type SessionType = 'Learn' | 'Practice' | 'Review';

export type Session = {
  n: number;
  type: SessionType;
  title: string;
  min: string;
  src: string;
  /** Which section illustration the card shows. */
  art: SectionArtKey;
};

export const SESSIONS_CALM: Session[] = [
  { n: 1, type: 'Learn', title: 'Nervous system overview', min: '20 min', src: 'Handout 3 · p. 12–14', art: 'nervous' },
  { n: 2, type: 'Practice', title: 'Neurons: signal path', min: '12 min', src: '12 recall questions', art: 'nervous' },
  { n: 3, type: 'Review', title: 'Circulatory system', min: '8 min', src: 'Learned 22 Aug', art: 'circulatory' },
];

export const CONCEPTS = [
  {
    name: 'Neurons',
    lede: 'A neuron carries one signal in one direction. Everything else about the nervous system is built on that.',
    pts: [
      'Dendrites receive, axon sends — the direction never reverses.',
      'The myelin sheath speeds the signal; damage to it slows conduction.',
      'The synapse is a gap. The signal crosses it chemically, not electrically.',
    ],
  },
  {
    name: 'Reflex arc',
    lede: 'A reflex skips the brain. The spinal cord decides, which is why it is fast.',
    pts: [
      'Receptor → sensory neuron → spinal cord → motor neuron → muscle.',
      'No conscious signal is involved, so the response precedes awareness.',
      'Withdrawal from heat is the standard exam example.',
    ],
  },
  {
    name: 'Central vs peripheral',
    lede: 'Two divisions, split by location, not by function.',
    pts: [
      'CNS is brain and spinal cord only.',
      'PNS is every nerve outside those two.',
      'The autonomic branch runs organs without instruction.',
    ],
  },
  {
    name: 'Synaptic transmission',
    lede: 'Neurotransmitters cross the gap and are then cleared. Clearance matters as much as release.',
    pts: [
      'Vesicles release transmitter into the cleft.',
      'Receptors on the next cell open ion channels.',
      'Reuptake or breakdown ends the signal.',
    ],
  },
];

/** [name, concept count, estimate] */
export const SECTIONS: [string, number, string][] = [
  ['Nervous system', 9, '68 min'],
  ['Circulatory system', 8, '62 min'],
  ['Respiratory system', 6, '46 min'],
  ['Digestive system', 7, '52 min'],
  ['Skeletal system', 5, '36 min'],
  ['Muscular system', 5, '38 min'],
  ['Excretory system', 4, '30 min'],
  ['Endocrine system', 6, '48 min'],
];

export const CONFIDENCE = [
  { label: 'Lost me', effect: 'relearn tomorrow', lvl: 1 },
  { label: 'Shaky', effect: 'extra practice', lvl: 2 },
  { label: 'Getting it', effect: 'review in 3 days', lvl: 3 },
  { label: 'Solid', effect: 'review in 6 days', lvl: 4 },
];

export const HARD_TAGS = [
  'Too much at once',
  'Wording in the handout',
  'No example',
  'Ran out of time',
];

export const CHANGES = [
  {
    tag: 'MOVED',
    what: 'Neurons becomes a practice session tomorrow',
    why: 'Shaky twice in a row, so recall comes before new material.',
  },
  {
    tag: 'PUSHED',
    what: 'Circulatory review moves to Friday',
    why: 'It was at 4 days; a 6-day gap holds it better.',
  },
  {
    tag: 'ADDED',
    what: '4 extra minutes a night until 1 Sep',
    why: 'Absorbs the reordering without touching the deadline.',
  },
] as const;

export const PLANS = [
  { id: 'month', name: 'Monthly', price: '₱149', per: 'a month', note: 'Cancel any time', save: '' },
  { id: 'term', name: 'Per term', price: '₱359', per: '4 months', note: '₱90 a month', save: 'Save 40%' },
  { id: 'year', name: 'Yearly', price: '₱899', per: '12 months', note: '₱75 a month', save: 'Save 50%' },
];

export const SUB_FEATURES: [string, boolean][] = [
  ['Unlimited topics and deadlines', true],
  ['Reads PDFs, slides and photos of your notes', true],
  ['The plan reschedules itself when you miss a night', true],
  ['Weak-area drills built from your own material', true],
  ['Free plan: one topic, 20 pages of material', false],
];

export const EMPTY_STATES = {
  topics: {
    kicker: 'Nothing planned yet',
    head: 'Start with one deadline.',
    body: 'Name what is coming, when it is, and how long you can sit down for. The plan comes after that.',
    cta: 'Create a topic',
  },
  today: {
    kicker: 'Tuesday 26 August',
    head: 'Nothing due today.',
    body: 'You are a day ahead. Wednesday is 44 minutes, starting with neurons practice.',
    cta: 'Work ahead anyway',
  },
} as const;

/** 245 min -> "4 h 5 m"; anything under an hour stays "45 min". */
export const hm = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} m` : `${m} min`);

export const keptSections = (dropped: string[]) => SECTIONS.filter((s) => !dropped.includes(s[0]));

export const totalMinutes = (dropped: string[]) =>
  keptSections(dropped).reduce((a, s) => a + parseInt(s[2], 10), 0);

export const neededMinutes = (dropped: string[]) =>
  Math.round(totalMinutes(dropped) * REVIEW_MULTIPLIER);

/** The signed-in user. Better Auth owns the real record. */
export const USER = { name: 'Mika Larsen', preferredName: 'Mika', email: 'mika@uni.edu', passwordChanged: '12 Aug' };
