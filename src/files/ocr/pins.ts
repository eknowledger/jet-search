/**
 * The SHA-256 of each OCR pack's manifest, and its size. Written by scripts/packs/build-packs.mjs: a pack
 * whose manifest differs from its pin is refused, and so is any file whose hash differs from its manifest.
 */
export const PACK_PINS: Readonly<Record<string, { manifest: string; manifestBytes: number; bytes: number }>> = {
	scan: {
		manifest: "7c4ccaf2638a499ae7cc85caa3194412fe68bbfb93c458aa9cfe5136a2e65c28",
		manifestBytes: 1163,
		bytes: 2716377,
	},
	photo: {
		manifest: "ccbdb36e113dd7295ffb4c76f4d05712dd0556be0ce0967ee7eadbaf6450de49",
		manifestBytes: 1979,
		bytes: 33157293,
	},
	checker: {
		manifest: "44e8081007c948b67d2efb766c4f9be1fa4196dbbd41fa70068bad50a86bb24a",
		manifestBytes: 484,
		bytes: 1594873,
	},
	"photo-det5": {
		manifest: "76522404a80c24ba63ddbf9b07ab5fa9fe79a324c198b674ee2006a170f5cfb2",
		manifestBytes: 484,
		bytes: 4827002,
	},
	"photo-arabic": {
		manifest: "4069279307689ca8ccd91218edcbfae28c87bc0c9b1e9e6a0603d44595feecff",
		manifestBytes: 761,
		bytes: 8001233,
	},
	"photo-devanagari": {
		manifest: "c4e919d8a06f2b5403b30e79c24a36280c3f594169d6555a8dbaa3ef4cc61762",
		manifestBytes: 769,
		bytes: 7914356,
	},
	"photo-cyrillic": {
		manifest: "6977ea670ef5ff4911133f40eba1fd38f60f9eb17d39c2454b14b20ab83bb224",
		manifestBytes: 765,
		bytes: 7889523,
	},
	"photo-greek": {
		manifest: "5840a7dcb4cce3261d502de9cfdd8164e8f9500b7ba1c0c7fbef204fe1c44893",
		manifestBytes: 758,
		bytes: 7810235,
	},
	"photo-tamil": {
		manifest: "0b8cf8bcff839e542b369b1bfb538422236686cfc228028132e7321664281e60",
		manifestBytes: 759,
		bytes: 7887605,
	},
	"photo-thai": {
		manifest: "472507b66b07f8279025695b6a9a5298d0a84b466da6fbd7ba4af198d2545f61",
		manifestBytes: 757,
		bytes: 7892951,
	},
	"photo-korean": {
		manifest: "b391b21791a236c593debe12b11128e8d01e1868c68fd3cc9b4469b5534f61c5",
		manifestBytes: 766,
		bytes: 8312583,
	},
	"scan-ara": {
		manifest: "7d908088058504ab5f732b2ab40a732602dd01358d5ca6edcc0c7807f4716e8e",
		manifestBytes: 480,
		bytes: 716201,
	},
	"scan-ben": {
		manifest: "07c409cd0261c3ff68cbb523149ed3a120b8bf596a571329ea80a2b9eb3c0b4e",
		manifestBytes: 479,
		bytes: 548774,
	},
	"scan-cat": {
		manifest: "e029d65e11e5631f3346a26cb618c13937f8f0ac31e44fd212dab3fea81355a0",
		manifestBytes: 480,
		bytes: 640460,
	},
	"scan-ces": {
		manifest: "a1b15b9913485ba1977e4695c7b5f55a79cd76a345fa896823db585776e99ab3",
		manifestBytes: 482,
		bytes: 1718419,
	},
	"scan-dan": {
		manifest: "4c2b943d70e3485080cf0207763a52a1e45a856269f5d6a8918c366cfd441f99",
		manifestBytes: 482,
		bytes: 1255745,
	},
	"scan-deu": {
		manifest: "7fc1dfc0160772c6378f73cff5603d2065aae54bc71612b426fcee0d132f70ef",
		manifestBytes: 480,
		bytes: 850571,
	},
	"scan-ell": {
		manifest: "6bd61630ea606e5342863e598037f338e751eb02c62b54c671cedd9e64d5a9ae",
		manifestBytes: 480,
		bytes: 700595,
	},
	"scan-est": {
		manifest: "3ec9e9112568c3e0deba89a846d3e177fecaac63a8902b776bfcc512ff7b46c5",
		manifestBytes: 482,
		bytes: 2009392,
	},
	"scan-fas": {
		manifest: "031220af0f25073b071b080c43e42b4abdae9c71dc3ba52a48bb1dcfafd49b34",
		manifestBytes: 479,
		bytes: 309550,
	},
	"scan-fra": {
		manifest: "e53d3c1a2d881f6e361d2629dc925b36d4e0c3ea04dd831fb3d1a868cf8af8e5",
		manifestBytes: 480,
		bytes: 606319,
	},
	"scan-heb": {
		manifest: "f91ad43e82351c2ee4d26bbc16391792d6c4f853b24e1ed1d3762bc2e73b5f11",
		manifestBytes: 479,
		bytes: 476303,
	},
	"scan-hin": {
		manifest: "2848af9e4011cd1cf70f30f45e9de9e8e67b4a36b38b5e7245fc256a41ec3ee7",
		manifestBytes: 480,
		bytes: 921301,
	},
	"scan-ind": {
		manifest: "98404a7cd2bcc207d1cec55a7d7f64fb066ea7112057a1be3a94adacf9edffc6",
		manifestBytes: 480,
		bytes: 607847,
	},
	"scan-ita": {
		manifest: "be66f197cbb7819b5930be3717e1378fb6056d01e1d90a9891b866975a6b9c30",
		manifestBytes: 482,
		bytes: 1269590,
	},
	"scan-lat": {
		manifest: "aff17c39dee587dcb50f0015e2d1b0db4f63c0aca8c0754be7c88fbf183a3783",
		manifestBytes: 482,
		bytes: 1732445,
	},
	"scan-mal": {
		manifest: "a7ecff413c5d40a7b26659d06f9fd80f5d238a5ab6e5f5e42c6abc7aa3750324",
		manifestBytes: 482,
		bytes: 2146940,
	},
	"scan-mar": {
		manifest: "8d70cd2ca61eae0df61d48666988a91090c47f9b1edca9dbb4a1ca645a7f5ab5",
		manifestBytes: 480,
		bytes: 998058,
	},
	"scan-msa": {
		manifest: "3f2b63463b5b6ffd23340e73e924732bfc61ba47fe4ae07cc4a45a607d73587f",
		manifestBytes: 482,
		bytes: 1181598,
	},
	"scan-nld": {
		manifest: "f6dee8ac706fc3e1754cbb89e6d64769607641d806a1e49c582e868285b7cc70",
		manifestBytes: 482,
		bytes: 2958516,
	},
	"scan-nor": {
		manifest: "aaf448ecba68b48b7da603faa0a0362ac8762d1d38274ff2f15d1570c3910fb0",
		manifestBytes: 482,
		bytes: 2019400,
	},
	"scan-rus": {
		manifest: "3ede756142cb2f41b4659814ba527955a4e4e9d47f71da54bfa8ace1ad8a9600",
		manifestBytes: 482,
		bytes: 1594975,
	},
	"scan-spa": {
		manifest: "a825ba60ccecd216794ccc6a7e49e9a630006a287af6934725cac190caaed7aa",
		manifestBytes: 482,
		bytes: 1126017,
	},
	"scan-swe": {
		manifest: "3e931c41539ffb2988e5bce2de4970f6dff7fc939252aec3fb4fab7f063b9422",
		manifestBytes: 482,
		bytes: 2505819,
	},
	"scan-syr": {
		manifest: "23d59fb04bc3e4652aeba0a67e686baebf7eba3fdd3b20488cd33d6343237b2c",
		manifestBytes: 482,
		bytes: 1616060,
	},
	"scan-tam": {
		manifest: "610813a96a9ef0c0aab37c36d4f34817512567f0e8d4fcd474dc5f623e6e1a3b",
		manifestBytes: 482,
		bytes: 1321478,
	},
	"scan-tha": {
		manifest: "92d55cfbf0496b913d488131356dfcc47d79fac8de7af0eb7ebb6bb683cf746c",
		manifestBytes: 480,
		bytes: 905508,
	},
	"scan-ukr": {
		manifest: "88da96d99b22b0345de10e866a92ae93d546b25bc5862a1c7f128c2e8698f460",
		manifestBytes: 482,
		bytes: 1607088,
	},
	"scan-urd": {
		manifest: "a921201b2b6b7ecf2bae06a9ef84ed6cdd6229b198693097a9b03d97febb012c",
		manifestBytes: 482,
		bytes: 1032086,
	},
	"scan-vie": {
		manifest: "90cf4b41429a52eb9cb668d53c5bdfdc33b2a927032e6fb8f0638d8de72917eb",
		manifestBytes: 479,
		bytes: 422562,
	},
};
