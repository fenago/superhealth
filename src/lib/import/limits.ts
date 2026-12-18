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
  /**
   * About how long one scanned page takes to read (seconds), for the minutes estimate before any page
   * is read; after the first pages the measured speed is used (ScanPace below). The iPhone reads a page
   * in bands (~0.8 s a band on the simulator, a few bands a page); Android's ML Kit reads a whole page
   * in ~0.75 s (emulator). 4 s was about 3x too slow on Android.
   */
  secondsPerScannedPage: 2.5,
  secondsPerScannedPageAndroid: 1,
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

/** The first guess of seconds per scanned page on this kind of phone ('ios' | 'android' | other). */
export const scanSecondsFor = (os: string, l: Pick<ImportLimits, 'secondsPerScannedPage' | 'secondsPerScannedPageAndroid'> = IMPORT_LIMITS) =>
  os === 'android' ? l.secondsPerScannedPageAndroid : l.secondsPerScannedPage;

/**
 * Minutes to read `pages` scanned pages, rounded up (at least 1). `secs` is seconds a page: the
 * measured speed (ScanPace) when known, else the phone's first guess.
 */
export const scannedMinutes = (pages: number, l: Pick<ImportLimits, 'secondsPerScannedPage'> | number = IMPORT_LIMITS) =>
  Math.max(1, Math.ceil((pages * (typeof l === 'number' ? l : l.secondsPerScannedPage)) / 60));

/**
 * The real reading speed of a file's scanned pages, measured as it goes: from the first page seen
 * done to the latest. Until `minPages` pages are measured it gives the first guess. Pure (time is passed in).
 */
export class ScanPace {
  private seen = new Map<string, { t0: number; d0: number; t: number; d: number }>();
  constructor(private minPages = 3) {}
  /** Note how many pages of a file are done at time `now` (ms). */
  note(id: string, done: number, now: number) {
    const s = this.seen.get(id);
    if (!s || done < s.d0) this.seen.set(id, { t0: now, d0: done, t: now, d: done });
    else if (done > s.d) this.seen.set(id, { ...s, t: now, d: done });
  }
  /** Seconds a page, measured, or `guess` until enough pages were read. */
  seconds(id: string, guess: number): number {
    const s = this.seen.get(id);
    if (!s || s.d - s.d0 < this.minPages || s.t <= s.t0) return guess;
    return (s.t - s.t0) / 1000 / (s.d - s.d0);
  }
  forget(id: string) {
    this.seen.delete(id);
  }
}
