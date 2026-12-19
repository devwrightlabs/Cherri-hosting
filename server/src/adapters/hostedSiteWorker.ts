/**
 * Hosted-site Worker adapter.
 *
 * Pure response builders shared by the Express hosted routes today and by a
 * future Cloudflare Worker that serves the same paths at the edge. Path A and
 * Path B both call these helpers so header and body contracts stay identical.
 */

import {
  VALIDATION_KEY_CACHE_CONTROL,
  VALIDATION_KEY_CONTENT_TYPE,
} from '../services/piValidationKey';
import { piBrowserHeaderMap } from '../middleware/piBrowserHeaders';

export interface WorkerResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export function validationKeyWorkerResponse(key: string | null): WorkerResponse {
  const headers: Record<string, string> = {
    ...piBrowserHeaderMap(),
    'Cache-Control': VALIDATION_KEY_CACHE_CONTROL,
  };
  if (!key) {
    return {
      status: 404,
      headers: {
        ...headers,
        'Content-Type': VALIDATION_KEY_CONTENT_TYPE,
      },
      body: 'validation-key.txt is not set for this site.',
    };
  }
  return {
    status: 200,
    headers: {
      ...headers,
      'Content-Type': VALIDATION_KEY_CONTENT_TYPE,
    },
    body: key,
  };
}

export function jsonWorkerResponse(status: number, payload: unknown): WorkerResponse {
  return {
    status,
    headers: {
      ...piBrowserHeaderMap(),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify(payload),
  };
}
