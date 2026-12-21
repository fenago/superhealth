// @ts-nocheck -- a bun script: checked by running it, not by the app's tsc.
/**
 * The AI tools' names, descriptions and arguments, read from src/lib/sensor-tools.ts without running the app
 * (the file needs a phone's modules). For self-tests and for trying tools on the real model.
 */
import { readFileSync } from 'fs';
import ts from 'typescript';

export type ToolDef = { name: string; description: string; parameters: { type: 'object'; properties: Record<string, { type: string; description?: string; enum?: string[] }>; required?: string[] } };

export function readTools(): ToolDef[] {
  const src = readFileSync(new URL('../src/lib/sensor-tools.ts', import.meta.url), 'utf8');
  const sf = ts.createSourceFile('a.ts', src, ts.ScriptTarget.Latest, true);
  let list: ts.ObjectLiteralExpression[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && n.name.getText() === 'SENSOR_TOOLS' && n.initializer && ts.isArrayLiteralExpression(n.initializer))
      list = n.initializer.elements.filter(ts.isObjectLiteralExpression);
    else ts.forEachChild(n, visit);
  };
  visit(sf);
  const run = (code: string) =>
    new Function('noArgs', 'healthName', 'isAndroidOS', `return (${code})`)({ type: 'object', properties: {} }, () => 'Apple Health', false);
  return list.map((o) => {
    const get = (k: string) => {
      const p = o.properties.find((x) => x.name?.getText() === k);
      if (!p || !ts.isPropertyAssignment(p)) throw new Error(`${k} missing on a tool`);
      return run(p.initializer.getText());
    };
    return { name: get('name'), description: get('description'), parameters: get('parameters') };
  });
}
