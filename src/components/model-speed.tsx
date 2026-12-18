import { useState } from 'react';
import { Text } from 'react-native';

import { useGtWords } from '@/components/graph-tools/words';
import { GlassButton, GlassCard } from '@/components/glass';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { runModelBench, type ModelBench } from '@/lib/health-graph/learn-bench';

/** The model speed check on the hidden graph test screen (health-graph/learn-bench.ts): times, plus an iPhone 11 estimate. */
export function ModelSpeedCard() {
  const c = useTheme();
  const { gt } = useGtWords();
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<ModelBench | null | undefined>(undefined);
  const [err, setErr] = useState('');
  const run = async () => {
    if (busy) return;
    setBusy(true);
    setErr('');
    // Let the "Timing" text draw before the work starts.
    await new Promise((res) => setTimeout(res, 50));
    try {
      setR(await runModelBench());
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <GlassCard gap={8} testID="model-speed">
      <GlassButton testID="model-speed-run" title={busy ? gt('speedRunning') : gt('speedRun')} variant="glass" disabled={busy} onPress={() => void run()} />
      {r === null ? <Text style={[Type.body, { color: c.text }]}>{gt('speedNoModel')}</Text> : null}
      {r ? (
        <>
          <Text testID="model-speed-result" accessibilityLiveRegion="polite" style={[Type.body, { color: c.text }]}>
            {gt('speedResult', { model: r.model, load: r.ms.load, full: r.ms.full, inc: r.ms.incremental, suggest: r.ms.suggest, rerank: r.ms.rerank, heads: r.ms.heads, explain: r.ms.explain, nodes: r.nodes })}
          </Text>
          <Text style={[Type.footnote, { color: c.textSecondary }]}>{gt('speedEstimate', { lo: r.oldPhone.full[0], hi: r.oldPhone.full[1], slo: r.oldPhone.suggest[0], shi: r.oldPhone.suggest[1] })}</Text>
        </>
      ) : null}
      {err ? <Text style={{ color: c.danger, fontSize: 15.5 }}>{err}</Text> : null}
    </GlassCard>
  );
}
