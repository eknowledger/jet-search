/**
 * What's new's one network use: a GET of one of its files in Jet's GitHub repository, made only while its
 * window, or a release in it, is opened. requestUrl, as Jet's other downloads: it reads the body the same way on
 * every platform, whatever headers the host sends.
 */
import { requestUrl } from "obsidian";

export const download = async (url: string): Promise<ArrayBuffer> => {
	const r = await requestUrl({ url, method: "GET", throw: false });
	if (r.status !== 200) throw new Error(`${url}: HTTP ${r.status}`);
	return r.arrayBuffer;
};
