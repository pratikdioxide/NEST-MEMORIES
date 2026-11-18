export const SITE = {
  name: process.env.SITE_NAME || 'Nest',
  person: process.env.PERSON_NAME || 'Their name',
  dates: process.env.PERSON_DATES || '',
  quote: process.env.SITE_QUOTE || 'Gone from sight, never from our hearts.',
};
export type Site = typeof SITE;
