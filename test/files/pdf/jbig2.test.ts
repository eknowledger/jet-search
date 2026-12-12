import { describe, expect, it } from "vitest";
import { ImageDecodeError } from "../../../src/files/readers/pdf/image-error";
import { decodeJBIG2 } from "../../../src/files/readers/pdf/jbig2";
import {
	concat,
	encodeG4,
	encodeGenericTemplate0,
	genericRegion,
	packWhiteIs1,
	pageInfo,
	segment,
	type Image,
} from "./bilevel-encoders";

const W = 64,
	H = 24;
const picture = (): Image =>
	Array.from({ length: H }, (_, y) =>
		Array.from({ length: W }, (_, x) =>
			(x >= 4 && x < 16 && y >= 3 && y < 20) || (x % 9 === 0 && y > 5 && y < 18) || (y === 21 && x > 30 && x < 44)
				? 1
				: 0,
		),
	);
const limits = { maxPixels: 1e6, deadline: 0 };

describe("JBIG2 decoding", () => {
	it("decodes an MMR generic region", () => {
		const img = picture();
		const data = concat(
			segment(1, 48, pageInfo(W, H)),
			segment(2, 39, genericRegion(W, H, true, encodeG4(img, W))),
			segment(3, 49, []),
		);
		const r = decodeJBIG2(data, null, limits);
		expect([r.width, r.height]).toEqual([W, H]);
		expect(Array.from(r.data)).toEqual(Array.from(packWhiteIs1(img, W)));
	});

	it("decodes an arithmetic generic region (template 0)", () => {
		const img = picture();
		const data = concat(
			segment(1, 48, pageInfo(W, H)),
			segment(2, 39, genericRegion(W, H, false, encodeGenericTemplate0(img, W))),
			segment(3, 49, []),
		);
		expect(Array.from(decodeJBIG2(data, null, limits).data)).toEqual(Array.from(packWhiteIs1(img, W)));
	});

	it("reads the global segments before the page's own", () => {
		const img = picture();
		const globals = segment(1, 48, pageInfo(W, H), 0);
		const data = concat(segment(2, 39, genericRegion(W, H, true, encodeG4(img, W))), segment(3, 49, []));
		expect(Array.from(decodeJBIG2(data, globals, limits).data)).toEqual(Array.from(packWhiteIs1(img, W)));
	});

	it("refuses a page over the pixel budget, and data that is not JBIG2", () => {
		const big = concat(segment(1, 48, pageInfo(20000, 20000)), segment(2, 49, []));
		const err = (f: () => unknown): string => {
			try {
				f();
			} catch (e) {
				return e instanceof ImageDecodeError ? e.code : "other";
			}
			return "none";
		};
		expect(err(() => decodeJBIG2(big, null, { maxPixels: 40e6, deadline: 0 }))).toBe("limit");
		expect(err(() => decodeJBIG2(new Uint8Array(50).fill(7), null, limits))).toBe("corrupt");
	});
});
