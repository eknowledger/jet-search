/**
 * Builds tiny PDFs for the tests from strings: objects, streams (optionally Flate compressed), a cross-reference table
 * or none (the reader then rebuilds it), and the standard security handler with an empty user password (RC4 40 and
 * 128 bit, AES-128, AES-256 revision 6). The encryption side is written independently from the reader, on node:crypto.
 */
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";

const enc = new TextEncoder();

export type Obj = string | { dict: string; data: Uint8Array | string; flate?: boolean };

export type Security =
	| { kind: "rc4-40" }
	| { kind: "rc4-128" }
	| { kind: "aes-128" }
	| { kind: "aes-256" }
	/** A user password is set: the reader must not open the file. */
	| { kind: "rc4-128-password" };

export type PdfInput = {
	objects: Record<number, Obj>;
	/** Extra trailer entries, for example "/Info 9 0 R". */
	trailer?: string;
	/** Write a cross-reference table (default true). */
	xref?: boolean;
	security?: Security;
};

const concat = (parts: Uint8Array[]): Uint8Array => {
	let n = 0;
	for (const p of parts) n += p.length;
	const out = new Uint8Array(n);
	let q = 0;
	for (const p of parts) {
		out.set(p, q);
		q += p.length;
	}
	return out;
};

const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const md5 = (...parts: Uint8Array[]): Uint8Array => {
	const h = createHash("md5");
	for (const p of parts) h.update(p);
	return new Uint8Array(h.digest());
};

const rc4 = (key: Uint8Array, data: Uint8Array): Uint8Array => {
	const s = Array.from({ length: 256 }, (_, i) => i);
	let j = 0;
	for (let i = 0; i < 256; i++) {
		j = (j + s[i]! + key[i % key.length]!) & 255;
		[s[i], s[j]] = [s[j]!, s[i]!];
	}
	const out = new Uint8Array(data.length);
	let i = 0;
	j = 0;
	for (let k = 0; k < data.length; k++) {
		i = (i + 1) & 255;
		j = (j + s[i]!) & 255;
		[s[i], s[j]] = [s[j]!, s[i]!];
		out[k] = data[k]! ^ s[(s[i]! + s[j]!) & 255]!;
	}
	return out;
};

const PAD = Uint8Array.from([
	0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00,
	0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

/** The PDF 2.0 hash (revision 6), written from the standard on node:crypto. */
const hash6 = (pw: Uint8Array, salt: Uint8Array, udata: Uint8Array): Uint8Array => {
	let k = new Uint8Array(
		createHash("sha256")
			.update(concat([pw, salt, udata]))
			.digest(),
	);
	let i = 0;
	let e = new Uint8Array(0);
	while (i < 64 || e[e.length - 1]! > i - 32) {
		const k1 = concat([pw, k, udata]);
		const rep = concat(Array.from({ length: 64 }, () => k1));
		const c = createCipheriv("aes-128-cbc", k.subarray(0, 16), k.subarray(16, 32));
		c.setAutoPadding(false);
		e = new Uint8Array(Buffer.concat([c.update(rep), c.final()]));
		let sum = 0;
		for (let j = 0; j < 16; j++) sum += e[j]!;
		const alg = ["sha256", "sha384", "sha512"][sum % 3]!;
		k = new Uint8Array(createHash(alg).update(e).digest());
		i++;
	}
	return k.subarray(0, 32);
};

type Crypt = { encryptDict: string; id: Uint8Array; objKey: (n: number) => (b: Uint8Array) => Uint8Array };

const aesCbc = (key: Uint8Array, data: Uint8Array): Uint8Array => {
	const iv = new Uint8Array(randomBytes(16));
	const c = createCipheriv(key.length === 32 ? "aes-256-cbc" : "aes-128-cbc", key, iv);
	return concat([iv, new Uint8Array(Buffer.concat([c.update(data), c.final()]))]);
};

const makeCrypt = (sec: Security): Crypt => {
	const id = new Uint8Array(randomBytes(16));
	if (sec.kind === "aes-256") {
		const fileKey = new Uint8Array(randomBytes(32));
		const vs = new Uint8Array(randomBytes(8)),
			ks = new Uint8Array(randomBytes(8));
		const empty = new Uint8Array(0);
		const U = concat([hash6(empty, vs, empty), vs, ks]);
		const c = createCipheriv("aes-256-cbc", hash6(empty, ks, empty), new Uint8Array(16));
		c.setAutoPadding(false);
		const UE = new Uint8Array(Buffer.concat([c.update(fileKey), c.final()]));
		const O = new Uint8Array(randomBytes(48)),
			OE = new Uint8Array(randomBytes(32)),
			Perms = new Uint8Array(randomBytes(16));
		return {
			id,
			encryptDict: `<< /Filter /Standard /V 5 /R 6 /Length 256 /P -4 /O <${hex(O)}> /U <${hex(U)}> /OE <${hex(OE)}> /UE <${hex(UE)}> /Perms <${hex(Perms)}> /CF << /StdCF << /CFM /AESV3 /AuthEvent /DocOpen /Length 32 >> >> /StmF /StdCF /StrF /StdCF >>`,
			objKey: () => (b) => aesCbc(fileKey, b),
		};
	}
	const R = sec.kind === "rc4-40" ? 2 : sec.kind === "aes-128" ? 4 : 3;
	const keyLen = sec.kind === "rc4-40" ? 5 : 16;
	const O = new Uint8Array(randomBytes(32));
	const P = -4;
	const pBytes = Uint8Array.from([P & 255, (P >> 8) & 255, (P >> 16) & 255, (P >> 24) & 255]);
	let h = md5(PAD, O, pBytes, id);
	if (R >= 3) for (let i = 0; i < 50; i++) h = md5(h.subarray(0, keyLen));
	const key = h.subarray(0, keyLen);
	let U: Uint8Array;
	if (R === 2) U = rc4(key, PAD);
	else {
		let x = rc4(key, md5(PAD, id));
		for (let i = 1; i <= 19; i++)
			x = rc4(
				key.map((v) => v ^ i),
				x,
			);
		U = concat([x, new Uint8Array(16)]);
	}
	// a set user password: U no longer matches the empty one
	if (sec.kind === "rc4-128-password") U = new Uint8Array(randomBytes(32));
	const aes = sec.kind === "aes-128";
	const filter =
		R === 4
			? `/V 4 /R 4 /Length 128 /CF << /StdCF << /CFM /AESV2 /AuthEvent /DocOpen /Length 16 >> >> /StmF /StdCF /StrF /StdCF`
			: `/V ${R === 2 ? 1 : 2} /R ${R} /Length ${keyLen * 8}`;
	return {
		id,
		encryptDict: `<< /Filter /Standard ${filter} /P ${P} /O <${hex(O)}> /U <${hex(U)}> >>`,
		objKey: (n) => {
			const ok = md5(
				key,
				Uint8Array.from([n & 255, (n >> 8) & 255, (n >> 16) & 255, 0, 0]),
				aes ? Uint8Array.from([0x73, 0x41, 0x6c, 0x54]) : new Uint8Array(0),
			).subarray(0, Math.min(keyLen + 5, 16));
			return (b) => (aes ? aesCbc(ok, b) : rc4(ok, b));
		},
	};
};

/** `{{s:text}}` in a dictionary becomes a hex string, encrypted for its object when the file is encrypted. */
const strings = (src: string, crypt: ((b: Uint8Array) => Uint8Array) | null): string =>
	src.replace(/\{\{s:([^}]*)\}\}/g, (_, t: string) => {
		const b = enc.encode(t);
		return `<${hex(crypt ? crypt(b) : b)}>`;
	});

export const makePdf = (input: PdfInput): Uint8Array => {
	const crypt = input.security ? makeCrypt(input.security) : null;
	const objects: Record<number, Obj> = { ...input.objects };
	let encNum = 0;
	if (crypt) {
		encNum = Math.max(...Object.keys(objects).map(Number)) + 1;
		objects[encNum] = crypt.encryptDict;
	}
	const parts: Uint8Array[] = [enc.encode("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")];
	let pos = parts[0]!.length;
	const offsets: [number, number][] = [];
	for (const [k, o] of Object.entries(objects)) {
		const num = Number(k);
		const ck = crypt && num !== encNum ? crypt.objKey(num) : null;
		offsets.push([num, pos]);
		let chunk: Uint8Array;
		if (typeof o === "string") chunk = enc.encode(`${num} 0 obj\n${strings(o, ck)}\nendobj\n`);
		else {
			let data = typeof o.data === "string" ? enc.encode(o.data) : o.data;
			if (o.flate) data = new Uint8Array(deflateSync(data));
			if (ck) data = ck(data);
			const filter = o.flate ? " /Filter /FlateDecode" : "";
			chunk = concat([
				enc.encode(`${num} 0 obj\n<< ${strings(o.dict, ck)}${filter} /Length ${data.length} >>\nstream\n`),
				data,
				enc.encode("\nendstream\nendobj\n"),
			]);
		}
		parts.push(chunk);
		pos += chunk.length;
	}
	const extra =
		(input.trailer ?? "") + (crypt ? ` /Encrypt ${encNum} 0 R /ID [<${hex(crypt.id)}> <${hex(crypt.id)}>]` : "");
	const size = Math.max(...offsets.map((x) => x[0])) + 1;
	if (input.xref === false) parts.push(enc.encode(`trailer\n<< /Root 1 0 R${extra} >>\n%%EOF\n`));
	else {
		const at = new Map(offsets);
		let x = `xref\n0 ${size}\n0000000000 65535 f \n`;
		for (let n = 1; n < size; n++) {
			const o = at.get(n);
			x += o === undefined ? "0000000000 00000 f \n" : `${String(o).padStart(10, "0")} 00000 n \n`;
		}
		x += `trailer\n<< /Size ${size} /Root 1 0 R${extra} >>\nstartxref\n${pos}\n%%EOF\n`;
		parts.push(enc.encode(x));
	}
	return concat(parts);
};

/** Catalog, page tree and one Helvetica font (object 6); pages are objects 10, 12, 14 … with contents 11, 13, 15 … */
export const textPdf = (pages: string[], opts: Omit<PdfInput, "objects"> & { objects?: Record<number, Obj> } = {}) => {
	const objects: Record<number, Obj> = {
		1: "<< /Type /Catalog /Pages 2 0 R >>",
		2: `<< /Type /Pages /Kids [${pages.map((_, i) => `${10 + 2 * i} 0 R`).join(" ")}] /Count ${pages.length} >>`,
		6: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
	};
	pages.forEach((content, i) => {
		objects[10 + 2 * i] =
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents ${11 + 2 * i} 0 R >>`;
		objects[11 + 2 * i] = { dict: "", data: content };
	});
	return makePdf({ ...opts, objects: { ...objects, ...opts.objects } });
};

/** A content stream that shows each string on its own line. */
export const lines = (...texts: string[]): string =>
	`BT /F1 12 Tf 72 720 Td ${texts.map((t, i) => `${i ? "0 -16 Td " : ""}(${t}) Tj`).join(" ")} ET`;
