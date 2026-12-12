import type { DocFileInput } from "../../src/files/engine/segment";

/** Three small files, every script and term length the dictionary treats apart: their segment is below. */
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
		count: 2,
		units: [
			{ n: 0, kind: 0, terms: ["cobalt", "amber"] },
			{ n: 1, kind: 1, terms: ["كتاب", "مدرسة", "книга", "βιβλίο", "cobalt", "cobalt", "cobalt"] },
			// Terms just under, at and over the lengths a lookup by ending keeps.
			{ n: 2, kind: 1, terms: ["hazelnut", "cobaltine", "amberlight", "มหาชน", "ไทย", "地图\u{20000}"] },
		],
	},
];

/** `fixtureFiles` as the index of the version before this one wrote them (a layout 2 segment), in base64. */
export const LAYOUT2_FIXTURE =
	"RE9DMQIAAAADAAAACQAAAB8AAAAoAAAABwEAAIAAAAAAAQAACAIAAIgCAAAIAwAAMAMAAFgDAACAAwAAqAMAALgDAADIAwAA2AMAAOADAAD4AwAAEAQAACAEAAAwBAAAYAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAkAAAATAAAAGQAAAB8AAAAoAAAAMAAAADYAAAA7AAAAQQAAAEgAAABPAAAAXAAAAF8AAABlAAAAawAAAHAAAAB0AAAAeQAAAIAAAACEAAAAiQAAAI8AAACSAAAAlAAAAJYAAACYAAAAnAAAAJ0AAAChAAAApQAAADIwMjRhbWJlcmFtYmVybGlnaHRidWRnZXRjb2JhbHRjb2JhbHRpbmVoYXplbG51dGtlZXBlcmtpb3NrbGVkZ2VybGVkZ2Vyc29yY2hhcmRvcmNoYXJka2VlcGVycGRmd2FsbnV0zrLOuc6yzrvOr86/0LrQvdC40LPQsNmD2KrYp9io2YXYr9ix2LPYqeC4geC4o+C4uOC4h+C5gOC4l+C4nuC4oOC4suC4qeC4suC4oeC4q+C4suC4iuC4meC4oeC4q+C4suC4meC4hOC4o+C5hOC4l+C4ouS4nOS6rOS6rOmDveWcsOWbvuWcsOWbvvCggIDnmoTwkIyw8JCMsfCggIDwoICBAAEAAAABAAAAAQAAAAEAAAACAAAAAQAAAAEAAAABAAAAAgAAAAIAAAABAAAAAQAAAAEAAAABAAAAAgAAAAEAAAABAAAAAQAAAAEAAAABAAAAAQAAAAEAAAABAAAAAgAAAAIAAAABAAAAAgAAAAEAAAABAAAAAQAAAAEAAAAAAAAAAAAAAAEAAAACAAAAAwAAAAQAAAAHAAAACAAAAAkAAAAKAAAADAAAAA4AAAAPAAAAEAAAABEAAAASAAAAFQAAABYAAAAXAAAAGAAAABkAAAAaAAAAGwAAABwAAAAdAAAAHwAAACEAAAAiAAAAJAAAACUAAAAmAAAAJwAAACgAAAACDBAEDAEBEBACAgAAAgQCBAAAAQAODg4OCgoQCgoEBgAIBgAQCAgIAwAAAAYAAAAFAAAAAgAAAAYAAAAEAAAAAgAAAAcAAAAGAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAABAAAAAQAAAAIAAAACAAAAAgAAAAAAAAAAAAAAAQAAAAIAAAAAAAAAAQAAAAIAAAAAAAAAAQAAAAIAAAAAAAAAAAEBAAECAAEBAAAAAAAAAAAAAAADAAAABgAAAAkAAAABAAAAAgAAAAUAAAAAAAAAAQIBAAAAAAAAAAAAAECPQAAAAAAAQJ9AAAAAAABwp0AAAAAAAABeQAAAAAAAQHVAAAAAAACAVkACAAAAAgAAAAIAAAAAAAAADgAAAAwAAAAPAAAAAAAAAAAAAAAAAEFAAAAAAAAAGEAAAAAAAAAcQAAAAAAAAAhAAAAAAACAREAAAAAAAAAIQP//BwD//wcA//8HAAAAAAA=";
