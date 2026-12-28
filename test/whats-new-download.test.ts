import { beforeEach, describe, expect, it, vi } from "vitest";

const requestUrl = vi.fn();
vi.mock("obsidian", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), requestUrl }));
const { download } = await import("../src/whats-new/download");
const { HttpError } = await import("../src/retry");

const URL = "https://raw.githubusercontent.com/eknowledger/jet-search/1.0.0/docs/media/whats-new/pins.mp4";

describe("What's new's download", () => {
	beforeEach(() => {
		requestUrl.mockReset();
	});

	it("is the body of a 200, asked for without throwing on another status", async () => {
		const body = new Uint8Array([1, 2, 3]).buffer;
		requestUrl.mockResolvedValue({ status: 200, headers: {}, arrayBuffer: body });
		await expect(download(URL)).resolves.toBe(body);
		expect(requestUrl).toHaveBeenCalledWith({ url: URL, method: "GET", throw: false });
	});

	it("says the status and the wait the server asked for on another answer", async () => {
		requestUrl.mockResolvedValue({ status: 503, headers: { "retry-after": "0" }, arrayBuffer: new ArrayBuffer(0) });
		const e = await download(URL).catch((x: unknown) => x);
		expect(e).toBeInstanceOf(HttpError);
		expect(e).toMatchObject({ status: 503, retryAfter: 0, url: URL });
	});

	it("says no answer came when the request itself fails", async () => {
		requestUrl.mockRejectedValue(new Error("net::ERR_INTERNET_DISCONNECTED"));
		const e = await download(URL).catch((x: unknown) => x);
		expect(e).toBeInstanceOf(HttpError);
		expect(e).toMatchObject({ status: null });
	});
});
