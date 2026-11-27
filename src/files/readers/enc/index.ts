/** Text encodings: the decision order (byte-order mark, UTF-8, declared charset, detector) and the detector. */

export {
	cpToLabel,
	decodeBytes,
	decodeFile,
	decodeText,
	detectLegacy,
	looksBinary,
	normalizeCharset,
	sniffDeclared,
	wasDetected,
	type DecodeHow,
	type DecodeOptions,
	type Decoded,
} from "./encoding";
export { decodeWith, detect, models, sampleForDetection, type Detection } from "./detect";
