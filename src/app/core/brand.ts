/** Everything that identifies the product. Change this one file to present it under another name. */
export const BRAND = {
  product: 'Sahay PDF',
  author: 'Ankit Sahay',
  role: 'Full-stack .NET and Angular engineer',
  about:
    'I have built software for more than 12 years. I made this editor because the free ones came with adverts, upload limits, or both.',
  /** Shown on the landing page when filled in. */
  links: [] as { label: string; url: string }[],
} as const;
