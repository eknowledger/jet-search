/** What stopped an image decoder: bad data, a feature it does not handle, a size limit, or the deadline. */
export type ImageDecodeErrorCode = "corrupt" | "unsupported" | "limit" | "timeout";

export class ImageDecodeError extends Error {
	readonly code: ImageDecodeErrorCode;
	constructor(code: ImageDecodeErrorCode, message?: string) {
		super(message ?? code);
		this.name = "ImageDecodeError";
		this.code = code;
	}
}
