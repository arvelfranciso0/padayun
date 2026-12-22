/**
 * Privacy policy and terms, written from what the app actually does (CLAUDE.md
 * §2, §6, §8). DRAFT: have a lawyer review both against the Philippine Data
 * Privacy Act (RA 10173) and the App Store / Google Play rules before release,
 * then set `LEGAL_REVIEWED` to true so the draft notice disappears.
 *
 * Every claim here must stay true of the build. If the app changes how data
 * moves, change this file in the same commit.
 */
export const LEGAL_REVIEWED = false;
export const LEGAL_UPDATED = '22 December 2026';

export type LegalBlock = string | { bullets: string[] };
export type LegalSection = { heading: string; blocks: LegalBlock[] };
export type LegalDoc = { title: string; short: string[]; sections: LegalSection[] };

export const PRIVACY: LegalDoc = {
  title: 'Privacy policy',
  short: [
    'Your materials stay on your device unless you ask for them to be analysed.',
    'What you send for analysis is used to build your plan, and nothing else.',
    'We don’t sell your data or show you ads.',
    'Delete a file, a topic or your whole account, and it’s gone from our servers too.',
  ],
  sections: [
    {
      heading: 'What we collect',
      blocks: [
        {
          bullets: [
            'Account: your name, email, and the name Home greets you with. If you sign in with Google or Apple, we receive your name and email from them.',
            'Your plan: topics, deadlines, sections, sessions, confidence ratings, rest days and minutes a night.',
            'Materials you upload: the files, and, for those you send for analysis, the sections and concepts we extract from them.',
            'Subscription: whether you have Plus and when it renews. Payment is handled by the App Store or Google Play; we never see your card details.',
            'Support emails you send us.',
          ],
        },
        'Your profile photo and any file you add but don’t upload stay on your phone.',
      ],
    },
    {
      heading: 'How analysis works',
      blocks: [
        'Adding a file keeps it on your phone. Uploading it is a separate step you take for each file: it is then kept on our servers for that topic, and nothing more is done with it. Sending it for analysis is a third step. Only the files you send are read by Claude, an AI model made by Anthropic, to find sections and concepts.',
        'We treat your materials as yours: they are used only to build and adapt your plan.',
      ],
    },
    {
      heading: 'Who else handles your data',
      blocks: [
        'We use a few service providers, each only for the job named here:',
        {
          bullets: [
            'Anthropic, to analyse the materials you send.',
            'Our cloud hosting and storage provider, to run the service and keep your uploaded files.',
            'RevenueCat, with Apple and Google, to manage subscriptions.',
          ],
        },
        'We don’t sell your data, and we don’t use it for advertising.',
      ],
    },
    {
      heading: 'Keeping and deleting',
      blocks: [
        'We keep your data while you have an account. Deleting a file or topic removes it from our servers and from your phone. Deleting your account removes everything listed above.',
      ],
    },
    {
      heading: 'Security',
      blocks: [
        'Data travels over encrypted connections. Your sign-in is stored in your phone’s secure storage, and files are only ever reached through short-lived private links.',
      ],
    },
    {
      heading: 'Your rights',
      blocks: [
        'Under the Philippine Data Privacy Act you can ask to see, correct, download or delete your data, and object to how it is used. You can also complain to the National Privacy Commission.',
        'You can see, correct and delete your data yourself in Account. For anything else, including a copy of your data, email us from Help & support.',
      ],
    },
    {
      heading: 'Changes',
      blocks: ['If we change this policy in a way that matters, we’ll tell you in the app before it takes effect.'],
    },
  ],
};

export const TERMS: LegalDoc = {
  title: 'Terms of use',
  short: [
    'Your materials are yours. You let us process them only to build your plan.',
    'Plus is billed by the App Store or Google Play, renews until you cancel it there, and starts with a 7-day free trial.',
    'Padayon helps you plan. It can’t promise a grade.',
  ],
  sections: [
    {
      heading: 'Your account',
      blocks: [
        'Keep your sign-in details to yourself; you’re responsible for what happens in your account. Tell us if you think someone else has used it.',
      ],
    },
    {
      heading: 'Free and Plus',
      blocks: [
        {
          bullets: [
            'Free: one topic and up to 20 pages of material.',
            'Plus: unlimited topics and deadlines, all readers (PDF, slides, photos), self-rescheduling and weak-area drills.',
            'Plus costs ₱149 a month, ₱359 every 4 months, or ₱899 a year, after a 7-day free trial.',
          ],
        },
        'Subscriptions renew automatically and are billed by the App Store or Google Play. Cancel at least a day before renewal in your store’s subscription settings. Refunds follow the store’s own rules. Deleting your Padayon account doesn’t cancel a subscription.',
      ],
    },
    {
      heading: 'Your materials',
      blocks: [
        'You keep all rights to what you add. By sending a file for analysis, you let us process it only to build and adapt your plan. Only send material you have the right to use, such as your own notes or handouts from your course.',
      ],
    },
    {
      heading: 'What Padayon is, and isn’t',
      blocks: [
        'Plans, section estimates and concept cards are generated by software, including AI, from your material. They can be incomplete or wrong. Check anything important against your course, and treat the plan as a guide, not a guarantee of results.',
      ],
    },
    {
      heading: 'Fair use',
      blocks: [
        {
          bullets: [
            'Don’t try to break, overload or get around the limits of the service.',
            'Don’t upload anything illegal, or anything meant to harm the service or other people.',
            'Don’t resell or copy the service itself.',
          ],
        },
        'We may suspend an account that breaks these rules, and will tell you why.',
      ],
    },
    {
      heading: 'Ending',
      blocks: ['You can delete your account at any time from Account. These terms end when you do.'],
    },
    {
      heading: 'The legal part',
      blocks: [
        'These terms are governed by the laws of the Philippines. If we change them in a way that matters, we’ll tell you in the app first.',
      ],
    },
  ],
};
