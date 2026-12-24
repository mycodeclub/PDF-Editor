import type { IconName } from '../../shared/icon';

export const STEPS = [
  {
    title: 'Select the words you need',
    text: 'Highlight a sentence and copy it, or send it straight to your notes.',
    image: 'shots/step-text.webp',
    alt: 'Two rows of a physics page selected, with buttons to copy them or add them to a new PDF',
  },
  {
    title: 'Capture a graph or formula',
    text: 'Draw a box around it. It’s captured sharply, ready for print.',
    image: 'shots/step-capture.webp',
    alt: 'A box being drawn around a graph of three waves',
  },
  {
    title: 'Make it your own',
    text: 'Everything lands in order in your PDF. Move it, resize it and add your own words.',
    image: 'shots/step-notes.webp',
    alt: 'A page of notes with the copied sentence, the graph and a typed note',
  },
];

/** Measured on page 1 of notes.pdf at 300 dots per inch, with inkCoverage in core/engine/tone.ts. */
export const INK = [
  { name: 'Ordinary gray', share: 18.6 },
  { name: 'Clear gray', share: 6.2 },
  { name: 'Black and white', share: 3.0 },
];

export const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: 'text', title: 'Edit text', text: 'Change words in the PDF’s own font, with size, colour, bold and italic.' },
  { icon: 'image', title: 'Add images', text: 'Drop in a photo, diagram, stamp or signature, or paste one with Ctrl+V.' },
  { icon: 'plus', title: 'Create PDFs', text: 'Start from a blank page and add text, pictures and more pages.' },
  { icon: 'beside', title: 'Read side by side', text: 'Keep one PDF open for reading while you work on another.' },
  { icon: 'crop', title: 'Copy and capture', text: 'Take text or any area of a page, and use it here or in another app.' },
  { icon: 'pages', title: 'Arrange pages', text: 'Add, copy, delete, rotate and reorder pages, or insert another PDF.' },
  { icon: 'contrast', title: 'Convert to gray', text: 'Make some or all pages black and white, with the ink use shown first.' },
  { icon: 'print', title: 'Print', text: 'Send pages to any printer your device can use, without saving first.' },
];

/** Total edits made by `npm run test:fidelity` on the files in test/pdfs. */
export const TEST_EDITS = 205;

export const QUESTIONS = [
  {
    ask: 'Is it really free?',
    answer: 'Yes. There are no paid features, limits, adverts or watermarks. The code is open source under the MIT licence.',
  },
  {
    ask: 'Which black-and-white style should I use?',
    answer:
      'Clear gray suits most notes and slides. Use plain gray for pages with photos, and black and white for pages that are only text or for an old printer. You see all three before you choose.',
  },
  {
    ask: 'Can I copy text from a scanned book?',
    answer:
      'Not as text, because a scan is a picture of the page. You can still capture any part of it as an image and put it in your notes. The same goes for Hindi and other Indian scripts.',
  },
  {
    ask: 'Does it work on a phone?',
    answer: 'Yes, in the phone’s browser. The book and your notes take turns on the screen. Very large PDFs are easier on a computer.',
  },
  {
    ask: 'Can I use it without internet?',
    answer:
      'Yes. Open the site once with internet and give it a minute to finish storing itself. After that it works offline, in the browser or as an installed app.',
  },
  {
    ask: 'Are my notes saved automatically?',
    answer:
      'Yes, in this browser on this device. If you refresh or close the page, your last five documents are on the start page, where you can also delete them. They aren’t sent anywhere, so other devices won’t have them. Clearing your browser’s data removes them, so download anything you want to keep. PDFs with a password are never stored.',
  },
  {
    ask: 'What can’t it edit yet?',
    answer:
      'Scanned pages, Hindi, Arabic and similar scripts, and text inside grouped graphics. Existing text is edited one line at a time, so a longer sentence doesn’t flow on to the next line.',
  },
  {
    ask: 'Can I open a password-protected PDF?',
    answer: 'Yes, if you know the password. It stays on your device. The copy you save has no password.',
  },
];
