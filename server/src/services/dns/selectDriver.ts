/**
 * Select the active DomainDriver from DOMAIN_DRIVER.
 * Default: standalone-url. Unknown values fall back to standalone-url.
 */

import { logger } from '../../utils/logger';
import { DomainDriver, DomainDriverId } from './driver';
import { StandaloneUrlDomainDriver } from './standaloneUrlDriver';
import { PiNetNativeDnsDomainDriver } from './piNetNativeDnsDriver';

const standalone = new StandaloneUrlDomainDriver();
const pinetNative = new PiNetNativeDnsDomainDriver();

export function resolveDomainDriverId(
  raw: string | undefined = process.env.DOMAIN_DRIVER,
): DomainDriverId {
  const value = (raw ?? 'standalone-url').trim().toLowerCase();
  if (value === 'pinet-native-dns') return 'pinet-native-dns';
  if (value && value !== 'standalone-url') {
    logger.warn('Unknown DOMAIN_DRIVER; falling back to standalone-url', { value });
  }
  return 'standalone-url';
}

export function getDomainDriver(
  raw: string | undefined = process.env.DOMAIN_DRIVER,
): DomainDriver {
  return resolveDomainDriverId(raw) === 'pinet-native-dns' ? pinetNative : standalone;
}

export { standalone as standaloneUrlDomainDriver, pinetNative as piNetNativeDnsDomainDriver };
