import * as mpy from "@pybricks/mpy-cross-v6";

import * as assert from "assert";
import { execFile } from "child_process";
import * as fs from "fs";
import { mock } from "node:test";

import { PythonCompiler } from "../../python-compiler";

suite("MicroPython Compiler Test Suite", () => {
    const wasm = fs.readFileSync(require.resolve("@pybricks/mpy-cross-v6/build/mpy-cross-v6.wasm"));
    const compile = (source: string) => mpy.compile("program.py", source, [], undefined, wasm);

    test("Shared modules compile once per batch but changed contents and names compile separately", async () => {
        const tracked = mock.method(mpy, "compile");
        try {
            const compiler = new PythonCompiler(wasm);
            const first = await compiler.compile("gadget.py", "print('shared')");
            assert.strictEqual(await compiler.compile("gadget.py", "print('shared')"), first);
            assert.strictEqual(tracked.mock.callCount(), 1);
            const changed = await compiler.compile("gadget.py", "print('changed')");
            assert.notDeepStrictEqual(changed.mpy, first.mpy);
            await compiler.compile("other.py", "print('shared')");
            assert.strictEqual(tracked.mock.callCount(), 3);
            await new PythonCompiler(wasm).compile("gadget.py", "print('shared')");
            assert.strictEqual(tracked.mock.callCount(), 4);
        }
        finally {
            tracked.mock.restore();
        }
    });

    test("Compilation failures are not cached and preserve diagnostics", async () => {
        const tracked = mock.method(mpy, "compile");
        try {
            const compiler = new PythonCompiler(wasm);
            const first = await compiler.compile("gadget.py", "def :");
            const second = await compiler.compile("gadget.py", "def :");
            assert.notStrictEqual(first.status, 0);
            assert.deepStrictEqual(second.err, first.err);
            assert.strictEqual(tracked.mock.callCount(), 2);
            assert.strictEqual((await compiler.compile("gadget.py", "print('fixed')")).status, 0);
        }
        finally {
            tracked.mock.restore();
        }
    });

    test("Repeated compilation produces MPY without retaining process listeners", async () => {
        const exceptions = process.listeners("uncaughtException");
        const rejections = process.listeners("unhandledRejection");
        for (let index = 0; index < 20; index++) {
            const result = await compile(`print(${index})`);
            assert.strictEqual(result.status, 0);
            assert.ok(result.mpy && result.mpy.length > 0);
            assert.strictEqual(result.mpy[0], 0x4d);
            assert.deepStrictEqual(process.listeners("uncaughtException"), exceptions);
            assert.deepStrictEqual(process.listeners("unhandledRejection"), rejections);
        }
    });

    test("Syntax errors preserve compiler diagnostics and allow a later compilation", async () => {
        const result = await compile("def :");
        assert.notStrictEqual(result.status, 0);
        assert.strictEqual(result.mpy, undefined);
        assert.match(result.err.join("\n"), /SyntaxError/);
        assert.strictEqual((await compile("print('recovered')")).status, 0);
    });

    test("Asynchronous Wasm allocation failure rejects instead of hanging or becoming unhandled", () => {
        const script = `
            const assert = require("assert");
            const compiler = require(${JSON.stringify(require.resolve("@pybricks/mpy-cross-v6"))});
            const wasm = require("fs").readFileSync(${JSON.stringify(require.resolve("@pybricks/mpy-cross-v6/build/mpy-cross-v6.wasm"))});
            const instantiate = WebAssembly.instantiate;
            WebAssembly.instantiate = async () => {
                throw new RangeError("WebAssembly.instantiate(): Out of memory: Cannot allocate Wasm memory for new instance");
            };
            const deadline = setTimeout(() => {
                console.error("Compilation never rejected");
                process.exit(1);
            }, 2000);
            (async () => {
                try {
                    await assert.rejects(
                        compiler.compile("program.py", "print('hello')", [], undefined, wasm),
                        /Out of memory: Cannot allocate Wasm memory for new instance/,
                    );
                    WebAssembly.instantiate = instantiate;
                    assert.strictEqual((await compiler.compile("program.py", "print('recovered')", [], undefined, wasm)).status, 0);
                }
                finally {
                    clearTimeout(deadline);
                }
            })().catch(error => {
                console.error(error);
                process.exitCode = 1;
            });
        `;
        return new Promise<void>((resolve, reject) => {
            execFile(process.execPath, ["--unhandled-rejections=strict", "-e", script], {
                env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
                timeout: 5000,
            }, (error, stdout, stderr) => {
                if (error) {
                    reject(new Error(`${error.message}\n${stdout}\n${stderr}`));
                }
                else {
                    resolve();
                }
            });
        });
    }).timeout(10000);
});
