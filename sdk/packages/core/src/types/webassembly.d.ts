/**
 * Minimal WebAssembly typings for the session image-resize codec loader.
 *
 * The SDK compiles against lib ES2022 without DOM, and @types/node does not
 * declare the WebAssembly global; Node and Bun both provide it at runtime.
 * Only the surface used by `image-resize.ts` is declared here.
 */
declare namespace WebAssembly {
	type Module = {};
	function compile(bytes: Uint8Array): Promise<Module>;
}
