/**
 * Static image registry. Every picture in the app is bundled, so nothing here
 * needs the network — the player and Tonight still render offline.
 *
 * The covers and section art were AI-generated for the static build. Swap any
 * file in `assets/images/covers` or `assets/images/sections` without touching
 * the screens: they only ever ask this module for an image by key.
 */

export const COVERS = {
  'human-body': require('@/assets/images/covers/human-body.webp'),
  history: require('@/assets/images/covers/history.webp'),
  presentation: require('@/assets/images/covers/presentation.webp'),
  calculus: require('@/assets/images/covers/calculus.webp'),
  certification: require('@/assets/images/covers/certification.webp'),
  japanese: require('@/assets/images/covers/japanese.webp'),
  'night-desk': require('@/assets/images/covers/night-desk.webp'),
} as const;

export type CoverKey = keyof typeof COVERS;

export const SECTION_ART = {
  nervous: require('@/assets/images/sections/nervous.webp'),
  circulatory: require('@/assets/images/sections/circulatory.webp'),
  respiratory: require('@/assets/images/sections/respiratory.webp'),
  digestive: require('@/assets/images/sections/digestive.webp'),
  skeletal: require('@/assets/images/sections/skeletal.webp'),
  muscular: require('@/assets/images/sections/muscular.webp'),
  excretory: require('@/assets/images/sections/excretory.webp'),
  endocrine: require('@/assets/images/sections/endocrine.webp'),
} as const;

export type SectionArtKey = keyof typeof SECTION_ART;

/** "Nervous system" → the nervous art. Anything unmatched falls back to the topic cover. */
/**
 * A picture for a section, by the first word of its title. Titles can come
 * from a student's file (via analysis), so the word is only ever a lookup
 * key in this table, never anything inherited from Object (§6).
 */
export function artForSection(name: string) {
  const key = name.toLowerCase().split(' ')[0] ?? '';
  return Object.hasOwn(SECTION_ART, key) ? SECTION_ART[key as SectionArtKey] : COVERS['human-body'];
}

/** Each topic kind gets a stock cover, so the Create wizard can show a picture per kind. */
export const KIND_COVER: Record<string, CoverKey> = {
  Exam: 'human-body',
  Discussion: 'history',
  Presentation: 'presentation',
  Assignment: 'calculus',
  Certification: 'certification',
  Personal: 'japanese',
};
