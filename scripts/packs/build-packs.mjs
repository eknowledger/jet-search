#!/usr/bin/env node
// Builds the OCR packs that Jet downloads when "Search text in scans and images" is turned on.
// A pack is a folder of files plus `manifest.json`: every file's SHA-256 and size, and the pack's total.
// The plugin pins each manifest's SHA-256 in its source (src/files/ocr/pins.ts, written by --pins), so
// it checks the manifest, then every file against the manifest, before it runs anything.
//
//   node scripts/packs/build-packs.mjs --deps <dir with node_modules> --ppocr <dir> --ppocr-f16 <dir> --tessdata <dir>
//        --jpx <dir> --out <dir> [--pins src/files/ocr/pins.ts] [--only scan,photo,...]
//   node scripts/packs/build-packs.mjs --list    (each pack's files and their inputs, as JSON; nothing is read)
//
// --deps: a folder where the pinned npm packages are installed (outside this repo):
//         npm i tesseract-wasm@0.11.0 onnxruntime-web@1.31.1
// --ppocr: PP-OCR ONNX models, one folder per model (inference.onnx, dict.txt), as the PaddleOCR names them,
//          after scripts/packs/adapt-models.py (detectors take 8-bit pixels, recognisers give each step's best character,
//          and every model's weights are in det.data or rec.data beside it, which the pack keeps under that name).
// --ppocr-f16: the same models in half precision (adapt-models.py --out-f16), for the `-f16` packs: each PP-OCR
//          pack again, with the same files and the same runtime, its models in float16. The plugin runs them on
//          WebGPU only where the GPU has shader-f16.
// --tessdata: tessdata_fast language files (<lang>.traineddata).
// --jpx: a folder with pdfjs-dist@5.6.205 installed and openjpeg-glue.mjs (pdf.js's OpenJPEG loader, cut from
//        build/pdf.worker.mjs with `export default OpenJPEG` added): the JPEG 2000 decoder for scanned pages.
// Every input file is checked against the SHA-256 pinned below; a different file stops the build.
// Files that shrink by 10% or more are stored gzipped (`<name>.gz`); the manifest says which. tesseract-wasm's
// module is bundled (with this repo's esbuild) into a classic script, so the OCR worker can load it from its bytes;
// in it and in onnxruntime's loader module, `import.meta.url` (a blob: URL there) is replaced by NO_URL.
// The OCR worker changes the runtime's code when it loads it (src/files/ocr/runtime-code.ts); the build makes
// the same changes to the runtime it packs and stops when one does not fit, so such a runtime is never packed.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

/**
 * What `import.meta.url` becomes in code loaded from a blob: a valid base that is never fetched (the engines
 * get their wasm as bytes). A blob: URL cannot be a base, so leaving it would break `new URL(x, base)`.
 */
const NO_URL = "https://invalid.invalid/";

/** Packed files the OCR worker changes when it loads them, and the change (runtime-code.ts) each takes. */
const RUNTIME_CHANGES = { "ort.js": "runtimeScript", "ort-wasm.mjs": "runtimeLoader" };

/** runtime-code.ts, bundled with this repo's esbuild, once. */
let changes = null;
const runtimeChanges = async () => {
	if (changes) return changes;
	const { build } = await import("esbuild");
	const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
	const out = await build({
		entryPoints: [join(root, "src/files/ocr/runtime-code.ts")],
		bundle: true,
		write: false,
		format: "esm",
		platform: "neutral",
		logLevel: "silent",
	});
	changes = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
	return changes;
};

const NPM = { "tesseract-wasm": "0.11.0", "onnxruntime-web": "1.31.1" };

/** SHA-256 of every input, so a rebuild makes the same packs or stops. */
const INPUTS = {
	"npm:tesseract-wasm/dist/tesseract-core.wasm": "3822dc6ee83d507f2bd2f83b97a3dd5dabf3ea71a9836d951602c9054615137e",
	"npm:tesseract-wasm/dist/lib.js": "ed6b39d775484081affa3d21bf491f705673c2a3fd616b2f7bce9020ed8eba13",
	"npm:tesseract-wasm/LICENSE.md": "4b2021f2e93e321ff8bece6f84c221109dd0f72475eaeed37c5929cc5c0a11aa",
	"jpx:openjpeg-glue.mjs": "6109f83bf9c069b5d526d4d610a7b3fdeb377aef2db03bff1dd62f1212b352e8",
	"jpx:node_modules/pdfjs-dist/wasm/openjpeg.wasm":
		"67b8e2b162da472e98cb48d3d32e3e38fff481b9b32ff4818e78bb248af88ab2",
	"jpx:node_modules/pdfjs-dist/wasm/LICENSE_OPENJPEG":
		"a6af136f3e15038a666b61f376612a07d9a4e48cb7c01adbf3e33b3f14ab49b6",
	"jpx:node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_OPENJPEG":
		"717fc62da03292dbb4dd0c8280bd4ce7bb8550dcf31d772bc93455fb50313425",
	"npm:onnxruntime-web/dist/ort.all.min.js": "4f8c9e2241c34eda8515cee38b62ed9eb052c054a1e531591074459c8bd8ff97",
	"npm:onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs":
		"7838b4b2e77d6f1a739cd0de800e7f18a089328b365e6af4d416a88a94fd7fd3",
	"npm:onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm":
		"5ab8361783822d02a57d1e97cf2514bceb451a628f2b29ae0d7b6e618201ff8f",
	"pp:PP-OCRv6_small_det/inference.onnx": "6d44491ee7615fb0090ec985e2f1da98b6393dbf478497ce67b075872556259e",
	"pp:PP-OCRv6_small_det/det.data": "27fe01331e63d3e651427c4465a84ffc87f40a8c5c4b997a8d78a503e9474ff0",
	"pp:PP-OCRv6_small_rec/inference.onnx": "30f51af7ffa076281e1a9e2244868b2b439330e1ecc995fe9c8f790f9013591b",
	"pp:PP-OCRv6_small_rec/rec.data": "808342dcb9bc40f6e270a72283e3a3782de1bb3a3a2473e3d59b997945a43c32",
	"pp:PP-OCRv6_small_rec/dict.txt": "b5f2bfe2bdd9448429e3e82b51c789775d9b42f2403d082b00662eb77e401c5d",
	"pp:PP-OCRv6_tiny_det/inference.onnx": "3d8bf81e1a64c66a29b7c5d36b1ae3700bf5e99037ec9785c5da40c5f5782b5f",
	"pp:PP-OCRv6_tiny_det/det.data": "2d10204b798fd284d0a5027387564ebf68635b7f0b27ba3805e1ac55de665bb7",
	"pp:PP-OCRv5_mobile_det/inference.onnx": "77569a93c0a5cffe016ac5523db5a713d812f659a933bdefdb0feb55c1512719",
	"pp:PP-OCRv5_mobile_det/det.data": "16354bbfe11d12ef314ea89ed7d1c534a00dd584a1af59a14f4673817c97fc60",
	"pp:arabic_PP-OCRv5_mobile_rec/inference.onnx": "3229adb12445e077e1834fbb1b05758ade9d832476ee6fc9e62f84a91f31892a",
	"pp:arabic_PP-OCRv5_mobile_rec/rec.data": "06efb0e971714c67dbbb1b16682dd076de9c3f65c0d11d1440e7c10e5a47578d",
	"pp:arabic_PP-OCRv5_mobile_rec/dict.txt": "7f92f7dbb9b75a4787a83bfb4f6d14a8ab515525130c9d40a9036f61cf6999e9",
	"pp:devanagari_PP-OCRv5_mobile_rec/inference.onnx":
		"b9d409aa4e861a93fc0a168f1b779bcd6ac6f49899ce647fe202b5e072491594",
	"pp:devanagari_PP-OCRv5_mobile_rec/rec.data": "130f98a8c32f7d4235959cfc1114159e520582fa5e6a2e5aff12ae57226ca21f",
	"pp:devanagari_PP-OCRv5_mobile_rec/dict.txt": "09c7440bfc5477e5c41052304b6b185aff8c4a5e8b2b4c23c1c706f6fe1ee9fc",
	"pp:eslav_PP-OCRv5_mobile_rec/inference.onnx": "0c761d1d643f4ba9a39faa5baa784c47c1f059a6cf2173479b950042d1289c9f",
	"pp:eslav_PP-OCRv5_mobile_rec/rec.data": "274fd686c794d6413aab53ad7e59b452b2dd7b69877f4542d735f4fdfccc528c",
	"pp:eslav_PP-OCRv5_mobile_rec/dict.txt": "3e95f1581557162870cacdba5af91a4c6be2890710d395b0c3c7578e7ee5e6eb",
	"pp:el_PP-OCRv5_mobile_rec/inference.onnx": "40ed767c283d8bbe0dcfe94482e084e90902374fbd011cf4d728056488f9a3e4",
	"pp:el_PP-OCRv5_mobile_rec/rec.data": "6b2c83f8f7f43b49e880b247198070bfe63ea32908a9ba7e9dbd0b02dcffc663",
	"pp:el_PP-OCRv5_mobile_rec/dict.txt": "31defc62c0c3ad3674a82da6192226a2ba98ef4ff014a7045cb88d59f9c3de31",
	"pp:ta_PP-OCRv5_mobile_rec/inference.onnx": "d21503190f68dcaec12b072c1c573a7e80029b354bebd73a2ae741a8a44ac1d4",
	"pp:ta_PP-OCRv5_mobile_rec/rec.data": "b79728d6b82e9cd3081652cc615bd4c7cc00034a4043f934fec85821d1fd8f4f",
	"pp:ta_PP-OCRv5_mobile_rec/dict.txt": "85b541352ae18dc6ba6d47152d8bf8adff6b0266e605d2eef2990c1bf466117b",
	"pp:th_PP-OCRv5_mobile_rec/inference.onnx": "390e155719db238d3b0689c99542fa150102ae5fde9d82c5c25eaceb4148b8ef",
	"pp:th_PP-OCRv5_mobile_rec/rec.data": "38f8f4428fc1ac3dd0f784cac8d54693d5bed62ef41eb16a872701a95120421e",
	"pp:th_PP-OCRv5_mobile_rec/dict.txt": "57f5406f94bb6688fb7077f7be65f08bbd71cecf48c01ea26c522cb5c4836b7a",
	"pp:korean_PP-OCRv5_mobile_rec/inference.onnx": "1b53b3f26b74f96b0d428808035aae39e21bccb5ed66bcbcab21c2f89b5c0a8e",
	"pp:korean_PP-OCRv5_mobile_rec/rec.data": "003c2863520ba4a8a8b226b1b444ac6c60094570a5882cb00a75e09269f6a19b",
	"pp:korean_PP-OCRv5_mobile_rec/dict.txt": "a88071c68c01707489baa79ebe0405b7beb5cca229f4fc94cc3ef992328802d7",
	"pp16:PP-OCRv5_mobile_det/det.data": "f7d0c15fcc29e6736a8978e8eef4d982d71a1df0ee9dbaf9a7c50bef321ab8d9",
	"pp16:PP-OCRv5_mobile_det/inference.onnx": "28521ecf87bd13fc0e101cf54c4962433dfb1c8df6b82bae4d0cf4d0333a80ef",
	"pp16:PP-OCRv6_small_det/det.data": "e438841376005a4e55ac4939bc843c6f5905ad4256e39712dbdddb25f6e44166",
	"pp16:PP-OCRv6_small_det/inference.onnx": "a16c10585aa5904d1cc98db67c4bedef3d886b1d4dc49efa1a62d81326d40e25",
	"pp16:PP-OCRv6_small_rec/inference.onnx": "80afc610702eb09ce3fccd136210779fb5cd01b0bb8e3e038876fed7c79a46e9",
	"pp16:PP-OCRv6_small_rec/rec.data": "42e997acd0ee51803805b7de3b833df82acefac98cea243cc3af57a15938bee5",
	"pp16:PP-OCRv6_tiny_det/det.data": "8616037cbec262bee6b2b4336c10387e33476e80075e9446010981560aaa1dce",
	"pp16:PP-OCRv6_tiny_det/inference.onnx": "676231dbde7a34ea5a901c9fcd842aee5f07ae6d3014897df627c3f9a3509522",
	"pp16:arabic_PP-OCRv5_mobile_rec/inference.onnx":
		"1aba20b2d908f1f0deccedab19b035d9922c01a439ccd2fcf8a4eb584ab4d47d",
	"pp16:arabic_PP-OCRv5_mobile_rec/rec.data": "6a4530d0d825538bc55d5cbc9394dd38abf3ef14c2996293350d45951caca132",
	"pp16:devanagari_PP-OCRv5_mobile_rec/inference.onnx":
		"3c071f8d2087e845fb4643b94ae6a31a660c2b6c4c62f7d82bdd11b59b8cb312",
	"pp16:devanagari_PP-OCRv5_mobile_rec/rec.data": "e6f85e0ac208215849ab95aa30cf654ccda030801e530308f848858307ae6498",
	"pp16:el_PP-OCRv5_mobile_rec/inference.onnx": "6f3345b34247656436c948149c6df7fe6cac3ba77ac16c0074d5a7274caca2a8",
	"pp16:el_PP-OCRv5_mobile_rec/rec.data": "aa3a67af606b2923099e84165a777dc9bf643af1a3959447a5d2ab436b15c680",
	"pp16:eslav_PP-OCRv5_mobile_rec/inference.onnx": "4d7c8eb8094b0eadf76138f07c97976ea8af339d7d73534844aa680cd584539c",
	"pp16:eslav_PP-OCRv5_mobile_rec/rec.data": "48532180c8cf0503f50eae745cffb2c8450a912caa19c4ef02ec218ee8167834",
	"pp16:korean_PP-OCRv5_mobile_rec/inference.onnx":
		"59777772490d6fbf3122b48e89bd23549e6fb2b4a290e3b422eb52877b85d64a",
	"pp16:korean_PP-OCRv5_mobile_rec/rec.data": "75a693a599fd58ff05a6962146b5e351bd2564b53267ed213dc595a0c2d59141",
	"pp16:ta_PP-OCRv5_mobile_rec/inference.onnx": "cd80f757b6089009766d4fcde45d008c98090665d1146131ee73565cc4cdc688",
	"pp16:ta_PP-OCRv5_mobile_rec/rec.data": "3c03f5fc05e6172fa316d88a089bf3683e909989ebd0fef8ee164655e6ec8f3a",
	"pp16:th_PP-OCRv5_mobile_rec/inference.onnx": "74da5c4d871b67bd01beb11e331ed81a39924d74f193ed1fe61e1be1d996cf34",
	"pp16:th_PP-OCRv5_mobile_rec/rec.data": "ed301a3f31f7e49a78ed8f9e50216d9e1cbcd205c8a64895d45214eb4084c405",
};

/** tessdata_fast languages with a pack of their own (English is in the scan pack). Chinese, Japanese and Korean scans go to PP-OCR. */
const TESS = {
	ara: "e3206d3dc87fd50c24a0fb9f01838615911d25168f4e64415244b67d2bb3e729",
	ben: "31163084c279aaebd376216f0c3d5c17ad4b5fee8db49dae79c20000b5de5964",
	cat: "250db73cd5b380d2798581295dc12f20d0828cdb335a65d833d12dfdbf57117d",
	ces: "934bcaf97ef3348413263331131c9fa7f55f30db333c711929c124fb635f7e1b",
	dan: "acb1fd074487a31d1294fcdfd7d7c673467ffd8aeacb2ccd61ebcbf04eb4e2fa",
	deu: "19d219bbb6672c869d20a9636c6816a81eb9a71796cb93ebe0cb1530e2cdb22d",
	ell: "4fba8a0b461038d51f1c20d043d4f2ac38c4e778f1b90830847f7bd8fa3ba726",
	eng: "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2",
	est: "515d4a773682b286369511e83fe412bcff16a92a886f99c761c1d760a7e30456",
	fas: "db1c0a91208aff00d3cf1ed2c1d23f76419afd5f024688b4f71adc3f2ce4a505",
	fra: "ced037562e8c80c13122dece28dd477d399af80911a28791a66a63ac1e3445ca",
	heb: "11f9e43ab227f786352a50f75c94c2e9906f1baba86d93276da19da7ce0904db",
	hin: "4c73ffc59d497c186b19d1e90f5d721d678ea6b2e277b719bee4e2af12271825",
	ind: "69786901da87ab8766c1ea7fbb10b28f2110c14da3f6c8f2735df131fba95d88",
	ita: "b8f89e1e785118dac4d51ae042c029a64edb5c3ee42ef73027a6d412748d8827",
	lat: "3859d8ba60404f4b79830622625bbc76fb4ee2808eac1ad360ffa77f0a533328",
	mal: "bd05cbf1b197e7810d2903419aedb06f9ef77bfedf50b358673c1d18d707cdb4",
	mar: "0ba3f2d116972e72fe9e176bc84c38e81dfb6670f4ed1f7f6c8e16a27da7cb61",
	msa: "e41a3e5febfec50c90371eb1cbb17a48b10cad387900e3420b1f134c1b766cba",
	nld: "ced0e5e046a84c908a6aa7accbef9a232c4a5d9a8276691b81c6ee64d02963f6",
	nor: "0451eb4f8049ae78196806bf878a389a2f40f1386fe038568cf4441226ba6ef2",
	rus: "e16e5e036cce1d9ec2b00063cf8b54472625b9e14d893a169e2b0dedeb4df225",
	spa: "6f2e04d02774a18f01bed44b1111f2cd7f3ba7ac9dc4373cd3f898a40ea6b464",
	swe: "f7304988d41f833efebcc2d529df54b1903ecebbc3da1faabd19a0fddd4fe586",
	syr: "7435b43466da8343619bdc43c4da8dc8581f21aab3337fa1bd22ed8a8c10af04",
	tam: "d02fbec24be4b07e32e80d0ccfc3b6b67a3c5d61c9d0a7c8532677990912c6ec",
	tha: "294227cc2d1292b0acb28d61d4115c88252b96d466ca90b417cf4cf0c67bf07c",
	ukr: "d59e53e2bded32f4445f124b4b00240fcac7e8044c003ab822ccb94f0b3db59b",
	urd: "62e8250ce2a994106e313a82e26a516a39e2cf159d0ce3c5b5008387fd0d555f",
	vie: "79df64caf7bcfb2a27df5042ecb6121e196eada34da774956995747636d5bfa1",
};

/** PP-OCR v5-mobile recognisers for the scripts the v6 models do not read. */
const PP5 = {
	arabic: "arabic",
	devanagari: "devanagari",
	cyrillic: "eslav",
	greek: "el",
	tamil: "ta",
	thai: "th",
	korean: "korean",
};

const LICENCES = {
	tesseract: "Tesseract (tesseract-wasm 0.11.0, BSD-2-Clause wrapper; Tesseract engine Apache-2.0)",
	tessdata: "tessdata_fast (Apache-2.0)",
	ort: "onnxruntime-web 1.31.1 (MIT)",
	ppocr: "PaddleOCR PP-OCR models (Apache-2.0)",
	openjpeg: "OpenJPEG (BSD-2-Clause) as built by pdf.js 5.6.205 (Mozilla wrapper, BSD-style)",
};

/** A model or its weights: what the half-precision packs take from --ppocr-f16. */
const MODEL_FILE = /\.(onnx|data)$/;

/** The packs: id -> files (name in the pack -> input), and what they hold. */
const packs = () => {
	const out = {
		scan: {
			about: "Scanned PDF pages: Tesseract (one thread) and English",
			sources: [LICENCES.tesseract, LICENCES.tessdata, LICENCES.openjpeg],
			files: {
				// bundled as a classic script that sets self.tesseractWasm (the OCR worker loads it with importScripts)
				"tesseract.js": "iife:tesseractWasm:npm:tesseract-wasm/dist/lib.js",
				"tesseract-core.wasm": "npm:tesseract-wasm/dist/tesseract-core.wasm",
				"eng.traineddata": "tess:eng",
				// JPEG 2000 page images (scanned PDFs): pdf.js's OpenJPEG build and its loader, as a classic script
				"openjpeg.js": "iife:OpenJPEGModule:jpx:openjpeg-glue.mjs",
				"openjpeg.wasm": "jpx:node_modules/pdfjs-dist/wasm/openjpeg.wasm",
				"LICENSE_TESSERACT_WASM.txt": "npm:tesseract-wasm/LICENSE.md",
				"LICENSE_OPENJPEG.txt": "jpx:node_modules/pdfjs-dist/wasm/LICENSE_OPENJPEG",
				"LICENSE_PDFJS_OPENJPEG.txt": "jpx:node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_OPENJPEG",
			},
		},
		photo: {
			about: "Images and Chinese/Japanese scans: PP-OCR v6-small (Latin, Chinese, Japanese) and its runtime",
			sources: [LICENCES.ort, LICENCES.ppocr],
			files: {
				"ort.js": "npm:onnxruntime-web/dist/ort.all.min.js",
				"ort-wasm.mjs": "nourl:npm:onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs",
				"ort-wasm.wasm": "npm:onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm",
				"det.onnx": "pp:PP-OCRv6_small_det/inference.onnx",
				"det.data": "pp:PP-OCRv6_small_det/det.data",
				"rec.onnx": "pp:PP-OCRv6_small_rec/inference.onnx",
				"rec.data": "pp:PP-OCRv6_small_rec/rec.data",
				"dict.txt": "pp:PP-OCRv6_small_rec/dict.txt",
			},
		},
		checker: {
			about: "Is there text in this picture: the PP-OCR v6-tiny detector",
			sources: [LICENCES.ppocr],
			files: { "det.onnx": "pp:PP-OCRv6_tiny_det/inference.onnx", "det.data": "pp:PP-OCRv6_tiny_det/det.data" },
		},
		"photo-det5": {
			about: "The PP-OCR v5-mobile detector, shared by the script packs",
			sources: [LICENCES.ppocr],
			files: {
				"det.onnx": "pp:PP-OCRv5_mobile_det/inference.onnx",
				"det.data": "pp:PP-OCRv5_mobile_det/det.data",
			},
		},
	};
	for (const [script, name] of Object.entries(PP5))
		out[`photo-${script}`] = {
			about: `Images in ${script} script: a PP-OCR v5-mobile recogniser`,
			sources: [LICENCES.ppocr],
			files: {
				"rec.onnx": `pp:${name}_PP-OCRv5_mobile_rec/inference.onnx`,
				"rec.data": `pp:${name}_PP-OCRv5_mobile_rec/rec.data`,
				"dict.txt": `pp:${name}_PP-OCRv5_mobile_rec/dict.txt`,
			},
		};
	// The half-precision set: every PP-OCR pack again as `<id>-f16`, its models (and their weights) in float16.
	for (const id of Object.keys(out).filter((id) => id !== "scan")) {
		const def = out[id];
		out[`${id}-f16`] = {
			...def,
			about: `${def.about}, in half precision (float16), for GPUs with shader-f16`,
			files: Object.fromEntries(
				Object.entries(def.files).map(([name, input]) => [
					name,
					MODEL_FILE.test(name) ? input.replace(/^pp:/, "pp16:") : input,
				]),
			),
		};
	}
	for (const lang of Object.keys(TESS)) {
		if (lang === "eng") continue;
		out[`scan-${lang}`] = {
			about: `Scanned pages in ${lang}: a tessdata_fast language file`,
			sources: [LICENCES.tessdata],
			files: { [`${lang}.traineddata`]: `tess:${lang}` },
		};
	}
	return out;
};

// ---- arguments
const argv = process.argv.slice(2);
if (argv.includes("--list")) {
	const list = Object.fromEntries(Object.entries(packs()).map(([id, p]) => [id, { about: p.about, files: p.files }]));
	// Written to a pipe, stdout is asynchronous on macOS: exit only once the list is out, or it can be cut short.
	await new Promise((done) => process.stdout.write(`${JSON.stringify(list, null, "\t")}\n`, done));
	process.exit(0);
}
const arg = (name) => {
	const i = argv.indexOf(`--${name}`);
	return i < 0 ? undefined : argv[i + 1];
};
const deps = arg("deps");
const ppDir = arg("ppocr");
const pp16Dir = arg("ppocr-f16");
const tessDir = arg("tessdata");
const outDir = arg("out");
const jpxDir = arg("jpx");
const pinsFile = arg("pins");
const only = arg("only")?.split(",");
if (!deps || !ppDir || !tessDir || !outDir) {
	console.error(
		"usage: build-packs.mjs --deps <dir> --ppocr <dir> --ppocr-f16 <dir> --tessdata <dir> --jpx <dir> --out <dir> [--pins file] [--only a,b]",
	);
	process.exit(2);
}

const sha = (b) => createHash("sha256").update(b).digest("hex");
for (const [name, version] of Object.entries(NPM)) {
	const pkg = JSON.parse(readFileSync(join(deps, "node_modules", name, "package.json"), "utf8"));
	if (pkg.version !== version) throw new Error(`${name} is ${pkg.version}, the packs pin ${version}`);
}
const read = async (input) => {
	if (input.startsWith("iife:")) {
		const [, globalName, inner] = input.match(/^iife:(\w+):(.*)$/s);
		const { transform } = await import("esbuild");
		const src = (await read(inner)).toString("utf8").replaceAll("import.meta.url", JSON.stringify(NO_URL));
		const out = await transform(src, {
			format: "iife",
			globalName,
			target: "es2020",
			minify: true,
			legalComments: "inline",
		});
		return Buffer.from(out.code);
	}
	if (input.startsWith("nourl:")) {
		const src = (await read(input.slice("nourl:".length))).toString("utf8");
		return Buffer.from(src.replaceAll("import.meta.url", JSON.stringify(NO_URL)));
	}
	const [kind, rest] = input.split(/:(.*)/s);
	let file, pin;
	if (kind === "npm") {
		file = join(deps, "node_modules", rest);
		pin = INPUTS[input];
	} else if (kind === "jpx") {
		if (!jpxDir) throw new Error("--jpx is needed for the JPEG 2000 decoder");
		file = join(jpxDir, rest);
		pin = INPUTS[input];
	} else if (kind === "pp") {
		file = join(ppDir, rest);
		pin = INPUTS[input];
	} else if (kind === "pp16") {
		if (!pp16Dir) throw new Error("--ppocr-f16 is needed for the half-precision packs");
		file = join(pp16Dir, rest);
		pin = INPUTS[input];
	} else {
		file = join(tessDir, `${rest}.traineddata`);
		pin = TESS[rest];
	}
	const bytes = readFileSync(file);
	if (!pin || sha(bytes) !== pin) throw new Error(`${input}: SHA-256 differs from the pinned one`);
	return bytes;
};

const all = packs();
const ids = only ?? Object.keys(all);
const pins = {};
for (const id of ids) {
	const def = all[id];
	if (!def) throw new Error(`no pack ${id}`);
	const dir = join(outDir, id);
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	const files = [];
	for (const [name, input] of Object.entries(def.files)) {
		const raw = await read(input);
		if (RUNTIME_CHANGES[name]) {
			const change = (await runtimeChanges())[RUNTIME_CHANGES[name]];
			if (typeof change !== "function") throw new Error(`runtime-code.ts has no ${RUNTIME_CHANGES[name]}`);
			try {
				change(raw.toString("utf8"));
			} catch (e) {
				throw new Error(`${id}/${name}: the OCR worker's changes to the runtime do not fit it (${e.message})`);
			}
		}
		const gz = gzipSync(raw, { level: 9 });
		const zipped = gz.length <= raw.length * 0.9;
		const stored = zipped ? gz : raw;
		const path = zipped ? `${name}.gz` : name;
		writeFileSync(join(dir, path), stored);
		files.push({
			name,
			path,
			bytes: stored.length,
			sha256: sha(stored),
			gzip: zipped,
			rawBytes: raw.length,
			rawSha256: sha(raw),
		});
	}
	const manifest = {
		id,
		format: 1,
		about: def.about,
		sources: def.sources,
		files,
		bytes: files.reduce((s, f) => s + f.bytes, 0),
	};
	const text = `${JSON.stringify(manifest, null, "\t")}\n`;
	writeFileSync(join(dir, "manifest.json"), text);
	const mbytes = Buffer.byteLength(text);
	pins[id] = { manifest: sha(Buffer.from(text)), manifestBytes: mbytes, bytes: manifest.bytes + mbytes };
	console.log(
		`${id.padEnd(14)} ${(pins[id].bytes / 1e6).toFixed(2).padStart(7)} MB  ${files.map((f) => f.path).join(", ")}`,
	);
}
writeFileSync(join(outDir, "pins.json"), `${JSON.stringify(pins, null, "\t")}\n`);
if (pinsFile) {
	const body = Object.entries(pins)
		.map(
			([id, p]) =>
				`\t${JSON.stringify(id)}: { manifest: ${JSON.stringify(p.manifest)}, manifestBytes: ${p.manifestBytes}, bytes: ${p.bytes} },`,
		)
		.join("\n");
	writeFileSync(
		pinsFile,
		`/**\n * The SHA-256 of each OCR pack's manifest, and its size. Written by scripts/packs/build-packs.mjs: a pack\n * whose manifest differs from its pin is refused, and so is any file whose hash differs from its manifest.\n */\nexport const PACK_PINS: Readonly<Record<string, { manifest: string; manifestBytes: number; bytes: number }>> = {\n${body}\n};\n`,
	);
}
const total = Object.values(pins).reduce((s, p) => s + p.bytes, 0);
console.log(`${ids.length} packs, ${(total / 1e6).toFixed(1)} MB in all`);
