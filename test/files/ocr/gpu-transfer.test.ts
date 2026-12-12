import { describe, expect, it } from "vitest";
import { GPU_TRANSFER_PIECE, pieceTransfers } from "../../../src/files/ocr/gpu-transfer";
import { GPU_DOWNLOAD, GPU_UPLOAD } from "./runtime-excerpts";

/** A GPU buffer as the runtime uses one: its bytes, mappable when it is a read-back buffer. */
type FakeBuffer = {
	size: number;
	bytes: Uint8Array;
	destroyed: boolean;
	mapAsync(): Promise<void>;
	getMappedRange(): ArrayBuffer;
	destroy(): void;
};

/** The runtime's names the excerpts use: its size rounding to 16 bytes, its logger, the WebGPU constants. */
const RUNTIME_NAMES =
	"const cl=r=>Math.ceil(Number(r)/16)*16,de=()=>{},GPUBufferUsage={COPY_DST:8,MAP_READ:1},GPUMapMode={READ:1};";

const CHANGED = pieceTransfers(`x={${GPU_UPLOAD}};${GPU_DOWNLOAD}`);

/** The changed upload method, as the runtime's code says it (between the braces of its class). */
const changedUpload = CHANGED.slice(CHANGED.indexOf("{") + 1, CHANGED.indexOf("};pl=async"));
/** The changed read-back function. */
const changedDownload = CHANGED.slice(CHANGED.indexOf("pl=async"));

/** A device that keeps every buffer's bytes and records each write and each read-back buffer. */
const fakeDevice = () => {
	const writes: Array<{ offset: number; size: number }> = [];
	const reads: FakeBuffer[] = [];
	let alive = 0;
	let mostAlive = 0;
	const device = {
		queue: {
			writeBuffer(b: FakeBuffer, offset: number, data: ArrayBuffer | Uint8Array, from: number, size: number) {
				const src = data instanceof Uint8Array ? data : new Uint8Array(data);
				b.bytes.set(src.subarray(from, from + size), offset);
				writes.push({ offset, size });
			},
		},
		createBuffer({ size, usage }: { size: number; usage: number }): FakeBuffer {
			const bytes = new Uint8Array(size);
			const b: FakeBuffer = {
				size,
				bytes,
				destroyed: false,
				mapAsync: async () => undefined,
				getMappedRange: () => bytes.buffer,
				destroy: () => {
					b.destroyed = true;
					alive--;
				},
			};
			if (usage & 1) {
				reads.push(b);
				mostAlive = Math.max(mostAlive, ++alive);
			}
			return b;
		},
	};
	return { device, writes, reads, mostAlive: () => mostAlive };
};

/** The changed upload, on a GPU data manager holding one buffer for a tensor of `size` bytes, under id 1. */
const uploader = (size: number) => {
	const fake = fakeDevice();
	const gpu = fake.device.createBuffer({ size: Math.ceil(size / 16) * 16, usage: 0 });
	const manager = Object.assign(
		new Function(`${RUNTIME_NAMES}return {${changedUpload}}`)() as { upload(id: number, d: Uint8Array): void },
		{
			backend: { device: fake.device },
			storageCache: new Map([[1, { gpuData: { buffer: gpu }, originalSize: size }]]),
		},
	);
	return { upload: (data: Uint8Array) => manager.upload(1, data), gpu, writes: fake.writes };
};

/** The changed read-back, on a backend whose copies happen when they are encoded. */
const downloader = () => {
	const fake = fakeDevice();
	const read = new Function(`${RUNTIME_NAMES}let pl;${changedDownload};return pl`)() as (
		backend: unknown,
		buffer: FakeBuffer,
		size: number,
		target?: () => Uint8Array,
	) => Promise<Uint8Array>;
	const backend = {
		device: fake.device,
		endComputePass: () => undefined,
		flush: () => undefined,
		getCommandEncoder: () => ({
			copyBufferToBuffer: (src: FakeBuffer, from: number, dst: FakeBuffer, to: number, size: number) =>
				dst.bytes.set(src.bytes.subarray(from, from + size), to),
		}),
	};
	const source = (data: Uint8Array): FakeBuffer => {
		const b = fake.device.createBuffer({ size: Math.ceil(data.length / 16) * 16, usage: 0 });
		b.bytes.set(data);
		return b;
	};
	return { read: (...a: [FakeBuffer, number, (() => Uint8Array)?]) => read(backend, ...a), source, ...fake };
};

const pattern = (n: number): Uint8Array => {
	const out = new Uint8Array(n);
	for (let i = 0; i < n; i++) out[i] = (i * 7 + 3) % 251;
	return out;
};

/** Whether two byte runs are the same, compared at once (a matcher walking megabytes item by item takes seconds). */
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0;

describe("the runtime's transfers between the window and the GPU", () => {
	it("write a large tensor in pieces of at most GPU_TRANSFER_PIECE bytes, end to end", () => {
		const n = 5 * GPU_TRANSFER_PIECE + 1000;
		const { upload, gpu, writes } = uploader(n);
		upload(pattern(n));
		expect(sameBytes(gpu.bytes.subarray(0, n), pattern(n))).toBe(true);
		expect(writes.map((w) => w.offset)).toEqual([0, 1, 2, 3, 4, 5].map((k) => k * GPU_TRANSFER_PIECE));
		expect(Math.max(...writes.map((w) => w.size))).toBe(GPU_TRANSFER_PIECE);
	});

	it("write a tensor the GPU does not take as it is (its size padded to 16 bytes) in pieces too", () => {
		const n = 2 * GPU_TRANSFER_PIECE + 3;
		const { upload, gpu, writes } = uploader(n);
		upload(pattern(n));
		expect(sameBytes(gpu.bytes.subarray(0, n), pattern(n))).toBe(true);
		expect(writes.reduce((s, w) => s + w.size, 0)).toBe(Math.ceil(n / 16) * 16);
		expect(Math.max(...writes.map((w) => w.size))).toBe(GPU_TRANSFER_PIECE);
	});

	it("write a tensor that starts partway into the wasm memory from its own bytes, piece by piece", () => {
		const n = 3 * GPU_TRANSFER_PIECE + 16;
		const at = 4096;
		const heap = new Uint8Array(at + n + 64).fill(0xee);
		heap.set(pattern(n), at);
		const { upload, gpu, writes } = uploader(n);
		upload(heap.subarray(at, at + n));
		expect(sameBytes(gpu.bytes.subarray(0, n), pattern(n))).toBe(true);
		expect(writes.length).toBe(4);
	});

	it("write a small tensor at once, as before", () => {
		const { upload, gpu, writes } = uploader(1024);
		upload(pattern(1024));
		expect(writes).toEqual([{ offset: 0, size: 1024 }]);
		expect(gpu.bytes.subarray(0, 1024)).toEqual(pattern(1024));
	});

	it("read a large buffer back in pieces, one read-back buffer at a time, each destroyed", async () => {
		const n = 3 * GPU_TRANSFER_PIECE + 40;
		const { read, source, reads, mostAlive } = downloader();
		expect(sameBytes(await read(source(pattern(n)), n), pattern(n))).toBe(true);
		expect(reads.map((b) => b.size)).toEqual([GPU_TRANSFER_PIECE, GPU_TRANSFER_PIECE, GPU_TRANSFER_PIECE, 48]);
		expect(reads.every((b) => b.destroyed)).toBe(true);
		expect(mostAlive()).toBe(1);
	});

	it("read into the runtime's memory when it gives a target, taking the target anew after each wait", async () => {
		const n = 2 * GPU_TRANSFER_PIECE + 16;
		const { read, source } = downloader();
		const target = new Uint8Array(n);
		let asked = 0;
		const out = await read(source(pattern(n)), n, () => (asked++, target));
		expect(out).toBe(target);
		expect(sameBytes(target, pattern(n))).toBe(true);
		// a view of the wasm memory taken before a wait is stale once the memory grew: one per piece
		expect(asked).toBeGreaterThanOrEqual(3);
	});

	it("read a small buffer with one read-back buffer, as before", async () => {
		const { read, source, reads } = downloader();
		expect(await read(source(pattern(100)), 100)).toEqual(pattern(100));
		expect(reads.map((b) => b.size)).toEqual([112]);
	});

	it("refuses code it does not know, rather than move whole tensors unnoticed", () => {
		expect(() => pieceTransfers(GPU_UPLOAD)).toThrow(/OCR runtime/);
		expect(() => pieceTransfers(GPU_DOWNLOAD)).toThrow(/OCR runtime/);
		expect(() => pieceTransfers(GPU_UPLOAD + GPU_UPLOAD + GPU_DOWNLOAD)).toThrow(/OCR runtime/);
	});
});
