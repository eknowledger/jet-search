import { decodeText, looksBinary } from "../enc/stub";
import { type FileReadResult, type ReadContext, ReadError, type ReadFlag } from "../types";

/** Whether the read's deadline has passed. */
export const pastDeadline = (ctx: ReadContext): boolean => performance.now() > ctx.deadline;

/** The bytes as text, within the input limit; a binary file is not text. */
export const textOf = (bytes: Uint8Array, ctx: ReadContext, flags: ReadFlag[]): string => {
	if (bytes.length > ctx.limits.maxInputBytes) throw new ReadError("limit", "file too large");
	if (pastDeadline(ctx)) throw new ReadError("timeout");
	if (looksBinary(bytes)) throw new ReadError("unsupported", "binary");
	const d = decodeText(bytes);
	if (d.detected) flags.push("encoding-detected");
	return d.text;
};

export const result = (kind: string, r: Omit<FileReadResult, "kind">): FileReadResult => ({ kind, ...r });
