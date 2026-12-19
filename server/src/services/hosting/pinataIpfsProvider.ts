import { pinDirectory } from '../ipfs';
import type { DeployFile } from '../../utils/deployFiles';
import type { PinataPinFn } from './types';

export class PinataIpfsProvider {
  private readonly pinFn: PinataPinFn;

  constructor(opts?: { pinDirectory?: PinataPinFn }) {
    this.pinFn =
      opts?.pinDirectory ??
      (async (files: DeployFile[], projectName: string) => {
        const result = await pinDirectory(files, projectName);
        return { cid: result.cid, size: result.size };
      });
  }

  pin(files: DeployFile[], projectName: string): Promise<{ cid: string; size: number }> {
    return this.pinFn(files, projectName);
  }
}
