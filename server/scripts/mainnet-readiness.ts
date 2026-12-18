/**
 * Print the Pi mainnet charge checklist and exit 0 only when every
 * requirement is met. Safe to run anywhere: it reads environment variables
 * and never contacts the Pi API or prints secret values.
 *
 *   cd server && npm run mainnet:check
 */
import { formatMainnetReport, mainnetReadiness } from '../src/utils/piMainnet';

const readiness = mainnetReadiness();
console.log(formatMainnetReport(readiness));
process.exit(readiness.ready ? 0 : 1);
