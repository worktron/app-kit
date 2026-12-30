/*
 * bun.lock says what package.json says. An install with --frozen-lockfile passes when they differ only in a peer, so no
 * gate noticed one missing, and the next plain `bun install` changed bun.lock in a checkout nobody had edited, which a
 * landing stops on.
 */
import { expect, test } from 'bun:test';
import { join } from 'node:path';

type Ranges = Record<string, string>;
type PackageList = {
  dependencies?: Ranges;
  devDependencies?: Ranges;
  optionalDependencies?: Ranges;
  peerDependencies?: Ranges;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
};
type LockedList = Omit<PackageList, 'peerDependenciesMeta'> & { optionalPeers?: string[] };

const GROUPS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;

/** Each package the two name differently, in words, none when a plain `bun install` has nothing to add. */
function differences(list: PackageList, locked: LockedList): string[] {
  const found: string[] = [];
  const compare = (group: string, named: Ranges, held: Ranges) => {
    for (const name of new Set([...Object.keys(named), ...Object.keys(held)])) {
      if (named[name] !== held[name]) {
        found.push(`bun.lock is out of step with package.json: ${name} in ${group} is ${held[name] ?? 'missing'} in bun.lock and ${named[name] ?? 'missing'} in package.json. Run \`bun install\` and commit bun.lock.`);
      }
    }
  };
  for (const group of GROUPS) compare(group, list[group] ?? {}, locked[group] ?? {});
  const optional = Object.entries(list.peerDependenciesMeta ?? {}).filter(([, meta]) => meta.optional).map(([name]) => name);
  const marked = (names: string[]) => Object.fromEntries(names.map((name) => [name, 'optional']));
  compare('optional peers', marked(optional), marked(locked.optionalPeers ?? []));
  return found;
}

test('bun.lock names every package package.json does, at the same versions', async () => {
  const root = join(import.meta.dir, '..');
  const list = (await Bun.file(join(root, 'package.json')).json()) as PackageList;
  const lock = Bun.JSONC.parse(await Bun.file(join(root, 'bun.lock')).text()) as { workspaces: Record<string, LockedList> };
  expect(differences(list, lock.workspaces['']!)).toEqual([]);
});

test('a package missing from bun.lock, one left in it, one at another version and an optional peer not marked are each named', () => {
  const said = differences(
    { dependencies: { added: '^1.0.0', moved: '^2.0.0', same: '^1.0.0' }, peerDependencies: { peer: '>=1.0.0' }, peerDependenciesMeta: { peer: { optional: true } } },
    { dependencies: { moved: '^1.0.0', same: '^1.0.0' }, devDependencies: { removed: '^3.0.0' }, peerDependencies: { peer: '>=1.0.0' } },
  );
  expect(said.map((line) => line.slice('bun.lock is out of step with package.json: '.length).split('. Run')[0])).toEqual([
    'added in dependencies is missing in bun.lock and ^1.0.0 in package.json',
    'moved in dependencies is ^1.0.0 in bun.lock and ^2.0.0 in package.json',
    'removed in devDependencies is ^3.0.0 in bun.lock and missing in package.json',
    'peer in optional peers is missing in bun.lock and optional in package.json',
  ]);
});
