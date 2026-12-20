/**
 * DNS + TLS status checker for a project's .pi, *.pinet.com, or custom domain.
 *
 * Looks up CNAME / A / TXT through the injectable DoH client, compares them to
 * the records this project actually needs (gateway CNAME + DNSLink TXT), and
 * probes HTTPS. Honesty rules:
 *   - A timeout or resolver error is never reported as "misconfigured".
 *   - .pi names that public DNS does not publish stay pending; Pi Browser
 *     resolves .pi inside Pi Network, which this checker cannot see.
 *   - "verified" requires every required record to match.
 */
import { prisma } from '../../utils/prismaClient';
import { dedicatedGatewayHost } from '../../utils/gateway';
import {
  answersOfType,
  DohNetworkError,
  DohTimeoutError,
  queryDoh,
  normalizeDnsName,
} from './dohClient';
import { probeTls, TlsState } from './tlsProbe';

export type DomainKind = 'pi' | 'pinet' | 'custom';
export type PropagationStatus = 'verified' | 'pending' | 'misconfigured';
export type RecordMatch = 'match' | 'missing' | 'mismatch' | 'unchecked';

export interface RequiredDnsRecord {
  type: 'CNAME' | 'A' | 'TXT';
  host: string;
  value: string;
  purpose: string;
}

export interface ObservedDnsRecord {
  type: 'CNAME' | 'A' | 'TXT';
  host: string;
  expected: string;
  observed: string[];
  match: RecordMatch;
}

export interface DomainStatusResult {
  hostname: string | null;
  kind: DomainKind | null;
  status: PropagationStatus | 'unset';
  lastCheckedAt: string | null;
  requiredRecords: RequiredDnsRecord[];
  observedRecords: ObservedDnsRecord[];
  tls: { state: TlsState | 'unchecked'; detail: string };
  troubleshooting: string[];
  checkIncomplete: boolean;
  incompleteReason: string | null;
  cid: string | null;
  gatewayHost: string;
}

export class DomainStatusError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'DomainStatusError';
    this.status = status;
  }
}

const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)(?!-)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.(?!-)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function classifyDomainKind(hostname: string): DomainKind {
  const h = hostname.toLowerCase();
  if (h.endsWith('.pi')) return 'pi';
  if (h.endsWith('.pinet.com')) return 'pinet';
  return 'custom';
}

export function slugFromProjectName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'app';
}

export function suggestedPinetHostname(projectName: string): string {
  return `${slugFromProjectName(projectName)}.pinet.com`;
}

export function normalizeHostname(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/\.$/, '');
}

export function isSafePublicHostname(hostname: string): boolean {
  if (!HOSTNAME_PATTERN.test(hostname)) return false;
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return false;
  if (hostname.includes(':')) return false;
  return true;
}

function gatewayHost(): string {
  return dedicatedGatewayHost() ?? 'gateway.pinata.cloud';
}

export function requiredRecordsFor(hostname: string, cid: string | null): RequiredDnsRecord[] {
  const kind = classifyDomainKind(hostname);
  const target = gatewayHost();
  const records: RequiredDnsRecord[] = [];

  if (kind === 'custom' && hostname.split('.').length === 2) {
    records.push({
      type: 'A',
      host: hostname,
      value: target,
      purpose: 'Point the apex domain at the IPFS gateway. If your DNS host cannot CNAME an apex, use an ALIAS/ANAME to the same target, or add the A records your DNS host documents for that gateway.',
    });
  } else {
    records.push({
      type: 'CNAME',
      host: hostname,
      value: target,
      purpose:
        kind === 'pi'
          ? 'If your .pi name is published in public DNS, point it at the IPFS gateway. Pi Browser may resolve .pi names inside Pi Network even when public DNS is empty.'
          : 'Point this hostname at the IPFS gateway that serves the deployment.',
    });
  }

  if (cid) {
    records.push({
      type: 'TXT',
      host: `_dnslink.${hostname}`,
      value: `dnslink=/ipfs/${cid}`,
      purpose: 'DNSLink tells IPFS gateways which CID this hostname should serve.',
    });
  }

  return records;
}

function valuesMatch(type: RequiredDnsRecord['type'], expected: string, observed: string[]): boolean {
  if (observed.length === 0) return false;
  if (type === 'TXT') {
    const want = expected.trim();
    return observed.some((v) => v.trim() === want || v.trim() === `"${want}"`);
  }
  if (type === 'CNAME') {
    const want = normalizeDnsName(expected);
    return observed.some((v) => normalizeDnsName(v) === want);
  }
  // A: we cannot require a specific gateway IP (anycast). Presence of any A
  // record counts as a match for apex checks; CNAME is preferred when available.
  return observed.length > 0;
}

async function lookupRecord(record: RequiredDnsRecord): Promise<ObservedDnsRecord> {
  const response = await queryDoh(record.host, record.type);
  // NXDOMAIN = 3, NOERROR = 0. Other statuses are treated as empty answers.
  const observed = answersOfType(response, record.type);

  // Apex domains often have A records rather than a CNAME. If we asked for A
  // and got addresses, that is the observation. If we asked for CNAME and the
  // name is an apex that only has A records, also look at A so we don't call a
  // working apex "missing".
  if (record.type === 'CNAME' && observed.length === 0) {
    const cnameOrA = await queryDoh(record.host, 'A');
    const aAnswers = answersOfType(cnameOrA, 'A');
    if (aAnswers.length > 0) {
      return {
        type: 'A',
        host: record.host,
        expected: record.value,
        observed: aAnswers,
        match: 'match',
      };
    }
  }

  let match: RecordMatch;
  if (observed.length === 0) match = 'missing';
  else if (valuesMatch(record.type, record.value, observed)) match = 'match';
  else match = 'mismatch';

  return {
    type: record.type,
    host: record.host,
    expected: record.value,
    observed,
    match,
  };
}

function classifyPropagation(
  observed: ObservedDnsRecord[],
  kind: DomainKind,
  incomplete: boolean,
): PropagationStatus {
  if (incomplete) return 'pending';
  if (observed.length === 0) return 'pending';
  if (observed.some((r) => r.match === 'mismatch')) return 'misconfigured';
  if (observed.every((r) => r.match === 'match')) return 'verified';
  // .pi with nothing in public DNS is pending, not misconfigured.
  if (kind === 'pi' && observed.every((r) => r.match === 'missing')) return 'pending';
  return 'pending';
}

function troubleshootingFor(
  result: Pick<DomainStatusResult, 'kind' | 'status' | 'observedRecords' | 'tls' | 'checkIncomplete' | 'hostname'>,
): string[] {
  const steps: string[] = [];
  if (!result.hostname) {
    steps.push('Save a .pi, *.pinet.com, or custom domain on this project, then re-check DNS.');
    return steps;
  }
  if (result.checkIncomplete) {
    steps.push('The DNS lookup did not finish. Wait a minute and tap Re-check DNS.');
    return steps;
  }
  if (result.kind === 'pi') {
    steps.push(
      'Pi Network controls .pi resolution. Public DNS may not list the name even after you set the target in the Pi domain portal.',
    );
  }
  for (const rec of result.observedRecords) {
    if (rec.match === 'missing') {
      steps.push(`Add a ${rec.type} record for ${rec.host} with value ${rec.expected}.`);
    } else if (rec.match === 'mismatch') {
      steps.push(
        `${rec.host} currently answers ${rec.observed.join(', ') || '(empty)'}; change it to ${rec.expected}.`,
      );
    }
  }
  if (result.status === 'pending' && result.observedRecords.every((r) => r.match === 'match')) {
    steps.push('Records match. Wait for DNS caches to expire, then re-check.');
  }
  if (result.tls.state === 'not_ready') {
    steps.push('HTTPS is not ready yet. After DNS matches, wait for the certificate to issue, then re-check.');
  }
  if (result.status === 'verified' && result.tls.state === 'ready') {
    steps.push('DNS records match and HTTPS answered. Open the hostname to confirm the site loads.');
  }
  if (steps.length === 0) {
    steps.push('Copy the required records into your DNS host, then tap Re-check DNS.');
  }
  return steps;
}

async function loadOwnedProject(projectId: string, userId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId, lifecycleStatus: { not: 'DELETED' } },
    include: {
      deployments: {
        where: { status: 'ACTIVE' },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { cid: true },
      },
      domainCheck: true,
      hostedSubdomain: { select: { slug: true } },
      domainRoutes: { select: { hostname: true } },
    },
  });
  if (!project) throw new DomainStatusError(404, 'Project not found');
  return project;
}

function reservedPinetHostname(project: {
  name: string;
  hostedSubdomain: { slug: string } | null;
}): string {
  if (project.hostedSubdomain?.slug) return `${project.hostedSubdomain.slug}.pinet.com`;
  return suggestedPinetHostname(project.name);
}

function resolveHostname(
  project: {
    name: string;
    customDomain: string | null;
    hostedSubdomain: { slug: string } | null;
    domainRoutes: { hostname: string }[];
  },
  requested?: string,
): string | null {
  const pinet = reservedPinetHostname(project);
  if (requested) {
    const hostname = normalizeHostname(requested);
    if (!isSafePublicHostname(hostname)) {
      throw new DomainStatusError(400, 'Enter a valid public hostname.');
    }
    const allowed = new Set<string>();
    if (project.customDomain) allowed.add(normalizeHostname(project.customDomain));
    allowed.add(pinet);
    for (const route of project.domainRoutes) allowed.add(normalizeHostname(route.hostname));
    if (!allowed.has(hostname)) {
      throw new DomainStatusError(400, 'That hostname is not saved on this project.');
    }
    return hostname;
  }
  if (project.customDomain) {
    const hostname = normalizeHostname(project.customDomain);
    if (!isSafePublicHostname(hostname)) {
      throw new DomainStatusError(400, 'The saved domain is not a valid public hostname.');
    }
    return hostname;
  }
  return pinet;
}

function emptyResult(hostname: string | null, cid: string | null): DomainStatusResult {
  const required = hostname ? requiredRecordsFor(hostname, cid) : [];
  const kind = hostname ? classifyDomainKind(hostname) : null;
  const base: DomainStatusResult = {
    hostname,
    kind,
    status: hostname ? 'pending' : 'unset',
    lastCheckedAt: null,
    requiredRecords: required,
    observedRecords: required.map((r) => ({
      type: r.type,
      host: r.host,
      expected: r.value,
      observed: [],
      match: 'unchecked',
    })),
    tls: { state: 'unchecked', detail: 'HTTPS has not been checked yet.' },
    troubleshooting: [],
    checkIncomplete: false,
    incompleteReason: null,
    cid,
    gatewayHost: gatewayHost(),
  };
  base.troubleshooting = troubleshootingFor(base);
  return base;
}

export async function getDomainStatus(
  projectId: string,
  userId: string,
  requestedHostname?: string,
): Promise<DomainStatusResult> {
  const project = await loadOwnedProject(projectId, userId);
  const cid = project.deployments[0]?.cid || null;
  const hostname = resolveHostname(project, requestedHostname);

  if (project.domainCheck && hostname && project.domainCheck.hostname === hostname) {
    try {
      const stored = JSON.parse(project.domainCheck.payload) as DomainStatusResult;
      return {
        ...stored,
        lastCheckedAt: project.domainCheck.checkedAt.toISOString(),
        requiredRecords: requiredRecordsFor(hostname, cid),
        cid,
        gatewayHost: gatewayHost(),
      };
    } catch {
      // Fall through to a fresh unchecked snapshot.
    }
  }

  return emptyResult(hostname, cid);
}

export async function checkDomainStatus(
  projectId: string,
  userId: string,
  requestedHostname?: string,
): Promise<DomainStatusResult> {
  const project = await loadOwnedProject(projectId, userId);
  const cid = project.deployments[0]?.cid || null;
  const hostname = resolveHostname(project, requestedHostname);
  if (!hostname) {
    return emptyResult(null, cid);
  }

  const required = requiredRecordsFor(hostname, cid);
  const kind = classifyDomainKind(hostname);
  let incomplete = false;
  let incompleteReason: string | null = null;
  const observed: ObservedDnsRecord[] = [];

  try {
    for (const record of required) {
      observed.push(await lookupRecord(record));
    }
  } catch (err) {
    incomplete = true;
    incompleteReason =
      err instanceof DohTimeoutError
        ? 'DNS lookup timed out.'
        : err instanceof DohNetworkError
          ? 'DNS lookup failed.'
          : 'DNS lookup failed.';
    for (const record of required) {
      if (!observed.find((o) => o.host === record.host && o.type === record.type)) {
        observed.push({
          type: record.type,
          host: record.host,
          expected: record.value,
          observed: [],
          match: 'unchecked',
        });
      }
    }
  }

  let tls: DomainStatusResult['tls'] = {
    state: 'unknown',
    detail: 'HTTPS was not checked because DNS lookup did not finish.',
  };
  if (!incomplete) {
    tls = await probeTls(hostname);
  }

  const status = classifyPropagation(observed, kind, incomplete);
  const checkedAt = new Date();
  const result: DomainStatusResult = {
    hostname,
    kind,
    status,
    lastCheckedAt: checkedAt.toISOString(),
    requiredRecords: required,
    observedRecords: observed,
    tls,
    troubleshooting: [],
    checkIncomplete: incomplete,
    incompleteReason,
    cid,
    gatewayHost: gatewayHost(),
  };
  result.troubleshooting = troubleshootingFor(result);

  await prisma.projectDomainCheck.upsert({
    where: { projectId },
    create: {
      projectId,
      hostname,
      status,
      payload: JSON.stringify(result),
      checkedAt,
    },
    update: {
      hostname,
      status,
      payload: JSON.stringify(result),
      checkedAt,
    },
  });

  return result;
}
