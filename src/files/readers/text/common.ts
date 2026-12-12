import { decodeFile, wasDetected } from "../enc/encoding";
import { type FileReadResult, type ReadContext, ReadError, type ReadFlag } from "../types";

/** Whether the read's deadline has passed. */
export const pastDeadline = (ctx: ReadContext): boolean => performance.now() > ctx.deadline;

/** The bytes as text, within the input limit; a binary file is not text. */
export const textOf = (bytes: Uint8Array, ctx: ReadContext, flags: ReadFlag[]): string => {
	if (bytes.length > ctx.limits.maxInputBytes) throw new ReadError("limit", "file too large");
	if (pastDeadline(ctx)) throw new ReadError("timeout");
	// The shared encoding order (byte-order mark, UTF-8, a declared charset, the detector); null for binary bytes.
	const d = decodeFile(bytes);
	if (!d) throw new ReadError("unsupported", "binary");
	if (wasDetected(d.how)) flags.push("encoding-detected");
	return d.text;
};

export const result = (kind: string, r: Omit<FileReadResult, "kind">): FileReadResult => ({ kind, ...r });

/** A Subresource Integrity checksum ("sha512-…" in base64), anywhere. */
const SRI = /\b(?:sha(?:1|224|256|384|512)|md5)-[A-Za-z0-9+/]{16,}={0,2}/g;
/** A hex checksum as the value of a key named for one ("checksum = \"9f86…\"", "shasum: da39…"). */
const KEYED_HEX =
	/\b((?:integrity|checksum|shasum|sha1|sha256|sha512|md5|hash|digest)["']?\s*[:=]\s*["']?)[0-9a-fA-F]{32,}\b/gi;
/** A string value that is only a checksum: SRI, or 32 hex digits or more. */
const DIGEST = /^(?:(?:sha(?:1|224|256|384|512)|md5)-[A-Za-z0-9+/]{16,}={0,2}|[0-9a-fA-F]{32,})$/;

/** Code and configuration text without the checksums of lock files and manifests: they are no words. */
export const dropDigests = (text: string): string => text.replace(SRI, "").replace(KEYED_HEX, "$1");

/** Whether a JSON string value is only a checksum. */
export const isDigest = (s: string): boolean => s.length >= 32 && DIGEST.test(s);
