/*
 * The feed a Swift app's Sparkle reads (`SUFeedURL`), as the release writes it: one item, the release just made, since
 * Sparkle offers only the newest newer one. `sparkle:version` is what Sparkle compares with the installed copy's
 * CFBundleVersion, which the release sets to the same three numbers as the version people see.
 */
import { parseVersion } from '../../tauri/mac-release/app.ts';

export type AppcastRelease = {
  /** The app's name, as Finder shows it. */
  name: string;
  version: string;
  /** The oldest macOS the app runs on, its LSMinimumSystemVersion. */
  minimumSystemVersion: string;
  /** The archive's address: absolute for a GitHub release, its file name for a folder, which Sparkle reads beside the feed. */
  url: string;
  length: number;
  signature: string;
  date: Date;
  /** The commit it was built from, the item's description. */
  commit: string;
};

function escaped(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function appcastXml(release: AppcastRelease): string {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">',
    '  <channel>',
    `    <title>${escaped(release.name)}</title>`,
    '    <item>',
    `      <title>${escaped(release.name)} ${escaped(release.version)}</title>`,
    `      <description>Built from ${escaped(release.commit)}.</description>`,
    `      <pubDate>${release.date.toUTCString()}</pubDate>`,
    `      <sparkle:version>${escaped(release.version)}</sparkle:version>`,
    `      <sparkle:shortVersionString>${escaped(release.version)}</sparkle:shortVersionString>`,
    `      <sparkle:minimumSystemVersion>${escaped(release.minimumSystemVersion)}</sparkle:minimumSystemVersion>`,
    `      <enclosure url="${escaped(release.url)}" length="${release.length}" type="application/octet-stream" sparkle:edSignature="${escaped(release.signature)}"/>`,
    '    </item>',
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

/** The highest `sparkle:version` of three numbers a feed lists, or null when it lists none. */
export function lastVersion(xml: string): string | null {
  let highest: [number, number, number] | null = null;
  for (const match of xml.matchAll(/<sparkle:version>\s*([^<]*?)\s*<\/sparkle:version>/g)) {
    const version = parseVersion(match[1]!);
    if (!version) continue;
    if (!highest || (version[0] - highest[0] || version[1] - highest[1] || version[2] - highest[2]) > 0) highest = version;
  }
  return highest ? highest.join('.') : null;
}
