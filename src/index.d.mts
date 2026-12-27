export interface Build { language: 'rust'|'cpp'|'c'; source: string }
export interface Output { wasm: Uint8Array; diagnostics: string[] }
export function compile(request: Build): Promise<Output>;
export function optimize(input: Uint8Array): Promise<Output>;
