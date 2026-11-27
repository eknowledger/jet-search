/** What the document readers share: limits and budgets, zip and compound-file containers, XML, units. */

export { budgetFor, DEFAULT_BUDGET, LimitError, makeBudget, makeContext, msLeft, type Budget } from "./budget";
export { isCfb, openCfb, type Cfb, type CfbEntry } from "./cfb";
export {
	CapError,
	guard,
	guardSync,
	isCap,
	mergeBodies,
	newDoc,
	sliceText,
	SLICE_CHARS,
	toReadError,
	toResult,
	UnitSink,
	type Doc,
	type DocUnit,
} from "./doc";
export { inflateRaw } from "./inflate";
export { isZip, openZipFor, readRels, scanEntry } from "./parts";
export { attr, decodeHtml, XmlScanner, type XmlHandlers } from "./xml";
export { fromBlob, fromBytes, openZip, ZipError, type Zip, type ZipEntry, type ZipSource } from "./zip";
