/**
 * The in-memory DNS provider has been removed.
 *
 * Subdomain reservations and hostname routes are stored in Postgres
 * (`HostedSubdomain`, `DomainRoute`). DNS writes go through
 * `CloudflareDomainProvider`, which refuses to run when
 * CLOUDFLARE_API_TOKEN or CLOUDFLARE_ZONE_ID is unset.
 */

export {
  claimSubdomain,
  checkSlugAvailability,
  getSubdomainForProject,
  releaseSubdomain,
} from '../subdomain/subdomainService';
