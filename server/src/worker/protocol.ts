/**
 * HTTP contract between the main app and the isolated build worker.
 * The worker never receives app secrets — only the project source and the
 * package manager to use. Policy (dependency mode, ulimits) is the worker's own.
 */

import type { BuildSecurityDisclosure } from '../services/buildSecurity';
import type { BuildStatus, PackageManager } from '../services/buildTypes';

export interface WorkerBuildFile {
  path: string;
  contentBase64: string;
}

export interface WorkerBuildSubmit {
  /** Client-generated id so a timed-out submit can still be cancelled. */
  id: string;
  packageManager: PackageManager;
  files: WorkerBuildFile[];
}

export interface WorkerBuildSnapshot {
  id: string;
  status: BuildStatus;
  packageManager: PackageManager;
  error?: string;
  outputDir?: string;
  security?: BuildSecurityDisclosure;
  createdAt: number;
  updatedAt: number;
}

export interface WorkerLogPage {
  offset: number;
  nextOffset: number;
  text: string;
  complete: boolean;
}

export const WORKER_BUILD_ID_RE = /^[a-f0-9]{32}$/;
