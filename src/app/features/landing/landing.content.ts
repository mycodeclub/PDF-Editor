export const FEATURES = [
  {
    title: 'Change existing text',
    text: 'Click a line and type. It keeps the PDF’s own font wherever that font has the letters you need, and you can change size, colour, bold and italic.',
  },
  {
    title: 'Keep amounts lined up',
    text: 'Hold a line by its left edge, centre or right edge, so a longer price still ends where the column does.',
  },
  {
    title: 'Add images',
    text: 'Drag in a logo, stamp, photo or signature. Move it, resize it, or remove a picture that was already there.',
  },
  { title: 'Add new text', text: 'Put a note, name or date anywhere on the page, in a sans, serif or mono typeface.' },
  { title: 'Rearrange pages', text: 'Add, copy, delete, rotate and reorder pages, or insert all the pages of another PDF.' },
  {
    title: 'Save or print',
    text: 'Save a copy, or print to any printer your device can use. When you save, each edited page is checked against what you saw on screen.',
  },
];

/** Results of `npm run test:fidelity` on the files in test/pdfs. Update these when the test files change. */
export const TESTS = [
  { name: 'LaTeX', edits: 90 },
  { name: 'Chrome', edits: 50 },
  { name: 'LibreOffice', edits: 45 },
  { name: 'ReportLab', edits: 20 },
];

export const QUESTIONS = [
  {
    ask: 'Is it really free?',
    answer: 'Yes. There are no paid features, limits, adverts or watermarks. The code is open source under the MIT licence.',
  },
  {
    ask: 'Does it work on a phone?',
    answer:
      'Yes, in the phone’s browser. Very large PDFs are easier on a computer, because the work is limited by the memory of your device.',
  },
  {
    ask: 'What can’t it edit yet?',
    answer:
      'Scanned pages, Hindi, Arabic and similar scripts, and text inside grouped graphics. Text is edited one line at a time, so a longer sentence doesn’t flow on to the next line.',
  },
  {
    ask: 'What if the font doesn’t have a letter I type?',
    answer:
      'Many PDFs contain only the letters they already use. The missing letter is drawn in the closest matching font, and the editor tells you which one it was.',
  },
  {
    ask: 'Can I open a password-protected PDF?',
    answer: 'Yes, if you know the password. It stays on your device. The copy you save has no password.',
  },
  {
    ask: 'What happens to a digital signature?',
    answer:
      'Any change makes an existing digital signature invalid, in this or any other editor. You’ll see a warning when you open a signed file.',
  },
];
