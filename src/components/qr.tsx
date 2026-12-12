// eslint-disable-next-line import/no-named-as-default
import qrcode from 'qrcode-generator';
import { memo, useMemo } from 'react';
import { View } from 'react-native';

// eslint-disable-next-line import/no-named-as-default-member
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

export function makeQr(text: string) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q;
}

/** A QR code drawn with plain views: each row's dark runs become one view, so it stays light. */
export const QrCode = memo(function QrCode({ text, size = 240, color = '#000', background = '#fff' }: { text: string; size?: number; color?: string; background?: string }) {
  const rows = useMemo(() => {
    const q = makeQr(text);
    const n = q.getModuleCount();
    const out: { y: number; runs: [number, number][] }[] = [];
    for (let r = 0; r < n; r++) {
      const runs: [number, number][] = [];
      let start = -1;
      for (let c = 0; c <= n; c++) {
        const dark = c < n && q.isDark(r, c);
        if (dark && start < 0) start = c;
        if (!dark && start >= 0) {
          runs.push([start, c - start]);
          start = -1;
        }
      }
      out.push({ y: r, runs });
    }
    return { n, out };
  }, [text]);
  const quiet = 4;
  const cell = size / (rows.n + quiet * 2);
  return (
    <View accessibilityRole="image" accessibilityLabel="QR code with emergency medical information" style={{ width: size, height: size, backgroundColor: background }}>
      {rows.out.map(({ y, runs }) =>
        runs.map(([x, w]) => (
          <View key={`${y}-${x}`} style={{ position: 'absolute', left: (x + quiet) * cell, top: (y + quiet) * cell, width: w * cell + 0.5, height: cell + 0.5, backgroundColor: color }} />
        )),
      )}
    </View>
  );
});
