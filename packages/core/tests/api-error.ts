/** A stand-in for the apps' ApiError: replay reads only `status`. */
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
