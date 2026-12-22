/**
 * What's new's one network use: a GET of a file attached to one of Jet's GitHub releases, made only while
 * its window, or a release in it, is opened. requestUrl, not fetch: GitHub's download address redirects to
 * a host that sends no CORS header, which a fetch from Obsidian's page cannot read.
 */
import { requestUrl } from "obsidian";

export const download = async (url: string): Promise<ArrayBuffer> => {
	const r = await requestUrl({ url, method: "GET", throw: false });
	if (r.status !== 200) throw new Error(`${url}: HTTP ${r.status}`);
	return r.arrayBuffer;
};
