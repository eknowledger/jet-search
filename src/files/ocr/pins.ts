/**
 * The SHA-256 of each OCR pack's manifest, and its size. Written by scripts/packs/build-packs.mjs: a pack
 * whose manifest differs from its pin is refused, and so is any file whose hash differs from its manifest.
 */
export const PACK_PINS: Readonly<Record<string, { manifest: string; manifestBytes: number; bytes: number }>> = {
	scan: {
		manifest: "5ab15a5f19918e00e5c5604ec32dd5728a04193c930902d6c8f3ca8c3784b4f7",
		manifestBytes: 2751,
		bytes: 2805827,
	},
	photo: {
		manifest: "fc0af4fcd72ba51a7cb2bc29ad3549da5984b7aa4bdfbfc0669052f3c18e8e8e",
		manifestBytes: 2540,
		bytes: 33153577,
	},
	checker: {
		manifest: "1ee83d597e45f5321187517ec1213a836176b21f8b79bd3046c72ae995eb47fe",
		manifestBytes: 762,
		bytes: 1721871,
	},
	"photo-det5": {
		manifest: "1b71f3687d0818302c9afa950a946e13f724dcb16b6972a0883e280a152f6077",
		manifestBytes: 765,
		bytes: 4700667,
	},
	"photo-arabic": {
		manifest: "9e1bb5562f3d8fda1ed35187c4c43e5c810711ec7ca7b86593880059e4727dee",
		manifestBytes: 1042,
		bytes: 7931359,
	},
	"photo-devanagari": {
		manifest: "eb59111cc4a7b56a92de30c9f9ee49658c50991d4468eafd71d2ba9eb307fd1f",
		manifestBytes: 1050,
		bytes: 7844430,
	},
	"photo-cyrillic": {
		manifest: "097d85fcc317e4bc169c772de6e5821448dc157fa4a50c610ff5ce9c0c6e4792",
		manifestBytes: 1046,
		bytes: 7819649,
	},
	"photo-greek": {
		manifest: "aa2ef2b650b59e3e9ea7c0cb18a7d6c4e826392f67dd3b435ceed34f20c26b7a",
		manifestBytes: 1039,
		bytes: 7740328,
	},
	"photo-tamil": {
		manifest: "48ca5aa0e5fe6107609fb0ae280f033ede0bf7e6dbe8080ce3ea68b61d49353e",
		manifestBytes: 1040,
		bytes: 7817678,
	},
	"photo-thai": {
		manifest: "5e20884ebf3ed510583e67c0a23e110935e5c967b182bd1e751bbefad380e084",
		manifestBytes: 1038,
		bytes: 7823021,
	},
	"photo-korean": {
		manifest: "f1c44322550d1cfd759cdd92abe772ff2fa4272de0a051cac2b6b5585b207738",
		manifestBytes: 1047,
		bytes: 8311134,
	},
	"photo-f16": {
		manifest: "fbb484db0436257a8376f89b8d1775d86c0a8e3b85070c5784cc6c4df1676a22",
		manifestBytes: 2598,
		bytes: 19918906,
	},
	"checker-f16": {
		manifest: "2721e22db10d2fe2352d4902248bed5edefe06ae429ef8d470c26da80b7e37e2",
		manifestBytes: 818,
		bytes: 865094,
	},
	"photo-det5-f16": {
		manifest: "e8490bd7c597a6c272237001a52f89de3acf0caf0cb6db7650bba8325c26947e",
		manifestBytes: 826,
		bytes: 1780189,
	},
	"photo-arabic-f16": {
		manifest: "ee990d60f6cafe84553becf20f0ab478d7c7a09a2cf2928c73e74744cf3851dc",
		manifestBytes: 1103,
		bytes: 3519914,
	},
	"photo-devanagari-f16": {
		manifest: "4558ae65eb2f2309086f10d20bf255deee921a0eca6e0a3878b3871ca76a743b",
		manifestBytes: 1109,
		bytes: 3935055,
	},
	"photo-cyrillic-f16": {
		manifest: "5888d84fdb320fa10df1a767da6bd1f68eaa7a3070319ec84dd21c590c41cadb",
		manifestBytes: 1105,
		bytes: 3922768,
	},
	"photo-greek-f16": {
		manifest: "70e24da50e20f86ddc5704394355bd33e9edef082cf7be4e34077236a5de909b",
		manifestBytes: 1098,
		bytes: 3882670,
	},
	"photo-tamil-f16": {
		manifest: "452dc4b79712e04b2ea55ff7ffd41674e930099024cda8426e95038a8a8b3f8d",
		manifestBytes: 1099,
		bytes: 3921776,
	},
	"photo-thai-f16": {
		manifest: "5bf0a152b79201e1280db7319e39bab1eb15667317597a5be2adb2123e1a4b2f",
		manifestBytes: 1097,
		bytes: 3924425,
	},
	"photo-korean-f16": {
		manifest: "fef21e1c3447af2b825e82b33e219a558744cf3c50696d1778bbd80c113eba84",
		manifestBytes: 1105,
		bytes: 4303374,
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
