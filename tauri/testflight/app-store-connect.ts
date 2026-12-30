/*
 * The App Store Connect calls the TestFlight part makes: the app by its bundle id, the builds it holds, one build's
 * processing, and what signing needs: the team's distribution certificate by its serial number, an app extension's
 * bundle id, registered when the team has none, and each target's App Store provisioning profile, made when it has
 * none. Each request carries a token made from the team's App Store Connect API key (see key.ts).
 */
import { appleToken } from '../apple-token.ts';

/** The team's App Store Connect API key, as 1Password holds it. */
export type TestFlightKey = { keyId: string; issuerId: string; privateKey: string };

export const APP_STORE_CONNECT_URL = 'https://api.appstoreconnect.apple.com';
/** Apple refuses a token that lives longer than twenty minutes. */
export const TOKEN_LIFE_SECONDS = 15 * 60;

/** The token App Store Connect takes: the key's id and issuer, its audience, and an expiry under twenty minutes. */
export function appStoreConnectToken(key: TestFlightKey, nowMs: number): string {
  const iat = Math.floor(nowMs / 1000);
  return appleToken(key.keyId, key.privateKey, { iss: key.issuerId, iat, exp: iat + TOKEN_LIFE_SECONDS, aud: 'appstoreconnect-v1' }, { typ: 'JWT' });
}

/**
 * One build App Store Connect holds: its build number (CFBundleVersion), how far Apple's processing has got, and when
 * Apple says testers lose it (90 days after its upload), or null when the answer has no date.
 */
export type Build = { number: string; processingState: string; internalState: string | null; expires: string | null };

/** The team's distribution certificate as Apple records it: its id, and the day it expires, or null when Apple gives none. */
export type CertificateRecord = { id: string; expires: string | null };

/** The App Store profile types the upload signs with: an iPhone app's, and an Apple TV app's. */
export type ProfileType = 'IOS_APP_STORE' | 'TVOS_APP_STORE';

/**
 * The platform a build is for, as App Store Connect filters builds by it. One app record can hold several platforms'
 * builds, each with its own numbers, so every build lookup names the platform it uploads for.
 */
export type AppStorePlatform = 'IOS' | 'TV_OS';

/** An App Store provisioning profile: its uuid, which Xcode names it by, and its content, the .mobileprovision in base64. */
export type Profile = { uuid: string; content: string };

/** An App Store Connect refusal, with the status it answered. */
export class AppStoreConnectError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type Resource = { id: string; type: string; attributes?: Record<string, unknown>; relationships?: Record<string, { data?: { id: string } | { id: string }[] | null }> };
type Page = { data: Resource[]; included?: Resource[]; links?: { next?: string } };
/** What Apple answers: a list, or one resource for a resource made. */
type Answer = { data: Resource | Resource[]; included?: Resource[]; links?: { next?: string } };

export type AppStoreConnectOptions = { baseUrl?: string; now?: () => number; fetch?: typeof fetch };

export class AppStoreConnect {
  private readonly baseUrl: string;
  private readonly now: () => number;
  private readonly fetch: typeof fetch;

  constructor(
    private readonly key: TestFlightKey,
    options: AppStoreConnectOptions = {},
  ) {
    this.baseUrl = options.baseUrl ?? APP_STORE_CONNECT_URL;
    this.now = options.now ?? Date.now;
    this.fetch = options.fetch ?? fetch;
  }

  private async get(pathOrUrl: string): Promise<Page> {
    const answer = await this.request(pathOrUrl);
    return { ...answer, data: Array.isArray(answer.data) ? answer.data : [answer.data] };
  }

  private async request(pathOrUrl: string, body?: unknown): Promise<Answer> {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${this.baseUrl}${pathOrUrl}`;
    // The limit holds until the whole answer is read: one that starts and then stalls is as late as one that never comes.
    // A timer rather than an abort signal, so a fetch from another realm (the tests' simulated page) takes it too.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`App Store Connect did not answer ${new URL(url).pathname} in a minute`)), 60_000);
    });
    const headers: Record<string, string> = { authorization: `Bearer ${appStoreConnectToken(this.key, this.now())}` };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const init = body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) };
    return await Promise.race([this.answer(url, init), late]).finally(() => clearTimeout(timer));
  }

  /** Apple's whole answer to one request, or its refusal thrown. */
  private async answer(url: string, init: RequestInit): Promise<Answer> {
    const response = await this.fetch(url, init);
    if (!response.ok) {
      const text = await response.text();
      let detail = text.slice(0, 300);
      try {
        const error = (JSON.parse(text) as { errors?: { title?: string; detail?: string }[] }).errors?.[0];
        if (error) detail = [error.title, error.detail].filter(Boolean).join(': ');
      } catch {
        // not JSON
      }
      throw new AppStoreConnectError(`App Store Connect answered ${response.status} to ${new URL(url).pathname}: ${detail}`, response.status);
    }
    return (await response.json()) as Answer;
  }

  /** The app's id in App Store Connect, or null when no app has the bundle id: its record is made once, by hand. */
  async appId(bundleId: string): Promise<string | null> {
    const page = await this.get(`/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}&fields[apps]=bundleId`);
    return page.data.find((app) => app.attributes?.bundleId === bundleId)?.id ?? null;
  }

  /**
   * The app's TestFlight tester groups, each with whether it reaches every build: a processed build reaches nobody
   * unless such a group exists (README's "TestFlight", once per app).
   */
  async testerGroups(appId: string): Promise<{ name: string; everyBuild: boolean }[]> {
    const page = await this.get(`/v1/apps/${encodeURIComponent(appId)}/betaGroups?limit=200&fields[betaGroups]=name,hasAccessToAllBuilds`);
    return page.data.map((group) => ({ name: String(group.attributes?.name ?? ''), everyBuild: group.attributes?.hasAccessToAllBuilds === true }));
  }

  /** Every build the app has for `platform`, in the server's order, which is not by number. */
  async builds(appId: string, platform: AppStorePlatform): Promise<Build[]> {
    const builds: Build[] = [];
    let next: string | undefined =
      `/v1/builds?filter[app]=${encodeURIComponent(appId)}&filter[preReleaseVersion.platform]=${platform}&limit=200&fields[builds]=version,processingState,expirationDate`;
    for (let pages = 0; next && pages < 50; pages++) {
      const page: Page = await this.get(next);
      builds.push(...page.data.map((build) => buildOf(build, page.included)));
      next = page.links?.next;
    }
    return builds;
  }

  /** `platform`'s build `number` with its TestFlight state, or null when App Store Connect does not list it yet. */
  async build(appId: string, number: string, platform: AppStorePlatform): Promise<Build | null> {
    const page = await this.get(
      `/v1/builds?filter[app]=${encodeURIComponent(appId)}&filter[version]=${encodeURIComponent(number)}&filter[preReleaseVersion.platform]=${platform}&include=buildBetaDetail`,
    );
    const build = page.data.find((b) => b.attributes?.version === number);
    return build ? buildOf(build, page.included) : null;
  }

  /**
   * The team's distribution certificate whose serial number is `serial`, or null when Apple lists none: it was revoked,
   * or never made for this team. Apple writes the serial in capitals with no leading zeros, as openssl need not.
   */
  async distributionCertificate(serial: string): Promise<CertificateRecord | null> {
    const plain = (text: string) => text.toUpperCase().replace(/^0+/, '');
    const page = await this.get('/v1/certificates?filter[certificateType]=DISTRIBUTION&limit=200&fields[certificates]=serialNumber,expirationDate');
    const found = page.data.find((certificate) => plain(String(certificate.attributes?.serialNumber ?? '')) === plain(serial));
    if (!found) return null;
    const expires = found.attributes?.expirationDate;
    return { id: found.id, expires: typeof expires === 'string' ? expires : null };
  }

  /** The id of the bundle id resource for `identifier`, or null when the team has not registered it. */
  async bundleId(identifier: string): Promise<string | null> {
    const page = await this.get(`/v1/bundleIds?filter[identifier]=${encodeURIComponent(identifier)}&limit=200&fields[bundleIds]=identifier`);
    return page.data.find((bundle) => bundle.attributes?.identifier === identifier)?.id ?? null;
  }

  /**
   * Registers `identifier` as the team's bundle id for an iPhone app, as an app extension's App ID is, and gives its id.
   * Its name is the identifier with every character but letters and digits made a space, since Apple's developer site
   * refuses dots and hyphens in an App ID's description.
   */
  async createBundleId(identifier: string): Promise<string> {
    const made = await this.request('/v1/bundleIds', {
      data: { type: 'bundleIds', attributes: { identifier, name: `app-kit ${identifier.replace(/[^A-Za-z0-9]+/g, ' ').trim()}`, platform: 'IOS' } },
    });
    const id = (Array.isArray(made.data) ? made.data[0] : made.data)?.id;
    if (!id) throw new Error(`App Store Connect registered ${identifier} without its id`);
    return id;
  }

  /**
   * Every active App Store profile for the bundle id that signs with the certificate, in the server's order. Apple
   * refuses `include` on a bundle id's own profile list, so the team's list is read, filtered, with both linked.
   */
  async appStoreProfiles(bundleId: string, certificateId: string, type: ProfileType = 'IOS_APP_STORE'): Promise<Profile[]> {
    const found: Profile[] = [];
    let next: string | undefined =
      `/v1/profiles?filter[profileType]=${type}&filter[profileState]=ACTIVE&limit=200&fields[profiles]=profileType,profileState,uuid,profileContent,bundleId,certificates&include=bundleId,certificates&limit[certificates]=50`;
    for (let pages = 0; next && pages < 20; pages++) {
      const page: Page = await this.get(next);
      for (const profile of page.data) {
        const a = profile.attributes ?? {};
        if (a.profileType !== type || a.profileState !== 'ACTIVE') continue;
        const ids = (name: string) => {
          const linked = profile.relationships?.[name]?.data;
          return (Array.isArray(linked) ? linked : linked ? [linked] : []).map((resource) => resource.id);
        };
        if (ids('bundleId').includes(bundleId) && ids('certificates').includes(certificateId) && typeof a.uuid === 'string' && typeof a.profileContent === 'string') {
          found.push({ uuid: a.uuid, content: a.profileContent });
        }
      }
      next = page.links?.next;
    }
    return found;
  }

  /** Makes the App Store profile of `type` for the bundle id with the certificate. Apple refuses a key whose role may not. */
  async createAppStoreProfile(bundleId: string, identifier: string, certificateId: string, type: ProfileType = 'IOS_APP_STORE'): Promise<Profile> {
    const made = await this.request('/v1/profiles', {
      data: {
        type: 'profiles',
        // Apple keeps a profile's name after it turns invalid, and names are unique, so each one made carries its time.
        attributes: { name: `app-kit ${identifier} ${new Date(this.now()).toISOString().slice(0, 19)}`, profileType: type },
        relationships: { bundleId: { data: { type: 'bundleIds', id: bundleId } }, certificates: { data: [{ type: 'certificates', id: certificateId }] } },
      },
    });
    const a = (Array.isArray(made.data) ? made.data[0] : made.data)?.attributes ?? {};
    if (typeof a.uuid !== 'string' || typeof a.profileContent !== 'string') throw new Error(`App Store Connect made the profile for ${identifier} without its uuid or content`);
    return { uuid: a.uuid, content: a.profileContent };
  }
}

function buildOf(build: Resource, included: Resource[] = []): Build {
  const link = build.relationships?.buildBetaDetail?.data;
  const detailId = Array.isArray(link) ? link[0]?.id : link?.id;
  const detail = included.find((r) => r.type === 'buildBetaDetails' && r.id === detailId);
  return {
    number: String(build.attributes?.version ?? ''),
    processingState: String(build.attributes?.processingState ?? 'unknown'),
    internalState: detail ? String(detail.attributes?.internalBuildState ?? 'unknown') : null,
    expires: typeof build.attributes?.expirationDate === 'string' ? build.attributes.expirationDate : null,
  };
}
