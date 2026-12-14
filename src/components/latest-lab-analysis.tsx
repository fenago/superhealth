import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { ReportAnalysisCard } from '@/components/lab-report-ui';
import { usePeople } from '@/lib/people';
import { labReports } from '@/lib/repo';

/**
 * When the person has lab results, the reading of their newest report comes first (Labs hub and
 * "Your lab results"). Nothing shows when there are no saved reports.
 */
export function LatestLabAnalysis({ testID }: { testID?: string }) {
  const { active } = usePeople();
  const [id, setId] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      labReports
        .list(active)
        .then((r) => live && setId(r[0]?.id ?? null))
        .catch(() => {});
      return () => {
        live = false;
      };
    }, [active]),
  );
  return id ? <ReportAnalysisCard key={id} personId={active} reportId={id} testID={testID ?? 'latest-lab-analysis'} /> : null;
}
