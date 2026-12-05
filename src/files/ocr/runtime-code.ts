import { capGpuPool } from "./gpu-pool";
import { submitSooner } from "./gpu-submit";
import { pieceTransfers } from "./gpu-transfer";
import { keyReduceShaders } from "./reduce-key";
import { dropLoaderBinary, dropRuntimeBinary } from "./wasm-binary";

/**
 * The OCR runtime's code as Jet runs it: the photo pack's script and wasm loader with Jet's changes, each
 * made only to the code it was written for (an UnexpectedCode error otherwise). The OCR worker runs these;
 * the pack builder calls them on the runtime it packs, so a runtime they refuse is never published.
 */

/** The runtime's script: its GPU buffer pool kept to small buffers, its work submitted to the GPU sooner, its
 * transfers to and from the GPU made in pieces, its reduce shaders keyed by their sizes, and its wasm backend
 * letting go of the binary once instantiated. */
export const runtimeScript = (src: string): string =>
	dropRuntimeBinary(keyReduceShaders(pieceTransfers(submitSooner(capGpuPool(src)))));

/** The runtime's wasm loader, letting go of the binary once instantiated. */
export const runtimeLoader = (src: string): string => dropLoaderBinary(src);
