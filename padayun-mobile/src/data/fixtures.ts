/**
 * Static fixtures lifted from Padayon.dc.html. No network, no persistence:
 * each stands in for an API that doesn't exist yet, and goes when it does.
 * Everything but the paywall now comes from the API; what is left here is
 * the subscription screen's plans and features (milestone 10), the topics
 * empty state's words, and the session card's shape.
 */

import type { SectionArtKey } from './images';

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
} as const;
