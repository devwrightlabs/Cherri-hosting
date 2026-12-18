export type SubdomainErrorCode =
  | 'INVALID'
  | 'RESERVED'
  | 'TAKEN'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'LIMIT';

export class SubdomainError extends Error {
  readonly code: SubdomainErrorCode;
  constructor(code: SubdomainErrorCode, message: string) {
    super(message);
    this.name = 'SubdomainError';
    this.code = code;
  }
}

export function subdomainErrorStatus(code: SubdomainErrorCode): number {
  switch (code) {
    case 'NOT_FOUND':
      return 404;
    case 'FORBIDDEN':
      return 403;
    case 'TAKEN':
    case 'CONFLICT':
      return 409;
    case 'LIMIT':
      return 403;
    default:
      return 400;
  }
}
