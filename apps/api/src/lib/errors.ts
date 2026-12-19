/** Typed API error mapped to the `{ ok: false, error: { code, message } }` envelope. */
export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const notFound = (message: string) => new ApiError(404, "NOT_FOUND", message);
export const badRequest = (code: string, message: string) => new ApiError(400, code, message);
export const conflict = (code: string, message: string) => new ApiError(409, code, message);
export const unauthorized = (code: string, message: string) => new ApiError(401, code, message);
export const unavailable = (code: string, message: string) => new ApiError(503, code, message);
