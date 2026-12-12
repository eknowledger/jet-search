/** The text family: plain text and markup, code and configuration, tables, JSON, canvases and drawings. */
import type { FileReader } from "../types";
import { canvasReader } from "./canvas";
import { codeReader } from "./code";
import { csvTableReader } from "./csv";
import { excalidrawReader } from "./excalidraw";
import { jsonReader } from "./json";
import { plainTextReader } from "./plain";

export const TEXT_READERS: readonly FileReader[] = [
	plainTextReader,
	codeReader,
	csvTableReader,
	jsonReader,
	canvasReader,
	excalidrawReader,
];

export { canvasReader, codeReader, csvTableReader, excalidrawReader, jsonReader, plainTextReader };
