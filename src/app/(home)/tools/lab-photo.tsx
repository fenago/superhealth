/* eslint-disable @typescript-eslint/no-require-imports */
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, Switch, Text, View } from 'react-native';

import { AIGate, pickPhoto, type Photo } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { ReportAnalysisCard, ReportDetailsCard, RowExtras } from '@/components/lab-report-ui';
import { openLink } from '@/components/rich-text';
import { Field, Label } from '@/components/tool-ui';
import { Button, Card, Disclosure, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { RANGES, urgentFor, type RangeKey } from '@/data/ranges';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { aiReady, aiState, parseJSON, runAI, usingCloud, type Part } from '@/lib/ai';
import { chunkText, docKind, DocTextError, docxText, pdfText } from '@/lib/doc-text';
import { announce, press, success } from '@/lib/haptics';
import { cleanRow, extractPrompt, mergeParsed, mergeReports, possiblyMissed, rowId, toISODate, type RawReport, type ReviewMeta, type ReviewRow } from '@/lib/lab-import';
import { parseLabReports, type ParsedReport } from '@/lib/lab-parse';
import { checkLabText, crossCheckLabs, genericLabRows, withoutSensitive } from '@/lib/reader/labs';
import { hideSensitiveFor } from '@/lib/sensitive-cloud';
import { photoPlanForCloud } from '@/lib/photo-privacy';
import { askPhotoChoice } from '@/components/photo-privacy';
import { saveLabReport, zipState, type SaveChoices, type SaveResult, type Source } from '@/lib/lab-store';
import { ocrAvailable, ocrImages, ocrPdf } from '@/lib/ocr';
import { activeId } from '@/lib/people';

/**
 * "Add lab results": one importer for a whole lab report (Labs promise).
 * Photos (several pages), screenshots (multi-select), a PDF or a Word (.docx) file.
 * PDF and Word text is read on the phone (doc-text.ts); the AI (runAI: Gemma on the phone, else the
 * person's own key) copies every result into a strict JSON shape; the person checks, fixes or deletes
 * each row; then lab-store.ts saves it by date with a copy of the source. Magic Snap sends detected
 * lab reports here with ?photo=<uri>.
 */
type FileSrc = { uri: string; name: string; mime: string | null; kind: 'pdf' | 'docx'; text: string };
type Stage = 'pick' | 'reading' | 'review' | 'saved';

const SYSTEM = 'You copy data from medical lab reports into JSON, exactly as printed. You never interpret, convert or guess.';

export default function LabImport() {
  const c = useTheme();
  const t = useT();
  const params = useLocalSearchParams<{ photo?: string; open?: string }>();
  const [stage, setStage] = useState<Stage>('pick');
  const [pages, setPages] = useState<Photo[]>([]);
  const [file, setFile] = useState<FileSrc | null>(null);
  const [progress, setProgress] = useState<{ n: number; total: number } | null>(null);
  const [err, setErr] = useState('');
  const [meta, setMeta] = useState<ReviewMeta>({ collected: '', lab: '', doctor: '' });
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [missed, setMissed] = useState<string[]>([]);
  const [dateErr, setDateErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<(SaveResult & { date: string; urgent: { key: RangeKey; level: 'now' | 'today'; msg: string }[] }) | null>(null);
  const [fromSnap, setFromSnap] = useState(false);
  // A report in a layout we know (Labcorp, Quest and its sellers such as Jason Health, Sonora Quest, Mayo,
  // MyChart), read on the phone without AI (lab-parse.ts). Partial reads are topped up by the AI.
  const [parsed, setParsed] = useState<ParsedReport | null>(null);
  // More reports in the same file, read one after another.
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [more, setMore] = useState<{ report: ParsedReport; text: string }[]>([]);
  const [exact, setExact] = useState(false);
  // Read from a scan or photo by the phone's OCR (Apple Vision / Google ML Kit): worth a closer check.
  const [scanned, setScanned] = useState(false);
  const ocrOk = useMemo(() => ocrAvailable(), []);
  // The second reader (reader/labs.ts): after an exact read shows, the AI reads the same text in the
  // background and only adds what it found that is on the report, and marks values the two read differently.
  // The person can save at any time; nothing they see is changed under them.
  const [aiCheck, setAiCheck] = useState<{ state: 'running' | 'done' | 'failed'; found: ReviewRow[]; review: Record<string, string>; dropped: number } | null>(null);
  const checkStop = useRef<AbortController | null>(null);
  const stopCheck = () => {
    checkStop.current?.abort();
    checkStop.current = null;
  };
  useEffect(() => stopCheck, []);
  /** Start the background AI check of rows the rules read exactly from `text`. */
  const startCheck = (text: string, rs: ReviewRow[]) => {
    stopCheck();
    if (!aiReady(aiState()) || !text.trim() || !rs.length) return setAiCheck(null);
    const ctl = new AbortController();
    checkStop.current = ctl;
    setAiCheck({ state: 'running', found: [], review: {}, dropped: 0 });
    // Low priority: it waits for a quiet moment and stops the moment the person asks the AI something (ai.ts).
    const ask = (system: string, user: string, signal?: AbortSignal) => runAI([{ type: 'text', text: user }], undefined, undefined, system, { tools: false, low: true, signal });
    checkLabText(text, rs, ask, { signal: ctl.signal, cloud: hideSensitiveFor(usingCloud(aiState())) })
      .then((c) => {
        if (ctl.signal.aborted) return;
        if (c.noAnswer) return setAiCheck({ state: 'failed', found: [], review: {}, dropped: 0 });
        const review = Object.fromEntries(Object.entries(c.review).map(([id, v]) => [id, v.value]));
        setAiCheck({ state: 'done', found: c.suggestions, review, dropped: c.result.counts.hallucinated });
        const n = c.suggestions.length + Object.keys(review).length;
        announce(n ? t('labres.aiCheckDone', { count: n }) : t('labres.aiCheckClean'));
      })
      .catch(() => !ctl.signal.aborted && setAiCheck({ state: 'failed', found: [], review: {}, dropped: 0 }));
  };
  const [choices, setChoices] = useState<SaveChoices>({ addDoctor: true });

  // From Magic Snap: start with the photo it already took (adjusted during render, once per photo).
  const [snapPhoto, setSnapPhoto] = useState<string | undefined>(undefined);
  if (params.photo && params.photo !== snapPhoto) {
    setSnapPhoto(String(params.photo));
    setPages([{ uri: String(params.photo) }]);
    setFile(null);
    setFromSnap(true);
  }

  // From the Share / Open with menu: a PDF or Word file another app handed over (+native-intent.tsx).
  const [opened, setOpened] = useState<string | undefined>(undefined);
  if (params.open && params.open !== opened) setOpened(String(params.open));

  const reset = () => {
    setStage('pick');
    setPages([]);
    setFile(null);
    setErr('');
    setRows([]);
    setMissed([]);
    setMeta({ collected: '', lab: '', doctor: '' });
    setResult(null);
    setDateErr('');
    setFromSnap(false);
    setParsed(null);
    setExact(false);
    setScanned(false);
    setChoices({ addDoctor: true });
    setMore([]);
    stopCheck();
    setAiCheck(null);
  };

  // The next report in the same file: the same reading, so the same notes (exact, scanned) apply.
  const nextReport = () => {
    const [n, ...rest] = more;
    if (!n) return;
    press();
    setMore(rest);
    setResult(null);
    setDateErr('');
    setChoices({ addDoctor: true });
    setParsed(n.report);
    toReview(n.report.meta, n.report.rows, possiblyMissed(n.text, n.report.rows));
    startCheck(n.text, n.report.rows);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };

  const toReview = (m: ReviewMeta, rs: ReviewRow[], missedLines: string[]) => {
    setMeta(m);
    setRows(rs);
    setMissed(missedLines);
    setStage('review');
    success();
    announce(t('labres.revIntro', { count: rs.length }));
  };

  /* ------------------------------ picking ------------------------------ */

  const takePhoto = async () => {
    press();
    const p = await pickPhoto('camera');
    if (!p) return;
    setFile(null);
    setErr('');
    setPages((ps) => [...ps, p]);
  };

  const chooseImages = async () => {
    press();
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: 12,
      orderedSelection: true,
      quality: 0.8,
      base64: false,
      exif: false,
    });
    if (r.canceled || !r.assets?.length) return;
    setFile(null);
    setErr('');
    setPages((ps) => [...ps, ...r.assets.map((a) => ({ uri: a.uri }))]);
  };

  const chooseFile = async () => {
    press();
    // Loaded lazily: an app binary built before this module was added still opens this screen.
    let DocumentPicker: typeof import('expo-document-picker');
    try {
      DocumentPicker = require('expo-document-picker') as typeof import('expo-document-picker');
    } catch {
      return setErr(t('labres.impUnreadable'));
    }
    const r = await DocumentPicker.getDocumentAsync({
      type: ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (r.canceled || !r.assets?.[0]) return;
    await openDoc(r.assets[0]);
  };

  /** Read a picked or shared PDF or Word file on the phone (a report in a known layout needs no AI). */
  const openDoc = async (a: { uri: string; name: string; mimeType?: string | null }) => {
    let kind = docKind(a.name, a.mimeType);
    setPages([]);
    setFile(null);
    setErr('');
    if (kind === 'doc') return setErr(t('labres.impOldDoc'));
    setProgress(null);
    setStage('reading');
    try {
      const { File } = require('expo-file-system') as typeof import('expo-file-system');
      const bytes = await new File(a.uri).bytes();
      // A shared file may come without a name (Android): tell PDF and Word apart by their first bytes.
      if (kind === 'other' && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) kind = 'pdf';
      else if (kind === 'other' && bytes[0] === 0x50 && bytes[1] === 0x4b) kind = 'docx';
      if (kind !== 'pdf' && kind !== 'docx') throw new DocTextError('unsupported');
      let text = '';
      try {
        text = kind === 'pdf' ? pdfText(bytes) : docxText(bytes);
      } catch (e) {
        // A scanned PDF has no text: read the pictures of its pages on the phone (OCR), if this build can.
        const ocr = kind === 'pdf' && e instanceof DocTextError && e.code === 'no-text' ? await ocrPdf(a.uri) : null;
        if (!ocr?.trim()) throw e;
        text = ocr;
        setScanned(true);
      }
      setFile({ uri: a.uri, name: a.name, mime: a.mimeType ?? null, kind, text });
      // Known layouts (Labcorp, Quest, Sonora Quest, Mayo, MyChart) are read line by line on the phone: exact, no AI.
      const [first, ...rest] = parseLabReports(text);
      const p = first?.report ?? null;
      setParsed(p);
      if (p && p.confidence >= 1) {
        setExact(true);
        setMore(rest.filter((x) => x.report.confidence >= 1));
        toReview(p.meta, p.rows, possiblyMissed(first.text, p.rows));
        startCheck(first.text, p.rows);
        return;
      }
      announce(t('labres.impFileReady', { name: a.name }));
    } catch (e) {
      const code = e instanceof DocTextError ? e.code : 'unreadable';
      setErr(
        t(code === 'no-text' ? 'labres.impNoText' : code === 'encrypted' ? 'labres.impEncrypted' : code === 'unsupported' ? 'labres.impUnsupported' : 'labres.impUnreadable'),
      );
    } finally {
      setStage((st) => (st === 'reading' ? 'pick' : st));
    }
  };

  useEffect(() => {
    if (!opened) return;
    const uri = opened;
    let name = uri.split('/').pop()?.split('?')[0] ?? '';
    try {
      name = decodeURIComponent(name);
    } catch {}
    openDoc({ uri, name, mimeType: null }).catch(() => setErr(t('labres.impUnreadable')));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  /* ------------------------------ reading ------------------------------ */

  const readAll = async () => {
    press();
    setErr('');
    setStage('reading');
    const answers: (RawReport | null)[] = [];
    // The text the phone read off the photos, kept to check the AI's rows against.
    let ocrText = '';
    // null: the phone couldn't read the photos (no OCR in this build, or it failed).
    let ocrRead: string | null = null;
    // Photos and screenshots: read them on the phone first (OCR). A report in a known layout needs no AI after that.
    if (!file && pages.length && ocrOk) {
      try {
        const text = await ocrImages(pages.map((p) => p.uri));
        const [first, ...rest] = text ? parseLabReports(text) : [];
        const p = first?.report;
        if (p && p.confidence >= 1 && p.rows.length) {
          setParsed(p);
          setExact(true);
          setScanned(true);
          setMore(rest.filter((x) => x.report.confidence >= 1));
          toReview(p.meta, p.rows, possiblyMissed(first.text, p.rows));
          startCheck(first.text, p.rows);
          return;
        }
        ocrText = text ?? '';
        ocrRead = text ?? null;
      } catch (e) {
        console.warn('lab import OCR failed', e);
      }
      if (!aiReady(aiState())) {
        setErr(t('labres.impNeedsAI'));
        setStage('pick');
        return;
      }
    }
    try {
      const cloud = usingCloud(aiState());
      // Photos to a cloud AI (own key) while sensitive results are kept from it (sensitive-cloud.ts): a picture
      // can't have lines cut out, so a photo showing a private test goes as the phone's reading of it,
      // without those lines; a photo the phone couldn't read waits for the person's choice (photo-privacy.ts).
      const plan = !file && pages.length && cloud ? photoPlanForCloud(hideSensitiveFor(cloud), ocrRead) : ({ kind: 'image' } as const);
      let onPhone = false;
      if (plan.kind === 'ask') {
        const choice = await askPhotoChoice(t, aiState().status === 'ready');
        if (choice === 'cancel') {
          setStage('pick');
          return;
        }
        onPhone = choice === 'phone';
      }
      const photoText = plan.kind === 'text' ? plan.text : null;
      const jobs: Part[][] = photoText
        ? chunkText(photoText, 4000).map((chunk, i, all) => [
            { type: 'text', text: `${extractPrompt(i + 1, all.length)}\n\nThe report's text, read on the phone from a photo (columns may be run together):\n"""\n${chunk}\n"""` },
          ])
        : file
        ? // A cloud AI (their own key) never sees a private test's line (HIV, STD, pregnancy, drug screens),
          // unless the person turned on "Let my own cloud AI see sensitive results" (sensitive-cloud.ts).
          chunkText(hideSensitiveFor(cloud) ? withoutSensitive(file.text) : file.text, 4000).map((chunk, i, all) => [
            { type: 'text', text: `${extractPrompt(i + 1, all.length)}\n\nThe report's text (columns may be run together):\n"""\n${chunk}\n"""` },
          ])
        : pages.map((p, i) => [{ type: 'image', path: p.uri, base64: p.base64 }, { type: 'text', text: extractPrompt(i + 1, pages.length) }]);
      for (let i = 0; i < jobs.length; i++) {
        setProgress({ n: i + 1, total: jobs.length });
        const parts = jobs[i];
        // Only a cloud model (the person's own key) needs the picture's bytes; Gemma reads the file.
        if (cloud && !onPhone)
          for (const part of parts)
            if (part.type === 'image' && !part.base64) {
              const { File } = require('expo-file-system') as typeof import('expo-file-system');
              part.base64 = await new File(part.path).base64();
            }
        // "Read on my phone only": Gemma on this phone, whatever engine is chosen; nothing is sent.
        const out = await runAI(parts, undefined, undefined, SYSTEM, onPhone ? { tools: false, device: true } : { tools: false, photos: 'checked' });
        answers.push(parseJSON<RawReport>(out));
      }
      const fromAI = mergeReports(answers);
      // A partial read keeps its exact rows; the AI adds only what it missed.
      const merged = parsed && file ? mergeParsed(parsed, fromAI) : fromAI;
      // Check the AI's rows against the words on the report (reader/labs.ts): from a file's own text, a row
      // that isn't there is left out (and counted); from a photo, it is kept and marked to check against the photo.
      const source = file?.text ?? ocrText;
      let review: Record<string, string> = {};
      let dropped = 0;
      if (source.trim()) {
        const exactRows = parsed && file ? parsed.rows : null;
        const rules = exactRows ?? genericLabRows(source);
        const c = crossCheckLabs(source, rules, fromAI.rows);
        const off = new Set(c.result.dropped.map((d) => d.item.ref).filter((id): id is string => !!id));
        const paired = new Map(Object.entries(c.pairs).map(([ruleId, aiId]) => [aiId, ruleId]));
        const ruleById = new Map(rules.map((r) => [r.id, r]));
        // A row both read: the exact reader's row as is; a row-by-row read keeps the AI's panel and notes with the rules' value.
        const out: ReviewRow[] = exactRows ? [...exactRows] : [];
        for (const r of merged.rows) {
          if (exactRows && exactRows.some((x) => x.id === r.id)) continue;
          const ruleId = paired.get(r.id);
          if (ruleId) {
            if (exactRows) continue;
            out.push({ ...r, value: ruleById.get(ruleId)?.value ?? r.value });
            if (c.review[ruleId]) review[r.id] = c.review[ruleId].value;
          } else if (!off.has(r.id)) out.push(r);
          else if (file) dropped++;
          else {
            // From a photo: the phone's reading of it may have missed the words, so keep it, marked to check.
            out.push(r);
            review[r.id] = '';
          }
        }
        // Rows only the rules read (the AI skipped them).
        if (!exactRows) for (const r of rules) if (!Object.prototype.hasOwnProperty.call(c.pairs, r.id)) out.push(r);
        if (exactRows) for (const [id, v] of Object.entries(c.review)) review[id] = v.value;
        merged.rows = out;
      }
      if (!merged.rows.length) {
        setErr(t('labres.impNoneFound'));
        setStage('pick');
        return;
      }
      toReview(merged.meta, merged.rows, file ? possiblyMissed(file.text, merged.rows) : []);
      setAiCheck(source.trim() ? { state: 'done', found: [], review, dropped } : null);
    } catch (e) {
      console.warn('lab import read failed', e);
      setErr(t('labres.impFailed'));
      setStage('pick');
    } finally {
      setProgress(null);
    }
  };

  /* ------------------------------ reviewing ------------------------------ */

  const edit = (id: string, patch: Partial<ReviewRow>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const remove = (id: string) => setRows((rs) => rs.filter((r) => r.id !== id));
  const addRow = (name = '') => setRows((rs) => [...rs, { id: rowId(), panel: rs[rs.length - 1]?.panel ?? '', name, value: '', unit: '', range: '', flag: '' }]);
  const ready = rows.filter((r) => r.name.trim() && r.value.trim());

  const groups = useMemo(() => {
    const g: { panel: string; rows: ReviewRow[] }[] = [];
    for (const r of rows) {
      const last = g[g.length - 1];
      if (last && last.panel === r.panel) last.rows.push(r);
      else g.push({ panel: r.panel, rows: [r] });
    }
    return g;
  }, [rows]);

  const save = async () => {
    const iso = toISODate(meta.collected);
    if (!meta.collected.trim()) return setDateErr(t('labres.revDateNeeded'));
    if (!iso) return setDateErr(t('labres.revDateBad'));
    setDateErr('');
    if (!ready.length) return;
    stopCheck();
    setSaving(true);
    try {
      const sources: Source[] = file ? [{ uri: file.uri, name: file.name, mime: file.mime, kind: file.kind, text: file.text }] : pages.map((p) => ({ uri: p.uri, kind: 'photo' as const }));
      const r = await saveLabReport(activeId(), { ...meta, collected: iso }, ready, sources, choices);
      // Safety: values that need care now or today (ranges.ts, NEEDS CLINICIAN SIGN-OFF).
      const urgent = ready
        .map(cleanRow)
        .filter((x) => x.test_key in RANGES && x.value != null)
        .map((x) => ({ key: x.test_key as RangeKey, rule: urgentFor(x.test_key as RangeKey, x.value!) }))
        .filter((x) => !!x.rule)
        .map((x) => ({ key: x.key, level: x.rule!.level, msg: x.rule!.msg }));
      setResult({ ...r, date: iso, urgent });
      setStage('saved');
      success();
      announce(t('labres.revSaved', { count: r.added + r.updated, date: iso }));
    } catch (e) {
      console.warn('lab import save failed', e);
      setErr(t('labres.impFailed'));
    } finally {
      setSaving(false);
    }
  };

  /* -------------------------------- views -------------------------------- */

  const urgent = result?.urgent.find((u) => u.level === 'now') ?? result?.urgent[0];

  // Patient details printed on the report: offered, never saved unless switched on.
  const pt = meta.patient ?? {};
  const zip = pt.address ? zipState(pt.address) : null;
  const profileOffers: { k: 'dob' | 'zip' | 'phone'; label: string }[] = [
    ...(pt.dob ? [{ k: 'dob' as const, label: t('labres.revPDob', { year: pt.dob.slice(0, 4) }) }] : []),
    ...(zip?.zip ? [{ k: 'zip' as const, label: t('labres.revPZip', { zip: [zip.zip, zip.state].filter(Boolean).join(', ') }) }] : []),
    ...(pt.phone ? [{ k: 'phone' as const, label: t('labres.revPPhone', { phone: pt.phone }) }] : []),
  ];

  return (
    <Screen noTopInset scrollRef={scroll}>
      <>
        {stage === 'pick' || stage === 'reading' ? (
          <View style={{ gap: 12 }}>
            {fromSnap ? <Text style={[Type.headline, { color: c.text }]}>{t('labres.snapLab')}</Text> : null}
            <Muted>{t('labres.impIntro')}</Muted>
            <View style={{ gap: 8 }}>
              <Button testID="lab-import-camera" title={pages.length ? t('labres.impAddPage') : t('labres.impCamera')} onPress={takePhoto} />
              <Button testID="lab-import-library" title={t('labres.impLibrary')} variant="ghost" onPress={chooseImages} />
              <Button testID="lab-import-file" title={t('labres.impFile')} variant="ghost" onPress={chooseFile} />
            </View>

            {pages.length ? (
              <Card testID="lab-import-pages">
                <Text style={[Type.headline, { color: c.text }]}>{t('labres.impPages', { count: pages.length })}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                  {pages.map((p, i) => (
                    <View key={`${p.uri}${i}`} style={{ alignItems: 'center', gap: 4 }}>
                      <Image
                        source={{ uri: p.uri }}
                        style={{ width: 84, height: 112, borderRadius: Radius.md }}
                        resizeMode="cover"
                        accessible
                        accessibilityLabel={t('labres.impPage', { n: i + 1 })}
                        accessibilityIgnoresInvertColors
                      />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('labres.impRemovePage', { n: i + 1 })}
                        hitSlop={8}
                        onPress={() => setPages((ps) => ps.filter((_, k) => k !== i))}
                        style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
                        <Text style={{ color: c.danger, fontSize: 14, fontWeight: '700' }}>✕ {t('labres.impPage', { n: i + 1 })}</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              </Card>
            ) : null}

            {file ? (
              <Card testID="lab-import-file-ready">
                <Text style={[Type.headline, { color: c.text }]}>{file.name}</Text>
                <Muted>{t('labres.impFileReady', { name: file.kind === 'pdf' ? 'PDF' : 'Word' })}</Muted>
              </Card>
            ) : null}

            {err ? (
              <Text accessibilityLiveRegion="polite" style={{ color: c.danger, fontSize: 15.5, lineHeight: 22 }}>
                {err}
              </Text>
            ) : null}

            {stage === 'reading' ? (
              <Card testID="lab-import-reading">
                <Text accessibilityLiveRegion="polite" style={[Type.headline, { color: c.text }]}>
                  {progress ? t('labres.impReading', { n: progress.n, total: progress.total }) : t('labres.impReadingFile')}
                </Text>
                {progress ? (
                  <View
                    accessible
                    accessibilityRole="progressbar"
                    accessibilityValue={{ min: 0, max: progress.total, now: progress.n - 1 }}
                    style={{ height: 10, borderRadius: Radius.pill, backgroundColor: c.glassFill, overflow: 'hidden' }}>
                    <View style={{ width: `${((progress.n - 1) / progress.total) * 100}%`, height: '100%', backgroundColor: c.primary }} />
                  </View>
                ) : null}
              </Card>
            ) : pages.length && !file && ocrOk ? (
              // The phone reads the photos first (OCR); the AI is asked only if that isn't enough.
              <Button testID="lab-import-read" title={t('labres.impRead')} onPress={readAll} />
            ) : pages.length || file ? (
              // Photos and files in other layouts need the AI; a known layout was already read above.
              <AIGate>
                <Button testID="lab-import-read" title={t('labres.impRead')} onPress={readAll} />
              </AIGate>
            ) : null}
            <Muted style={{ fontSize: 13 }}>{t('labres.impPrivacy')}</Muted>
          </View>
        ) : null}

        {stage === 'review' ? (
          <View style={{ gap: 12 }} testID="lab-import-review">
            <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
              {t('labres.revTitle')}
            </Text>
            <Muted>{t('labres.revIntro', { count: rows.length })}</Muted>
            {exact ? <Text style={{ color: c.text, fontSize: 15.5, fontWeight: '700' }}>✓ {t(scanned ? 'labres.revReadScan' : 'labres.revReadExact', { lab: parsed?.meta.lab || (parsed?.meta.details?.format === 'mychart' ? 'MyChart' : 'lab') })}</Text> : null}
            {more.length ? <Muted>{t('labres.revMoreNote', { count: more.length })}</Muted> : null}
            {scanned ? <Text style={{ color: c.modest, fontSize: 15, fontWeight: '600' }}>{t('labres.revScanCheck')}</Text> : null}
            {aiCheck ? (
              <Text accessibilityLiveRegion="polite" testID="lab-import-ai-check" style={{ color: aiCheck.state === 'failed' ? c.modest : c.textSecondary, fontSize: 14.5, lineHeight: 20 }}>
                {aiCheck.state === 'running'
                  ? t('labres.aiChecking')
                  : aiCheck.state === 'failed'
                    ? t('labres.aiCheckFailed')
                    : aiCheck.found.length + Object.keys(aiCheck.review).length
                      ? t('labres.aiCheckDone', { count: aiCheck.found.length + Object.keys(aiCheck.review).length })
                      : t('labres.aiCheckClean')}
                {aiCheck.dropped ? ` ${t('labres.aiDropped', { count: aiCheck.dropped })}` : ''}
              </Text>
            ) : null}
            <Card>
              <Label>{t('labres.revDate')}</Label>
              <Field
                testID="lab-import-date"
                value={meta.collected}
                onChangeText={(v) => setMeta((m) => ({ ...m, collected: v }))}
                placeholder={t('labres.revDatePh')}
                accessibilityLabel={t('labres.revDate')}
                keyboardType="numbers-and-punctuation"
              />
              {dateErr ? (
                <Text accessibilityLiveRegion="polite" style={{ color: c.danger, fontSize: 14.5 }}>
                  {dateErr}
                </Text>
              ) : null}
              <Label>{t('labres.revLab')}</Label>
              <Field value={meta.lab} onChangeText={(v) => setMeta((m) => ({ ...m, lab: v }))} accessibilityLabel={t('labres.revLab')} />
              <Label>{t('labres.revDoctor')}</Label>
              <Field value={meta.doctor} onChangeText={(v) => setMeta((m) => ({ ...m, doctor: v }))} accessibilityLabel={t('labres.revDoctor')} />
            </Card>
            {meta.details ? <ReportDetailsCard d={meta.details} testID="lab-import-details" /> : null}
            {meta.details?.provider?.name || meta.doctor.trim() ? (
              <Toggle
                testID="lab-import-add-doctor"
                title={t('labres.revDoctorAdd', { name: meta.details?.provider?.name || meta.doctor.trim() })}
                sub={t('labres.revDoctorAddSub')}
                value={!!choices.addDoctor}
                onChange={(v) => setChoices((ch) => ({ ...ch, addDoctor: v }))}
              />
            ) : null}
            {profileOffers.length ? (
              <Card testID="lab-import-profile">
                <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                  {t('labres.revProfileTitle')}
                </Text>
                <Muted>{t('labres.revProfileSub')}</Muted>
                {profileOffers.map((o) => (
                  <Toggle key={o.k} testID={`lab-import-profile-${o.k}`} title={o.label} value={!!choices[o.k]} onChange={(v) => setChoices((ch) => ({ ...ch, [o.k]: v }))} />
                ))}
              </Card>
            ) : null}
            <Muted>{t('labres.revMisread')}</Muted>

            {groups.map((g, gi) => (
              <View key={`${g.panel}${gi}`} style={{ gap: 8 }}>
                <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
                  {g.panel || t('labres.revOther')}
                </Text>
                {g.rows.map((r) => (
                  <ReviewRowCard key={r.id} r={r} aiSaw={aiCheck?.review[r.id]} onEdit={(p) => edit(r.id, p)} onDelete={() => remove(r.id)} />
                ))}
              </View>
            ))}

            <Button testID="lab-import-add-row" title={t('labres.revAdd')} variant="ghost" onPress={() => addRow()} />

            {missed.length || aiCheck?.found.length ? (
              <Disclosure title={t('labres.revMissed')} sub={<Muted style={{ fontSize: 13 }}>{t(aiCheck?.found.length ? 'labres.aiFoundSub' : 'labres.revMissedSub')}</Muted>} count={missed.length + (aiCheck?.found.length ?? 0)}>
                {(aiCheck?.found ?? []).map((r) => {
                  const line = `${r.name}: ${[r.value, r.unit, r.flag].filter(Boolean).join(' ')}`;
                  return (
                    <Pressable
                      key={r.id}
                      testID={`lab-import-ai-found-${r.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={`${t('labres.revAdd')}: ${line}`}
                      onPress={() => {
                        setRows((rs) => [...rs, { ...r, panel: r.panel || (rs[rs.length - 1]?.panel ?? '') }]);
                        setAiCheck((a) => (a ? { ...a, found: a.found.filter((x) => x.id !== r.id) } : a));
                      }}
                      style={{ paddingVertical: 10, minHeight: 44 }}>
                      <Text style={{ color: c.link, fontSize: 15, fontWeight: '600' }}>＋ {line}</Text>
                    </Pressable>
                  );
                })}
                {missed.map((l) => (
                  <Pressable
                    key={l}
                    accessibilityRole="button"
                    accessibilityLabel={`${t('labres.revAdd')}: ${l}`}
                    onPress={() => {
                      addRow(l);
                      setMissed((m) => m.filter((x) => x !== l));
                    }}
                    style={{ paddingVertical: 10, minHeight: 44 }}>
                    <Text style={{ color: c.link, fontSize: 15 }}>＋ {l}</Text>
                  </Pressable>
                ))}
              </Disclosure>
            ) : null}

            {err ? <Text style={{ color: c.danger, fontSize: 15 }}>{err}</Text> : null}
            {ready.length ? (
              <Button testID="lab-import-save" title={saving ? t('labres.revSaving') : t('labres.revSave', { count: ready.length })} onPress={saving ? () => {} : save} />
            ) : (
              <Muted>{t('labres.revNone')}</Muted>
            )}
            <Button title={t('labres.impStartOver')} variant="ghost" onPress={reset} />
          </View>
        ) : null}

        {stage === 'saved' && result ? (
          <View style={{ gap: 12 }} testID="lab-import-saved">
            <Card>
              <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
                ✓ {t('labres.revSaved', { count: result.added + result.updated, date: result.date })}
              </Text>
              {result.updated ? <Muted>{t('labres.revUpdated', { count: result.updated })}</Muted> : null}
              {result.previous ? <Muted>{t('labres.revPrevSaved', { count: result.previous })}</Muted> : null}
              {result.doctor === 'added' || result.doctor === 'updated' ? (
                <Muted>{t(result.doctor === 'added' ? 'labres.revDoctorAdded' : 'labres.revDoctorUpdated', { name: meta.details?.provider?.name || meta.doctor })}</Muted>
              ) : null}
              {result.bloodType ? <Muted>{t('labres.revBlood', { type: result.bloodType })}</Muted> : null}
              <Muted>{t('labres.revKept')}</Muted>
              {more.length ? <Button testID="lab-import-next" title={t('labres.revNextReport')} onPress={nextReport} /> : null}
              <Button testID="lab-import-see" variant={more.length ? 'ghost' : undefined} title={t('labres.revSee')} onPress={() => router.push('/tools/lab-results' as never)} />
              <Button title={t('labres.revAnother')} variant="ghost" onPress={reset} />
            </Card>
            {urgent ? (
              <Card testID="lab-urgent">
                <Text accessibilityRole="header" style={{ color: c.danger, fontWeight: '800', fontSize: 18 }}>
                  {t(urgent.level === 'now' ? 'labs.urgentNow' : 'labs.urgentToday')}
                </Text>
                <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>{t(`labs.u_${urgent.msg}` as MessageKey)}</Text>
                {urgent.level === 'now' ? <Button title={t('safety.call911')} variant="danger" onPress={() => openLink('tel:911')} /> : null}
              </Card>
            ) : null}
            <ReportAnalysisCard personId={activeId()} reportId={result.reportId} auto testID="lab-import-analysis" />
            <Button title={t('labres.histDetails')} variant="ghost" onPress={() => router.push({ pathname: '/tools/lab-report', params: { id: result.reportId } } as never)} />
            <Muted>{t('labs.labCalled')}</Muted>
            <Muted>{t('labs.oneResult')}</Muted>
          </View>
        ) : null}
      </>
      <NextSteps id="labphoto" />
    </Screen>
  );
}

function ReviewRowCard({ r, aiSaw, onEdit, onDelete }: { r: ReviewRow; aiSaw?: string; onEdit: (p: Partial<ReviewRow>) => void; onDelete: () => void }) {
  const c = useTheme();
  const t = useT();
  const name = r.name || t('labres.revNewTest');
  return (
    <View style={{ gap: 6, padding: 12, borderRadius: Radius.control, backgroundColor: c.glassFill, borderWidth: 0.5, borderColor: c.glassStroke }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Field
          value={r.name}
          onChangeText={(v) => onEdit({ name: v })}
          placeholder={t('labres.revTest')}
          accessibilityLabel={t('labres.revTest')}
          style={{ flex: 1, paddingVertical: 8, fontWeight: '700' }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('labres.revDelete', { name })}
          hitSlop={6}
          onPress={onDelete}
          style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: c.danger, fontSize: 20, fontWeight: '700' }} importantForAccessibility="no">
            ✕
          </Text>
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Field
          value={r.value}
          onChangeText={(v) => onEdit({ value: v })}
          placeholder={t('labres.revValue')}
          accessibilityLabel={`${name}, ${t('labres.revValue')}`}
          style={{ flexGrow: 1, flexBasis: 90, paddingVertical: 8 }}
        />
        <Field
          value={r.unit}
          onChangeText={(v) => onEdit({ unit: v })}
          placeholder={t('labres.revUnit')}
          accessibilityLabel={`${name}, ${t('labres.revUnit')}`}
          style={{ flexGrow: 1, flexBasis: 90, paddingVertical: 8 }}
        />
      </View>
      <Field
        value={r.range}
        onChangeText={(v) => onEdit({ range: v })}
        placeholder={t('labres.revRange')}
        accessibilityLabel={`${name}, ${t('labres.revRange')}`}
        style={{ paddingVertical: 8 }}
      />
      {r.flag ? <Text style={{ color: c.modest, fontSize: 14, fontWeight: '700' }}>{t('labres.revFlag', { flag: r.flagText || r.flag })}</Text> : null}
      {aiSaw != null ? (
        <Text style={{ color: c.modest, fontSize: 14, fontWeight: '700' }}>{aiSaw && aiSaw !== r.value ? t('labres.aiSaw', { value: aiSaw }) : t('labres.aiNotFound')}</Text>
      ) : null}
      <RowExtras prev={r.prev} prevDate={r.prevDate} prevRange={r.prevStar ? r.prevRange : undefined} calculated={r.calculated} note={r.note} />
    </View>
  );
}

/** A labeled switch row (44pt+ tall, read as one control). */
function Toggle({ title, sub, value, onChange, testID }: { title: string; sub?: string; value: boolean; onChange: (v: boolean) => void; testID?: string }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{title}</Text>
        {sub ? <Muted style={{ fontSize: 13.5 }}>{sub}</Muted> : null}
      </View>
      <Switch testID={testID} accessibilityLabel={sub ? `${title}. ${sub}` : title} value={value} onValueChange={onChange} />
    </View>
  );
}
