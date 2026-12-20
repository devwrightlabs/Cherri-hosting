/**
 * In-process hold for the exact bytes the scanner reviewed.
 *
 * Approve publishes these bytes and no others. The staged upload is removed
 * when a deploy is held, so a caller cannot pin around the review by retrying
 * the stage. A restart drops the hold; approve then refuses instead of
 * pretending the site went live.
 */

import type { DeployFile } from '../../utils/deployFiles';

export interface HeldSingleFile {
  buffer: Buffer;
  name: string;
  mimeType: string;
}

export interface HeldPublish {
  deploymentId: string;
  projectId: string;
  userId: string;
  projectName: string;
  pinFiles: DeployFile[] | null;
  singleFile: HeldSingleFile | null;
  /** Same IPFS add-on choice the owner made when the deploy was held. */
  ipfsAddon?: boolean;
}

function copyFiles(files: DeployFile[] | null): DeployFile[] | null {
  if (!files) return null;
  return files.map((f) => ({
    path: f.path,
    mimeType: f.mimeType,
    buffer: Buffer.from(f.buffer),
  }));
}

export class ReviewHoldStore {
  private readonly holds = new Map<string, HeldPublish>();

  put(hold: HeldPublish): void {
    this.holds.set(hold.deploymentId, {
      ...hold,
      pinFiles: copyFiles(hold.pinFiles),
      singleFile: hold.singleFile
        ? {
            name: hold.singleFile.name,
            mimeType: hold.singleFile.mimeType,
            buffer: Buffer.from(hold.singleFile.buffer),
          }
        : null,
    });
  }

  has(deploymentId: string): boolean {
    return this.holds.has(deploymentId);
  }

  get(deploymentId: string): HeldPublish | null {
    return this.holds.get(deploymentId) ?? null;
  }

  discard(deploymentId: string): void {
    this.holds.delete(deploymentId);
  }
}

export const reviewHoldStore = new ReviewHoldStore();
