/**
 * What's new's one network use: a GET of one of its files in Jet's GitHub repository, made only while its
 * window, or a release in it, is opened. requestUrl, as Jet's other downloads: it reads the body the same way on
 * every platform, whatever headers the host sends.
 */
import { requestUrl } from "obsidian";
import { HttpError, retryAfter } from "../retry";

/** The file's body; an `HttpError` when another status, or no answer, came back. */
export const download = async (url: string): Promise<ArrayBuffer> => {
	let r: Awaited<ReturnType<typeof requestUrl>>;
	try {
		r = await requestUrl({ url, method: "GET", throw: false });
	} catch {
		// Offline, or the connection dropped: no answer.
		throw new HttpError(url, null);
	}
	if (r.status !== 200) throw new HttpError(url, r.status, retryAfter(r.headers ?? {}));
	return r.arrayBuffer;
};
