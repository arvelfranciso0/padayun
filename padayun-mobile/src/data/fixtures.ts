/**
 * Static fixtures lifted from Padayon.dc.html. No network, no persistence:
 * each stands in for an API that doesn't exist yet, and goes when it does.
 * Everything now comes from the API or the store; what is left here is the
 * plans' list prices, the topics empty state's words, and the session card's
 * shape.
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

/**
 * Plus's list prices (CLAUDE.md §2), shown on the paywall only where nothing
 * can be bought, so the student still sees what Plus costs. Where it can,
 * every price comes from the store, which knows the student's country.
 */
export const PLANS = [
  { id: 'month', name: 'Monthly', price: '₱149', per: 'a month', note: 'Cancel any time', save: '' },
  { id: 'term', name: 'Per term', price: '₱359', per: '4 months', note: '₱90 a month', save: 'Save 40%' },
  { id: 'year', name: 'Yearly', price: '₱899', per: '12 months', note: '₱75 a month', save: 'Save 50%' },
];


export const EMPTY_STATES = {
  topics: {
    kicker: 'Nothing planned yet',
    head: 'Start with one deadline.',
    body: 'Name what is coming, when it is, and how long you can sit down for. The plan comes after that.',
    cta: 'Create a topic',
  },
} as const;
