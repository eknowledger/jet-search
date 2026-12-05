import type { DocFileInput } from "../../src/files/engine/segment";

/** Three small files, every script the dictionary treats apart: a segment of them is the fixture below. */
export const fixtureFiles: DocFileInput[] = [
	{
		fileId: 1,
		kind: 1,
		mtime: 1000,
		size: 120,
		count: 2,
		units: [
			{ n: 0, kind: 0, terms: ["walnut", "ledger", "pdf"] },
			{ n: 1, kind: 1, terms: ["walnut", "orchard", "kiosk", "keeper", "walnut", "2024"] },
			{ n: 2, kind: 1, terms: ["orchardkeeper", "kiosk", "ledger", "ledgers", "budget"] },
		],
	},
	{
		fileId: 2,
		kind: 2,
		mtime: 2000,
		size: 340,
		count: 2,
		units: [
			{ n: 0, kind: 0, terms: ["东京", "地图"] },
			{ n: 1, kind: 1, terms: ["东京", "京都", "地图", "的", "\u{20000}\u{20001}", "\u{10330}\u{10331}"] },
			{ n: 2, kind: 2, terms: ["กรุงเทพ", "มหานคร", "ไทย", "ภาษา"] },
		],
	},
	{
		fileId: 5,
		kind: 1,
		mtime: 3000,
		size: 90,
		count: 1,
		units: [
			{ n: 0, kind: 0, terms: ["cobalt", "amber"] },
			{ n: 1, kind: 1, terms: ["كتاب", "مدرسة", "книга", "βιβλίο", "cobalt", "cobalt", "cobalt"] },
		],
	},
];

/** `fixtureFiles` as the index of the version before this one wrote them (a layout 2 segment), in base64. */
export const LAYOUT2_FIXTURE =
	"RE9DMQIAAAADAAAACAAAABoAAAAiAAAA0wAAAIAAAADwAAAAyAEAADACAACgAgAAyAIAAOgCAAAIAwAAKAMAADADAABAAwAAUAMAAFgDAABwAwAAiAMAAJgDAACoAwAA2AMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAkAAAAPAAAAFQAAABsAAAAgAAAAJgAAAC0AAAA0AAAAQQAAAEQAAABKAAAAUAAAAFUAAABZAAAAXgAAAGUAAABpAAAAbwAAAHIAAAB0AAAAdgAAAHgAAAB5AAAAfQAAAIEAAAAAAAAAMjAyNGFtYmVyYnVkZ2V0Y29iYWx0a2VlcGVya2lvc2tsZWRnZXJsZWRnZXJzb3JjaGFyZG9yY2hhcmRrZWVwZXJwZGZ3YWxudXTOss65zrLOu86vzr/QutC90LjQs9Cw2YPYqtin2KjZhdiv2LHYs9ip4LiB4Lij4Li44LiH4LmA4LiX4Lie4Lig4Liy4Lip4Liy4Lih4Lir4Liy4LiZ4LiE4Lij4LmE4LiX4Lii5Lic5Lqs5Lqs6YO95Zyw5Zu+55qE8JCMsPCQjLHwoICA8KCAgQAAAAAAAQAAAAEAAAABAAAAAgAAAAEAAAACAAAAAgAAAAEAAAABAAAAAQAAAAEAAAACAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAACAAAAAQAAAAIAAAABAAAAAQAAAAEAAAAAAAAAAQAAAAIAAAADAAAABgAAAAcAAAAJAAAACwAAAAwAAAANAAAADgAAAA8AAAASAAAAEwAAABQAAAAVAAAAFgAAABcAAAAYAAAAGQAAABoAAAAcAAAAHQAAAB8AAAAgAAAAIQAAACIAAAAAAAAAAgwEDAEBAgIAAAIEAgQAAAEADg4ODgoKCgoGAAgGAAgICAAAAAAAAAMAAAAGAAAABQAAAAIAAAAGAAAABAAAAAIAAAAHAAAAAAAAAAAAAAAAAAAAAQAAAAEAAAABAAAAAgAAAAIAAAAAAAAAAQAAAAIAAAAAAAAAAQAAAAIAAAAAAAAAAQAAAAABAQABAgABAAAAAAMAAAAGAAAACAAAAAEAAAACAAAABQAAAAAAAAABAgEAAAAAAAAAAAAAQI9AAAAAAABAn0AAAAAAAHCnQAAAAAAAAF5AAAAAAABAdUAAAAAAAIBWQAIAAAACAAAAAQAAAAAAAAAOAAAADAAAAAkAAAAAAAAAAAAAAAAAPEAAAAAAAAAUQAAAAAAAABxAAAAAAAAACEAAAAAAAIBBQAAAAAAAAAhA//8HAP//BwD//wcAAAAAAA==";
