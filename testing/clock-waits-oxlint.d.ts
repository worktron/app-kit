// The types of clock-waits-oxlint.js, which is plain JavaScript because oxlint loads its plugins with Node, which refuses
// TypeScript inside node_modules, where an app has the kit. Only what the rule uses of oxlint's own types is written here,
// so the kit needs no package of oxlint's plugins.

interface RuleContext {
  cwd: string;
  filename: string;
  sourceCode: { text: string };
  report: (problem: { loc: { line: number; column: number }; message: string }) => void;
}

declare const plugin: {
  meta: { name: string };
  rules: Record<'clock-waits', { meta: { type: 'problem'; docs: { description: string } }; create: (context: RuleContext) => { Program: () => void } }>;
};
export default plugin;
