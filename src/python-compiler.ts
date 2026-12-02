import * as mpy from "@pybricks/mpy-cross-v6";

export class PythonCompiler {
    private readonly results = new Map<string, mpy.CompileResult>();

    constructor(private readonly wasm: Uint8Array | string | undefined) {}

    public async compile(fileName: string, source: string): Promise<mpy.CompileResult> {
        const key = JSON.stringify([fileName, source]);
        const cached = this.results.get(key);
        if (cached) {
            return cached;
        }

        const result = await mpy.compile(
            fileName,
            source,
            [],
            typeof this.wasm === "string" ? this.wasm : undefined,
            typeof this.wasm === "string" ? undefined : this.wasm,
        );
        if (result.status === 0 && result.mpy) {
            this.results.set(key, result);
        }
        return result;
    }
}
