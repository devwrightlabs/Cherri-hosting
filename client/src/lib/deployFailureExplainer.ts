/**
 * CH-1 · Plain-English Deploy Failure Explainer
 *
 * Pure, deterministic client-side analyzer that converts raw build/deploy
 * failure logs and error messages into:
 *   - a 1-line plain-English verdict
 *   - a concise 1–2 sentence cause
 *   - up to 3 concrete, actionable fixes
 *   - the original raw log (for collapsed wrapped viewing + copy)
 *
 * Never mutates or hides the raw log. Always returns at least the fallback
 * verdict ("Deploy failed — see raw log") so the failure UI never shows a
 * blank or cryptic stack trace on a phone.
 */

export type DeployFailureCategory =
  | 'missing-index-html'
  | 'nested-index-html'
  | 'typescript-error'
  | 'bundler-error'
  | 'dependency-install'
  | 'missing-env-var'
  | 'oversized-bundle'
  | 'invalid-spa-route'
  | 'auth-permission'
  | 'network-timeout'
  | 'unknown';

export interface DeployFailureInput {
  error?: string | null;
  logs?: string | null;
  phase?: 'upload' | 'install' | 'build' | 'publish' | null;
}

export interface DeployFailureExplanation {
  category: DeployFailureCategory;
  verdict: string;
  cause: string;
  fixes: string[];
  rawLog: string;
  primaryAction: 'retry' | 'upload';
}

export interface SampleDeployFailure {
  id: string;
  label: string;
  input: DeployFailureInput;
}

export const SAMPLE_DEPLOY_FAILURE_LOGS: SampleDeployFailure[] = [
  {
    id: 'missing-index',
    label: 'Missing index.html',
    input: {
      error: 'Deploy failed: no index.html found at folder root',
      logs: '[validate] Scanning 14 uploaded files...\n[validate] Found build/index.html, build/assets/app.js\n[error] ENOENT: index.html not found at bundle root. Cloudflare Edge needs index.html at the top level.',
      phase: 'upload',
    },
  },
  {
    id: 'vite-ts',
    label: 'Vite / TypeScript error',
    input: {
      error: 'Build failed (exit code 1)',
      logs: 'vite v5.4.11 building for production...\nsrc/pages/Checkout.tsx(42,19): error TS2307: Cannot find module \'./pegpayClient\' or its corresponding type declarations.\nerror during build:\nRollup failed to resolve import "./pegpayClient" from "/workspace/app/src/pages/Checkout.tsx".',
      phase: 'build',
    },
  },
  {
    id: 'oversized',
    label: 'Oversized bundle',
    input: {
      error: 'UploadTooLargeError: PayloadTooLarge (413) — bundle exceeds the 50 MB upload limit',
      logs: '[upload] Checking bundle size: 64.8 MB across 38 files\n[error] HTTP 413 Payload Too Large: hero-demo.mp4 (52.1 MB) exceeds the single-deploy limit.',
      phase: 'upload',
    },
  },
  {
    id: 'missing-env',
    label: 'Missing env variable',
    input: {
      error: 'Build failed: missing required environment variable',
      logs: '[build] Running npm run build...\nError: Missing required env var VITE_API_BASE_URL in production build\n    at Object.<anonymous> (vite.config.ts:14:9)',
      phase: 'build',
    },
  },
];

function capFixes(fixes: string[]): string[] {
  return fixes.slice(0, 3);
}

/**
 * Analyze raw deploy/build error messages and logs into a plain-English
 * explanation with up to 3 concrete fixes.
 */
export function explainDeployFailure(input: DeployFailureInput): DeployFailureExplanation {
  const errorText = (input.error ?? '').trim();
  const logText = (input.logs ?? '').trim();
  const combined = [errorText, logText].filter(Boolean).join('\n');
  const rawLog =
    logText ||
    errorText ||
    'No raw log lines were returned for this deploy attempt.';

  const has = (re: RegExp): boolean => re.test(combined);

  // 1. Nested or missing index.html at folder root
  if (
    has(/missing\s+index\.html|no\s+index\.html|index\.html\s+(was\s+)?not\s+found|enoent[^\n]*index\.html/i)
  ) {
    const nestedMatch = combined.match(/([a-zA-Z0-9._-]+\/)index\.html/i);
    if (nestedMatch) {
      const folder = nestedMatch[1];
      return {
        category: 'nested-index-html',
        verdict: 'Deploy failed — missing index.html at the folder root',
        cause: `Your index.html is tucked inside "${folder}" instead of sitting at the top level of the upload. Cloudflare Edge looks for index.html right at the root.`,
        fixes: capFixes([
          `Select the "${folder.replace(/\/$/, '')}" folder itself when uploading instead of its parent folder.`,
          'Or move index.html and its assets up to the top level of your ZIP archive.',
          'Run the pre-upload review on /deploy to confirm index.html shows green before uploading.',
        ]),
        rawLog,
        primaryAction: 'upload',
      };
    }
    return {
      category: 'missing-index-html',
      verdict: 'Deploy failed — missing index.html at the folder root',
      cause:
        'Cherri could not find an index.html file at the top level of your upload, so the site has no entry page to serve.',
      fixes: capFixes([
        'Make sure you ran your build command (for example npm run build) and uploaded the dist/ or build/ folder.',
        'Confirm index.html sits directly inside the folder you select, not inside an extra wrapper folder.',
        'Upload the fixed folder using the pre-upload check on /deploy.',
      ]),
      rawLog,
      primaryAction: 'upload',
    };
  }

  // 2. Oversized bundle / file size limit
  if (
    has(/uploadtoolarge|payload\s*too\s*large|413|exceeds[^\n]*limit|file\s+too\s+large|bundle\s+too\s+large|quota\s+exceeded/i)
  ) {
    return {
      category: 'oversized-bundle',
      verdict: 'Deploy failed — upload exceeds the size limit',
      cause:
        'Your selected folder or ZIP is larger than the allowed upload size for a single deploy. Large videos, source maps, or node_modules are the usual culprits.',
      fixes: capFixes([
        'Remove large videos, raw images, or .map files and compress media before uploading.',
        'Make sure node_modules/ and .git/ are excluded from your ZIP archive.',
        'Check the Largest Files list in the pre-upload review before retrying.',
      ]),
      rawLog,
      primaryAction: 'upload',
    };
  }

  // 3. Missing environment variables
  if (
    has(/missing\s+(required\s+)?env|environment\s+variable|process\.env\.[A-Z0-9_]+|import\.meta\.env\.[A-Z0-9_]+|is\s+not\s+set/i)
  ) {
    const varMatch = combined.match(/\b([A-Z][A-Z0-9_]{3,})\b/);
    const varHint = varMatch ? ` (${varMatch[1]})` : '';
    return {
      category: 'missing-env-var',
      verdict: `Deploy failed — missing environment variable${varHint}`,
      cause:
        'Your build expects a configuration variable that is not defined in this project yet, so the build stopped early.',
      fixes: capFixes([
        `Open your project's Env Vars tab and add the missing variable${varHint}.`,
        'If it is needed in browser code, prefix the key with VITE_ (for Vite) and never put private keys in client variables.',
        'Retry the deploy after saving the variable.',
      ]),
      rawLog,
      primaryAction: 'retry',
    };
  }

  // 4. TypeScript compiler errors
  if (has(/error\s+TS\d{4}|tsc\b.*failed|type\s+error|cannot\s+find\s+name/i)) {
    return {
      category: 'typescript-error',
      verdict: 'Deploy failed — TypeScript found a code error',
      cause:
        'The TypeScript compiler rejected a file during the build because of a missing import, typo, or type mismatch.',
      fixes: capFixes([
        'Run npx tsc --noEmit locally to jump straight to the exact file and line shown in the log.',
        'Verify every imported file path matches exact capitalization (Linux build servers are case-sensitive).',
        'Upload the fixed folder once your local build passes cleanly.',
      ]),
      rawLog,
      primaryAction: 'upload',
    };
  }

  // 5. Vite / Rollup / Webpack bundler errors
  if (
    has(/rollup\s+failed\s+to\s+resolve|cannot\s+find\s+module|module\s+not\s+found|vite\s+v?\d|error\s+during\s+build|failed\s+to\s+resolve\s+import/i)
  ) {
    return {
      category: 'bundler-error',
      verdict: 'Deploy failed — bundler could not resolve an import',
      cause:
        'Your frontend bundler (Vite/Rollup) tried to load a file or package that does not exist at that path in the uploaded project.',
      fixes: capFixes([
        'Check the missing import path in the raw log below for typos or case mismatches.',
        'Confirm any third-party package is listed under dependencies in package.json.',
        'Run npm run build locally, then re-upload the updated project.',
      ]),
      rawLog,
      primaryAction: 'upload',
    };
  }

  // 6. Dependency install failures
  if (
    input.phase === 'install' ||
    has(/dependency\s+install\s+failed|eresolve|e404|npm\s+ci|could\s+not\s+resolve\s+dependency|lockfile/i)
  ) {
    return {
      category: 'dependency-install',
      verdict: 'Deploy failed — could not install packages',
      cause:
        'Package installation failed before the build could start, usually because of a conflicting dependency version or an out-of-sync lockfile.',
      fixes: capFixes([
        'Run npm install locally to regenerate package-lock.json and confirm there are no peer-dependency conflicts.',
        'Check package.json for private or misspelled package names that are unavailable on the public registry.',
        'Upload the updated folder and retry the deploy.',
      ]),
      rawLog,
      primaryAction: 'upload',
    };
  }

  // 7. Invalid SPA routes / white-screen asset paths / headers
  if (
    has(/whitescreenrisk|absolute\s+asset|broken\s+asset|_redirects|_worker\.js|invalid\s+spa\s+route|x-frame-options/i)
  ) {
    return {
      category: 'invalid-spa-route',
      verdict: 'Deploy failed — broken asset path or SPA route config',
      cause:
        'One or more HTML/JS asset references or edge routing rules would break when served from Cloudflare Edge or Pi Browser.',
      fixes: capFixes([
        'Use relative or root-consistent asset paths (check Vite base config in vite.config.ts).',
        'Verify every script and stylesheet referenced in index.html exists in your uploaded folder.',
        'Ensure your edge headers do not send X-Frame-Options so Pi Browser can frame your app.',
      ]),
      rawLog,
      primaryAction: 'upload',
    };
  }

  // 8. Permission / auth errors
  if (has(/\b401\b|\b403\b|unauthorized|forbidden|permission\s+denied|session\s+expired|sign\s+in\s+again/i)) {
    return {
      category: 'auth-permission',
      verdict: 'Deploy failed — session expired or missing permission',
      cause:
        'Your Pi sign-in session expired or your account does not have Deployer/Admin permission on this project.',
      fixes: capFixes([
        'Sign in with Pi again to refresh your session token.',
        'Confirm you are deploying to a project where your role is Owner, Admin, or Deployer.',
        'Retry the deploy — your selected files stay ready in the browser.',
      ]),
      rawLog,
      primaryAction: 'retry',
    };
  }

  // 9. Network / timeout / upstream unavailable
  if (
    has(/etimedout|econnreset|network\s+error|failed\s+to\s+fetch|timed\s+out|\b502\b|\b503\b|\b504\b|service\s+unavailable/i)
  ) {
    return {
      category: 'network-timeout',
      verdict: 'Deploy failed — deploy service timed out',
      cause:
        'The connection to the deploy service dropped or took too long to respond. Your live site was not affected.',
      fixes: capFixes([
        'Tap Retry deploy — temporary network blips usually clear on the second try.',
        'Check your connection and avoid switching away from Pi Browser while uploading.',
        'If your bundle is large, trim unused assets so the upload finishes faster.',
      ]),
      rawLog,
      primaryAction: 'retry',
    };
  }

  // 10. Honest fallback
  return {
    category: 'unknown',
    verdict: 'Deploy failed — see raw log',
    cause:
      'The deploy stopped with an error that did not match a common pattern. Expand the raw log below to inspect the exact message.',
    fixes: capFixes([
      'Open "Show raw log" below and read the first red error line near the bottom.',
      'Re-run your build locally to confirm the output folder builds without errors.',
      'Tap Retry deploy or upload a fresh build folder.',
    ]),
    rawLog,
    primaryAction: 'retry',
  };
}
