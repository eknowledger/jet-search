import { describe, expect, it } from "vitest";
import { PdfDoc } from "../../../src/files/readers/pdf/doc";
import { scanImages, type ScanImageOptions } from "../../../src/files/readers/pdf/scan-images";
import { lines, makePdf, type Obj } from "./make-pdf";

const latin1 = (b: Uint8Array): string => String.fromCharCode(...b);
const bin = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** One page that draws the given content with images 7, 8, 9 ... as /Im1, /Im2 ... */
const imagePdf = (content: string, images: Obj[]): Uint8Array => {
	const names = images.map((_, i) => `/Im${i + 1} ${7 + i} 0 R`).join(" ");
	const objects: Record<number, Obj> = {
		1: "<< /Type /Catalog /Pages 2 0 R >>",
		2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /XObject << ${names} >> /Font << /F1 6 0 R >> >> /Contents 4 0 R >>`,
		4: { dict: "", data: content },
		6: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
	};
	images.forEach((o, i) => (objects[7 + i] = o));
	return makePdf({ objects });
};
const full = "q 600 0 0 800 0 0 cm /Im1 Do Q";
const images = (bytes: Uint8Array, opts: ScanImageOptions = {}) => scanImages(new PdfDoc(bytes), 1, opts, null);
const img = (dict: string, data: Uint8Array | string, flate = false): Obj => ({
	dict: `/Type /XObject /Subtype /Image ${dict}`,
	data,
	flate,
});

describe("scan images: raw images", () => {
	it("decodes a Flate gray image with a PNG predictor", () => {
		const w = 16,
			h = 8;
		const px = new Uint8Array(w * h).map((_, i) => ((i % w) * 16 + Math.floor(i / w) * 3) & 255);
		// PNG "Up" filter on every row
		const enc = new Uint8Array((w + 1) * h);
		for (let y = 0; y < h; y++) {
			enc[y * (w + 1)] = 2;
			for (let x = 0; x < w; x++)
				enc[y * (w + 1) + 1 + x] = (px[y * w + x]! - (y ? px[(y - 1) * w + x]! : 0)) & 255;
		}
		const bytes = imagePdf(full, [
			img(
				`/Width ${w} /Height ${h} /ColorSpace /DeviceGray /BitsPerComponent 8 /DecodeParms << /Predictor 12 /Colors 1 /BitsPerComponent 8 /Columns ${w} >>`,
				enc,
				true,
			),
		]);
		const [a] = images(bytes);
		expect(a).toMatchObject({
			kind: "raw",
			width: w,
			height: h,
			channels: 1,
			bpc: 8,
			filter: "FlateDecode",
			rotate: 0,
		});
		expect(Array.from(a!.bytes)).toEqual(Array.from(px));
		expect(a!.box).toEqual([0, 0, 600, 800]);
	});

	it("passes a JPEG through untouched", () => {
		const jpeg = "\xff\xd8\xff\xe0 pretend JPEG data \xff\xd9";
		const [a] = images(
			imagePdf(full, [
				img("/Width 40 /Height 50 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", bin(jpeg)),
			]),
		);
		expect(a).toMatchObject({ kind: "jpeg", width: 40, height: 50, channels: 3, filter: "DCTDecode" });
		expect(latin1(a!.bytes)).toBe(jpeg);
	});

	it("keeps 1-bit images packed, white as 1, through /Decode and image masks", () => {
		const bits = Uint8Array.from([0b10100000, 0b01010000]); // 4 x 2
		const gray = images(
			imagePdf(full, [img("/Width 4 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 1", bits)]),
		)[0]!;
		expect(gray).toMatchObject({ kind: "raw", bpc: 1, channels: 1 });
		expect(Array.from(gray.bytes)).toEqual([0b10100000, 0b01010000]);
		const flipped = images(
			imagePdf(full, [img("/Width 4 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 1 /Decode [1 0]", bits)]),
		)[0]!;
		expect(Array.from(flipped.bytes)).toEqual([0b01011111, 0b10101111]);
		const mask = images(imagePdf(full, [img("/Width 4 /Height 2 /ImageMask true", bits)]))[0]!;
		expect(Array.from(mask.bytes)).toEqual([0b10100000, 0b01010000]);
	});

	it("turns colour, CMYK and indexed images into gray", () => {
		const rgb = Uint8Array.from([255, 255, 255, 0, 0, 0, 255, 0, 0, 0, 0, 255]);
		const a = images(
			imagePdf(full, [img("/Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8", rgb)]),
		)[0]!;
		expect(Array.from(a.bytes)).toEqual([255, 0, 77, 29]);
		const cmyk = Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 255]);
		const c = images(
			imagePdf(full, [img("/Width 2 /Height 1 /ColorSpace /DeviceCMYK /BitsPerComponent 8", cmyk)]),
		)[0]!;
		expect(Array.from(c.bytes)).toEqual([255, 0]);
		const idx = Uint8Array.from([0b01000000]); // 4 pixels of 2 bits: 1 0 0 0
		const i = images(
			imagePdf(full, [
				img("/Width 4 /Height 1 /ColorSpace [/Indexed /DeviceRGB 1 <FFFFFF000000>] /BitsPerComponent 2", idx),
			]),
		)[0]!;
		expect(Array.from(i.bytes)).toEqual([0, 255, 255, 255]);
	});

	it("joins strips placed one under the other into one image", () => {
		const strip = (v: number): Obj =>
			img("/Width 3 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8", new Uint8Array(6).fill(v), true);
		const content = "q 600 0 0 400 0 400 cm /Im1 Do Q q 600 0 0 400 0 0 cm /Im2 Do Q";
		const r = images(imagePdf(content, [strip(10), strip(200)]));
		expect(r.length).toBe(1);
		expect(r[0]).toMatchObject({ width: 3, height: 4, box: [0, 0, 600, 800] });
		expect(Array.from(r[0]!.bytes)).toEqual([10, 10, 10, 10, 10, 10, 200, 200, 200, 200, 200, 200]);
	});

	it("puts the 1-bit text layer of a mixed raster page first, the background after it", () => {
		const content = "q 600 0 0 800 0 0 cm /Im1 Do Q q 600 0 0 800 0 0 cm /Im2 Do Q";
		const r = images(
			imagePdf(content, [
				img(
					"/Width 4 /Height 4 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode",
					bin("\xff\xd8 background \xff\xd9"),
				),
				img("/Width 8 /Height 2 /ImageMask true", Uint8Array.from([0xf0, 0x0f])),
			]),
		);
		expect(r.map((x) => [x.role, x.kind])).toEqual([
			["text", "raw"],
			["color", "jpeg"],
		]);
	});

	it("hands out the soft mask and the stencil mask of layered scans as text layers, ink black", () => {
		// a colour foreground whose soft mask is the text (1 = ink), over a blank background
		const smaskPage = makePdf({
			objects: {
				1: "<< /Type /Catalog /Pages 2 0 R >>",
				2: "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
				3: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /XObject << /Bg 7 0 R /Fg 8 0 R >> >> /Contents 4 0 R >>",
				4: { dict: "", data: "q 600 0 0 800 0 0 cm /Bg Do Q q 600 0 0 800 0 0 cm /Fg Do Q" },
				7: img(
					"/Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /JPXDecode",
					"background",
				),
				8: img(
					"/Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /JPXDecode /SMask 9 0 R",
					"ink colour",
				),
				9: img("/Width 8 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 1", Uint8Array.from([0b11000000])),
			},
		});
		const r = images(smaskPage);
		expect(r[0]).toMatchObject({ role: "text", layer: "smask", kind: "raw", bpc: 1 });
		expect(Array.from(r[0]!.bytes)).toEqual([0b00111111]);
		expect(r.slice(1).map((x) => [x.role, x.kind])).toEqual([
			["color", "jpx"],
			["color", "jpx"],
		]);
		// a solid 1-bit fill whose shape is its 1-bit soft mask: the mask comes first, the fill after it
		const fill = images(
			imagePdf(full, [
				img(
					"/Width 8 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 1 /SMask 8 0 R",
					Uint8Array.from([0]),
				),
				img("/Width 8 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 1", Uint8Array.from([0b00001111])),
			]),
		);
		expect(fill.map((x) => [x.role, x.layer ?? ""])).toEqual([
			["text", "smask"],
			["gray", ""],
		]);
		// an 8-bit soft mask is transparency, not a layer
		const alpha = images(
			imagePdf(full, [
				img(
					"/Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask 8 0 R",
					Uint8Array.from([1, 2, 3]),
				),
				img("/Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8", Uint8Array.from([255])),
			]),
		);
		expect(alpha.map((x) => x.role)).toEqual(["color"]);
		// a stencil /Mask: 0 paints
		const maskPage = imagePdf(full, [
			img(
				"/Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /JPXDecode /Mask 8 0 R",
				"ink colour",
			),
			img("/Width 8 /Height 1 /ImageMask true", Uint8Array.from([0b11000000])),
		]);
		const m = images(maskPage);
		expect(m[0]).toMatchObject({ role: "text", layer: "mask", kind: "raw", bpc: 1 });
		expect(Array.from(m[0]!.bytes)).toEqual([0b11000000]);
	});

	it("reads inline images", () => {
		const content = "q 600 0 0 800 0 0 cm BI /W 2 /H 2 /CS /G /BPC 8 ID \x01\x02\x03\x04 EI Q";
		const [a] = images(imagePdf(content, []));
		expect(a).toMatchObject({ kind: "raw", width: 2, height: 2, inline: true });
		expect(Array.from(a!.bytes)).toEqual([1, 2, 3, 4]);
	});

	it("finds images drawn inside a form", () => {
		const form: Obj = {
			dict: "/Type /XObject /Subtype /Form /BBox [0 0 1 1] /Resources << /XObject << /Im9 8 0 R >> >>",
			data: "q 600 0 0 800 0 0 cm /Im9 Do Q",
		};
		const bytes = imagePdf("/Im1 Do", [
			form,
			img("/Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8", bin("\x80")),
		]);
		expect(images(bytes)).toMatchObject([{ kind: "raw", width: 1, height: 1 }]);
	});
});

describe("scan images: what is not handed out", () => {
	it("returns nothing for a text page with a small logo", () => {
		const content = `${lines("A page of text")} q 50 0 0 50 500 700 cm /Im1 Do Q`;
		expect(
			images(imagePdf(content, [img("/Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8", "\x00")])),
		).toEqual([]);
	});

	it("hands out JPEG 2000 bytes as they are, and marks images over the pixel cap", () => {
		const jpx = images(imagePdf(full, [img("/Width 100 /Height 100 /Filter /JPXDecode", "jpx bytes")]))[0]!;
		expect(jpx).toMatchObject({ kind: "jpx", width: 100, height: 100, filter: "JPXDecode" });
		expect(latin1(jpx.bytes)).toBe("jpx bytes");
		const big = images(
			imagePdf(full, [img("/Width 10000 /Height 10000 /ColorSpace /DeviceGray /BitsPerComponent 8", "x")]),
		)[0]!;
		expect(big).toMatchObject({ kind: "none", reason: "limit" });
	});

	it("only describes the images in probe mode", () => {
		const r = images(
			imagePdf(full, [img("/Width 3 /Height 3 /ColorSpace /DeviceGray /BitsPerComponent 8", "abcdefghi")]),
			{
				probe: true,
			},
		);
		expect(r).toMatchObject([{ kind: "none", width: 3, height: 3, info: "bpc 8 DeviceGray", filter: "none" }]);
		expect(r[0]!.bytes.length).toBe(0);
	});
});
