/**
 * Bulk import limits, all in one place so they can be changed once real phones are measured.
 * (Another agent is measuring real numbers; these are safe first guesses.)
 */
export const IMPORT_LIMITS = {
  /** Files per pick. More are not added; the person is told to pick the rest after. */
  filesPerBatch: 50,
  /** Pages in a PDF with a text layer. */
  textPdfPages: 2000,
  /** Scanned pages read with OCR per file; pages after this are left out and the person is told. */
  scannedPagesPerFile: 300,
  /** Over this many scanned pages, show "this will take about N minutes; keep the app open and the phone plugged in". */
  scannedWarnOver: 30,
  /** About how long one scanned page takes to read on a phone (seconds), for the minutes estimate. */
  secondsPerScannedPage: 4, // measured 1.5 to 5 s a page on iPhone
  /** Plain text file size (bytes). */
  textFileBytes: 100 * 1024 * 1024,
  /** A JSON file is parsed whole (hospital "download my record" files): bigger ones are read as text. */
  jsonParseBytes: 30 * 1024 * 1024,
  /** Largest PDF file (bytes). Up to pdfOpenBytes it is read page by page; above that, OCR only. */
  pdfBytes: 300 * 1024 * 1024,
  /** A PDF bigger than this is not read into memory: its pages are counted and read with OCR only. */
  pdfOpenBytes: 50 * 1024 * 1024,
  /** Scanned pages read per OCR call (measured: 2 to 5 is best). */
  ocrPagesPerCall: 4,
  /** A Word (.docx) file (bytes): unzipped whole. */
  docxBytes: 50 * 1024 * 1024,
  /** A photo (bytes). */
  photoBytes: 50 * 1024 * 1024,
  /** A big text file is read in pieces of this many bytes (one "page" of progress each). */
  textPieceBytes: 512 * 1024,
  /** Most characters in one part of a saved document; a bigger file is still ONE document, its words kept in parts. Same as repo MAX_DOC_TEXT. */
  docChars: 1_500_000,
  /** Most characters in one saved document in all (an absurd file is refused as too big). */
  docMaxChars: 200 * 1024 * 1024,
  /** Finished jobs are cleared from the list (and their kept copies deleted) after this many days. */
  keepFinishedDays: 7,
} as const;

export type ImportLimits = { [K in keyof typeof IMPORT_LIMITS]: number };

/** Minutes to read `pages` scanned pages, rounded up (at least 1). */
export const scannedMinutes = (pages: number, l: Pick<ImportLimits, 'secondsPerScannedPage'> = IMPORT_LIMITS) =>
  Math.max(1, Math.ceil((pages * l.secondsPerScannedPage) / 60));
