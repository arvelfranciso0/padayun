/**
 * Static fixtures lifted from Padayon.dc.html. No network, no persistence —
 * these stand in for the API until the backend exists.
 */

import type { CoverKey, SectionArtKey } from './images';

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

export const TOPIC = {
  kind: 'Exam',
  title: 'Human Body\nSystems',
  when: 'Sat 6 Sep · 08:00',
  learned: '3 of 8 systems learned',
  progress: '38%',
};

/**
 * Where a topic is in the loop. Only `planned` topics have nights to show;
 * the other two render their honest in-between state instead of a fake plan.
 */
export type TopicStage = 'planned' | 'analysing' | 'no-materials';

export type Topic = {
  id: string;
  kind: string;
  title: string;
  course: string;
  when: string;
  /** Short date range for headers: "Tue 26 Aug – Sat 6 Sep". */
  span: string;
  days: number;
  cover: CoverKey;
  progress: number;
  note: string;
  stage: TopicStage;
  blurb: string;
};

export const TOPICS: Topic[] = [
  {
    id: 'bio101',
    kind: 'Exam',
    title: 'Human Body Systems',
    course: 'BIO 101',
    when: 'Sat 6 Sep · 08:00',
    span: 'Tue 26 Aug – Sat 6 Sep',
    days: 12,
    cover: 'human-body',
    progress: 0.38,
    note: '3 of 8 systems learned',
    stage: 'planned',
    blurb:
      'Eight body systems, from neurons to hormones, built from Handout 3, Lecture 4 and your scanned notes. Twelve nights, Sundays off, and the exam date stays where it is.',
  },
  {
    id: 'hist2',
    kind: 'Discussion',
    title: 'The 1896 Revolution',
    course: 'HIST 2',
    when: 'Thu 11 Sep · 10:30',
    span: 'Tue 26 Aug – Thu 11 Sep',
    days: 17,
    cover: 'history',
    progress: 0,
    note: 'Reading 2 files',
    stage: 'analysing',
    blurb:
      'Seminar discussion on the Katipunan and the first phase of the revolution. Two readings are being mapped into sections now.',
  },
  {
    id: 'cloud',
    kind: 'Certification',
    title: 'Cloud Practitioner',
    course: 'Self-paced',
    when: 'Sat 4 Oct · 09:00',
    span: 'Tue 26 Aug – Sat 4 Oct',
    days: 40,
    cover: 'certification',
    progress: 0.12,
    note: '1 of 6 domains learned',
    stage: 'planned',
    blurb: 'Six exam domains from the official study guide, twenty minutes a night on weekdays.',
  },
  {
    id: 'pitch',
    kind: 'Presentation',
    title: 'Capstone pitch',
    course: 'ENTREP 4',
    when: 'Mon 15 Sep · 13:00',
    span: 'Tue 26 Aug – Mon 15 Sep',
    days: 21,
    cover: 'presentation',
    progress: 0,
    note: 'No materials yet',
    stage: 'no-materials',
    blurb: 'Ten-minute pitch to the panel. Add your deck and the rubric and the plan will be built from them.',
  },
  {
    id: 'math21',
    kind: 'Assignment',
    title: 'Integration problem set',
    course: 'MATH 21',
    when: 'Fri 19 Sep · 23:59',
    span: 'Tue 26 Aug – Fri 19 Sep',
    days: 25,
    cover: 'calculus',
    progress: 0,
    note: 'No materials yet',
    stage: 'no-materials',
    blurb: 'Problem set 4: substitution, by parts and partial fractions.',
  },
  {
    id: 'kana',
    kind: 'Personal',
    title: 'Hiragana & katakana',
    course: 'Personal',
    when: 'Sun 26 Oct',
    span: 'Tue 26 Aug – Sun 26 Oct',
    days: 62,
    cover: 'japanese',
    progress: 0.21,
    note: '2 of 9 rows learned',
    stage: 'planned',
    blurb: 'Both kana scripts before the trip. Fifteen minutes a night.',
  },
];

export const topicById = (id?: string) => TOPICS.find((t) => t.id === id) ?? TOPICS[0];

export const SESSIONS_CALM: Session[] = [
  { n: 1, type: 'Learn', title: 'Nervous system overview', min: '20 min', src: 'Handout 3 · p. 12–14', art: 'nervous' },
  { n: 2, type: 'Practice', title: 'Neurons: signal path', min: '12 min', src: '12 recall questions', art: 'nervous' },
  { n: 3, type: 'Review', title: 'Circulatory system', min: '8 min', src: 'Learned 22 Aug', art: 'circulatory' },
];

export const SESSIONS_OVERDUE: Session[] = [
  { n: 1, type: 'Learn', title: 'Nervous system overview', min: '20 min', src: 'Handout 3 · p. 12–14', art: 'nervous' },
  { n: 2, type: 'Practice', title: 'Neurons: signal path', min: '18 min', src: '18 recall questions', art: 'nervous' },
  { n: 3, type: 'Learn', title: 'Blood circulation path', min: '15 min', src: 'Lecture 4 · p. 3–9', art: 'circulatory' },
  { n: 4, type: 'Review', title: 'Skeletal + muscular', min: '12 min', src: 'Carried from Monday', art: 'skeletal' },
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

export type MaterialState = 'queued' | 'reading' | 'mapping' | 'ready' | 'failed';

export const FILES: { name: string; meta: string; st: MaterialState; fix?: string }[] = [
  { name: 'BIO101_Handout3.pdf', meta: '24 pages · 9 concepts', st: 'ready' },
  { name: 'Lecture4_Systems.pptx', meta: '41 slides', st: 'mapping' },
  { name: 'Notes_scan_22Aug.jpg', meta: 'reading handwriting', st: 'reading' },
  { name: 'Circulatory_notes.pdf', meta: '3rd in queue', st: 'queued' },
  {
    name: 'syllabus.uni.edu/bio101',
    meta: 'needs a login',
    st: 'failed',
    fix: 'Download the page and upload the file instead.',
  },
  {
    name: 'Notes_scan_23Aug.jpg',
    meta: 'blurry past p. 2',
    st: 'failed',
    fix: 'Retake it in better light, or type the notes in.',
  },
];

export const SOURCES = [
  { label: 'PDF', icon: 'file' },
  { label: 'Slides', icon: 'slides' },
  { label: 'Scan notes', icon: 'scan' },
  { label: 'Link', icon: 'link' },
  { label: 'Paste text', icon: 'text' },
  { label: 'Photo', icon: 'camera' },
] as const;

export const KINDS = ['Exam', 'Discussion', 'Presentation', 'Assignment', 'Certification', 'Personal'];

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

export type PlanNight = {
  d: string;
  /** "Tonight", "Rest", "Heaviest" — a fact about the night, or empty. */
  w: string;
  min: number;
  art?: SectionArtKey;
  sessions: { type: SessionType; title: string; min: number }[];
};

/** Night-by-night plan, Tue 26 Aug to the exam. Minutes always sum per night. */
export const PLAN_NIGHTS: PlanNight[] = [
  {
    d: 'Tue 26 Aug', w: 'Tonight', min: 40, art: 'nervous',
    sessions: [
      { type: 'Learn', title: 'Nervous system overview', min: 20 },
      { type: 'Practice', title: 'Neurons: signal path', min: 12 },
      { type: 'Review', title: 'Circulatory system', min: 8 },
    ],
  },
  {
    d: 'Wed 27 Aug', w: '', min: 44, art: 'nervous',
    sessions: [
      { type: 'Practice', title: 'Neurons practice', min: 14 },
      { type: 'Learn', title: 'Reflex arc', min: 16 },
      { type: 'Learn', title: 'Synaptic transmission', min: 14 },
    ],
  },
  {
    d: 'Thu 28 Aug', w: '', min: 40, art: 'circulatory',
    sessions: [
      { type: 'Learn', title: 'Heart chambers', min: 22 },
      { type: 'Learn', title: 'Blood circulation path', min: 18 },
    ],
  },
  {
    d: 'Fri 29 Aug', w: '', min: 40, art: 'circulatory',
    sessions: [
      { type: 'Practice', title: 'Blood path practice', min: 24 },
      { type: 'Review', title: 'Nervous system', min: 16 },
    ],
  },
  {
    d: 'Sat 30 Aug', w: '', min: 30, art: 'respiratory',
    sessions: [{ type: 'Learn', title: 'Respiratory: gas exchange', min: 30 }],
  },
  { d: 'Sun 31 Aug', w: 'Rest', min: 0, sessions: [] },
  {
    d: 'Mon 1 Sep', w: '', min: 46, art: 'digestive',
    sessions: [
      { type: 'Learn', title: 'Digestive tract', min: 18 },
      { type: 'Learn', title: 'Enzymes', min: 16 },
      { type: 'Review', title: 'Circulatory system', min: 12 },
    ],
  },
  {
    d: 'Tue 2 Sep', w: '', min: 40, art: 'excretory',
    sessions: [
      { type: 'Learn', title: 'The nephron', min: 24 },
      { type: 'Practice', title: 'Digestive practice', min: 16 },
    ],
  },
  {
    d: 'Wed 3 Sep', w: '', min: 44, art: 'endocrine',
    sessions: [
      { type: 'Learn', title: 'Hormones and glands', min: 28 },
      { type: 'Practice', title: 'Weak-area drill', min: 16 },
    ],
  },
  {
    d: 'Thu 4 Sep', w: 'Heaviest', min: 70, art: 'muscular',
    sessions: [
      { type: 'Practice', title: 'Full mixed practice · all 8 systems', min: 50 },
      { type: 'Review', title: 'Skeletal + muscular', min: 20 },
    ],
  },
  {
    d: 'Fri 5 Sep', w: '', min: 52, art: 'nervous',
    sessions: [
      { type: 'Practice', title: 'Neurons + blood path', min: 22 },
      { type: 'Practice', title: 'Past paper, timed', min: 30 },
    ],
  },
];

export type ConceptState = 'done' | 'now' | 'weak' | 'todo';

export const CONCEPT_LIST: [string, ConceptState][] = [
  ['Skeletal system', 'done'],
  ['Muscular system', 'done'],
  ['Respiratory system', 'done'],
  ['Nervous system', 'now'],
  ['Circulatory system', 'weak'],
  ['Digestive system', 'todo'],
  ['Excretory system', 'todo'],
  ['Endocrine system', 'todo'],
];

export const WEAK_AREAS = [
  { name: 'Neurons', note: 'Shaky twice · nervous system', v: '2 of 9' },
  { name: 'Blood circulation path', note: 'Missed 4 of 6 recall questions', v: '4 of 6' },
];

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

/** Minutes scheduled per calendar day, keyed `month-date` with a 0-indexed month. */
export const MIN_BY: Record<string, number> = {
  '7-17': 40, '7-18': 35, '7-20': 40, '7-21': 30, '7-22': 35, '7-24': 40, '7-26': 40,
  '7-27': 44, '7-28': 40, '7-29': 40, '7-30': 30, '8-1': 46, '8-2': 40, '8-3': 44,
  '8-4': 70, '8-5': 52,
};

export const MISSED_DAYS = ['7-19'];

export const EMPTY_STATES = {
  topics: {
    kicker: 'Nothing planned yet',
    head: 'Start with one deadline.',
    body: 'Name what is coming, when it is, and how long you can sit down for. The plan comes after that.',
    cta: 'Create a topic',
  },
  materials: {
    kicker: 'Human Body Systems',
    head: 'No materials on this topic.',
    body: 'Upload a handout, slides, or a photo of your notes. Without material the plan can only use section titles.',
    cta: 'Add materials',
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
