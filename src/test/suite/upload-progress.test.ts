import * as assert from "assert";
import { mock } from "node:test";
import * as vscode from "vscode";

import { BaseClient } from "../../clients/base-client";
import { HubOperation } from "../../hub-operation";
import { DeviceNotificationResponseMessage } from "../../messages/device-notification-response";
import {
    clearAllProgramSlots,
    clearProgramSlot,
    getClient,
    getLogger,
    initClient,
    onDeactivate,
    onHubConnected,
    programRuns,
    registerHubPopup,
    startProgramInSlot,
    uploadFileToHub,
    withHubOperation,
    withUploadProgress,
} from "../../shared-extension";

class UploadTestClient extends BaseClient {
    public chunkSize: number | undefined = 2;
    public connected = true;
    public clearAcknowledged = true;
    public clearError: Error | undefined;
    public clearedSlots: number[] = [];
    public clearSlotErrors = new Map<number, Error>();
    public startCount = 0;
    public chunks: Uint8Array[] = [];
    public chunkError: Error | undefined;
    public telemetryCalls: string[] = [];
    public pauseError: Error | undefined;
    public resumeError: Error | undefined;
    public startProgram: () => Promise<boolean> = async () => {
        this.onProgramRunningChanged.fire(true);
        return true;
    };

    public get isConnectedIn() {
        return this.connected;
    }

    public get transport(): "usb" {
        return "usb";
    }

    public get maxChunkSize() {
        return this.chunkSize;
    }

    public async list() {
        return [];
    }

    public async connect() {
        this.connected = true;
    }

    public async disconnect() {
        this.connected = false;
        this.onDisconnect();
    }

    public async loadHubName() {
        return "Test Hub";
    }

    public async clearSlot(slotId: number) {
        this.clearedSlots.push(slotId);
        const error = this.clearSlotErrors.get(slotId) ?? this.clearError;
        if (error) {
            throw error;
        }
        return this.clearAcknowledged;
    }

    public async startFileUpload() {
        this.startCount++;
    }

    public async transferChunk(chunk: Uint8Array) {
        if (this.chunkError) {
            throw this.chunkError;
        }

        this.chunks.push(chunk);
    }

    public startStopProgram() {
        return this.startProgram();
    }

    public async stopDeviceNotifications() {
        this.telemetryCalls.push("stop");
        if (this.pauseError) {
            throw this.pauseError;
        }
        return new DeviceNotificationResponseMessage();
    }

    public async startDeviceNotifications() {
        this.telemetryCalls.push("start");
        if (this.resumeError) {
            throw this.resumeError;
        }
        return new DeviceNotificationResponseMessage();
    }

    protected async writeData() {
        throw new Error("Unexpected transport write in upload test.");
    }
}

suite("Upload Progress Test Suite", () => {
    let client: UploadTestClient;
    const options = {
        location: vscode.ProgressLocation.Notification,
        title: "Testing upload progress",
    };

    setup(() => {
        initClient(UploadTestClient);
        const initialized = getClient();
        assert.ok(initialized instanceof UploadTestClient);
        client = initialized;
    });

    teardown(async () => {
        mock.timers.reset();
        await client.disconnect();
    });

    test("Deactivation closes the extension-owned terminal", async () => {
        await onHubConnected();
        const hubTerminal = vscode.window.terminals.find(item => item.name === "LEGO Hub Terminal");
        assert.ok(hubTerminal);
        const closed = new Promise<void>(resolve => {
            const listener = vscode.window.onDidCloseTerminal(item => {
                if (item === hubTerminal) {
                    listener.dispose();
                    resolve();
                }
            });
        });

        await onDeactivate();
        await closed;
        assert.ok(!vscode.window.terminals.includes(hubTerminal));
    });

    test("Telemetry is paused once for a batch and restored after all transfers", async () => {
        await withUploadProgress(options, async (progress, operation) => {
            for (const slot of [0, 1]) {
                assert.deepStrictEqual(client.telemetryCalls, ["stop"]);
                await uploadFileToHub(Uint8Array.from([1]), "program.py", slot, progress, undefined, operation);
            }
        });
        assert.deepStrictEqual(client.telemetryCalls, ["stop", "start"]);
        assert.strictEqual(client.startCount, 2);
    });

    test("Telemetry is restored after failed uploads without masking the upload error", async () => {
        client.chunkError = new Error("Chunk rejected");
        client.resumeError = new Error("Telemetry rejected");
        await assert.rejects(withUploadProgress(options, async (progress, operation) => {
            await uploadFileToHub(Uint8Array.from([1]), "program.py", 0, progress, undefined, operation);
        }), error => error === client.chunkError);
        assert.deepStrictEqual(client.telemetryCalls, ["stop", "start"]);
        assert.match(getLogger().readOutput().text, /Unable to restore telemetry.*Telemetry rejected/);
        client.chunkError = undefined;
        client.resumeError = undefined;
        await withUploadProgress(options, async () => { /* subsequent upload */ });
    });

    test("Failed telemetry pause prevents transfers and attempts restoration", async () => {
        client.pauseError = new Error("Pause rejected");
        await assert.rejects(withUploadProgress(options, async () => {
            await uploadFileToHub(Uint8Array.from([1]), "program.py", 0);
        }), error => error === client.pauseError);
        assert.strictEqual(client.startCount, 0);
        assert.deepStrictEqual(client.telemetryCalls, ["stop", "start"]);
    });

    test("Failed telemetry restoration fails an otherwise successful upload", async () => {
        client.resumeError = new Error("Resume rejected");
        await assert.rejects(withUploadProgress(options, async () => { /* upload completed */ }), /Resume rejected/);
        client.resumeError = undefined;
        await withUploadProgress(options, async () => { /* subsequent upload */ });
    });

    test("A new upload cannot pause telemetry while the previous upload is restoring it", async () => {
        const cancellation = new vscode.CancellationTokenSource();
        const operation = new HubOperation(client, cancellation.token);
        let entered!: () => void;
        const started = new Promise<void>(resolve => { entered = resolve; });
        let restoring!: () => void;
        const restorationStarted = new Promise<void>(resolve => { restoring = resolve; });
        let finish!: () => void;
        client.startDeviceNotifications = () => {
            restoring();
            return new Promise<DeviceNotificationResponseMessage>(resolve => {
                finish = () => resolve(new DeviceNotificationResponseMessage());
            });
        };
        const upload = withUploadProgress(options, async () => {
            entered();
            await operation.wait(() => new Promise<void>(() => { /* cancelled preparation */ }));
        }, operation);
        const rejected = assert.rejects(upload, error => error instanceof vscode.CancellationError);
        try {
            await started;
            cancellation.cancel();
            await restorationStarted;
            await assert.rejects(withUploadProgress(options, async () => { /* concurrent upload */ }), /already in progress/);
        }
        finally {
            finish();
            await rejected;
            operation.dispose();
            cancellation.dispose();
        }
    });

    test("Telemetry is not restored on a disconnected client", async () => {
        await assert.rejects(withUploadProgress(options, async () => {
            await client.disconnect();
        }), /disconnected/);
        assert.deepStrictEqual(client.telemetryCalls, ["stop"]);
    });

    test("Telemetry is restored after cancellation without resuming cancelled work", async () => {
        const cancellation = new vscode.CancellationTokenSource();
        let entered!: () => void;
        const started = new Promise<void>(resolve => { entered = resolve; });
        let restored!: () => void;
        const resumed = new Promise<void>(resolve => { restored = resolve; });
        client.startDeviceNotifications = async () => {
            client.telemetryCalls.push("start");
            restored();
            return new DeviceNotificationResponseMessage();
        };
        try {
            const upload = withHubOperation(operation => withUploadProgress(options, async () => {
                entered();
                await operation.wait(() => new Promise<void>(() => { /* stalled preparation */ }));
                await uploadFileToHub(Uint8Array.from([1]), "program.py", 0);
            }, operation), client, cancellation.token);
            await started;
            const rejected = assert.rejects(upload, error => error instanceof vscode.CancellationError);
            cancellation.cancel();
            await rejected;
            await resumed;
            assert.strictEqual(client.startCount, 0);
            assert.deepStrictEqual(client.telemetryCalls, ["stop", "start"]);
        }
        finally {
            cancellation.dispose();
        }
    });

    test("Upload deadline includes stalled preparation, releases the lock, and prevents late transfers", async () => {
        mock.timers.enable({ apis: ["setTimeout"] });
        let resume!: () => void;
        let entered!: () => void;
        const preparing = new Promise<void>(resolve => { entered = resolve; });
        let continued = false;
        let settled = false;
        const upload = withUploadProgress(options, async (progress, operation) => {
            entered();
            await operation.wait(() => new Promise<void>(resolve => { resume = resolve; }));
            continued = true;
            await uploadFileToHub(Uint8Array.from([1]), "program.py", 0, progress, undefined, operation);
        });
        const rejected = assert.rejects(upload, /Upload timed out after 30 seconds/).then(() => { settled = true; });
        await preparing;
        mock.timers.tick(29999);
        await Promise.resolve();
        assert.strictEqual(settled, false);
        mock.timers.tick(1);
        await rejected;
        assert.deepStrictEqual(client.telemetryCalls, ["stop", "start"]);
        resume();
        await Promise.resolve();
        assert.strictEqual(continued, false);
        assert.strictEqual(client.startCount, 0);
        assert.strictEqual(client.isConnectedIn, true);
        await withUploadProgress(options, async () => { /* subsequent upload */ });
    });

    test("Batch upload deadline allows 30 seconds and expires at 300 seconds", async () => {
        mock.timers.enable({ apis: ["setTimeout"] });
        let entered!: () => void;
        const preparing = new Promise<void>(resolve => { entered = resolve; });
        let settled = false;
        const upload = withUploadProgress(options, async (progress, operation) => {
            entered();
            await operation.wait(() => new Promise<void>(() => { /* stalled batch */ }));
        }, undefined, 300000);
        const rejected = assert.rejects(upload, /Upload timed out after 300 seconds/).then(() => { settled = true; });
        await preparing;
        mock.timers.tick(30000);
        await Promise.resolve();
        assert.strictEqual(settled, false);
        mock.timers.tick(269999);
        await Promise.resolve();
        assert.strictEqual(settled, false);
        mock.timers.tick(1);
        await rejected;
        await withUploadProgress(options, async () => { /* subsequent upload */ });
    });

    test("Start acknowledgement alone times out at 30 seconds and a later start can succeed", async () => {
        mock.timers.enable({ apis: ["setTimeout"] });
        let acknowledge!: () => void;
        client.startProgram = async () => {
            acknowledge();
            return true;
        };
        const acknowledged = new Promise<void>(resolve => { acknowledge = resolve; });
        let settled = false;
        const start = startProgramInSlot(2, false);
        const rejected = assert.rejects(start, /did not start executing on the hub within 30 seconds/).then(() => { settled = true; });
        await acknowledged;
        mock.timers.tick(29999);
        await Promise.resolve();
        assert.strictEqual(settled, false);
        mock.timers.tick(1);
        await rejected;
        client.startProgram = async () => {
            client.onProgramRunningChanged.fire(true);
            return true;
        };
        const runId = await startProgramInSlot(2, false);
        assert.ok(runId);
        mock.timers.tick(30000);
        client.onProgramRunningChanged.fire(false);
        const cancellation = new vscode.CancellationTokenSource();
        try {
            const completed = await programRuns.wait(runId, 1, cancellation.token);
            assert.strictEqual(completed.state, "terminated");
            assert.strictEqual(completed.timedOut, false);
        }
        finally {
            cancellation.dispose();
        }
    });

    test("A stalled start request also times out, even without acknowledgement", async () => {
        mock.timers.enable({ apis: ["setTimeout"] });
        let entered!: () => void;
        const requested = new Promise<void>(resolve => { entered = resolve; });
        client.startProgram = () => {
            entered();
            return new Promise(() => { /* stalled request */ });
        };
        const rejected = assert.rejects(startProgramInSlot(2, false), /within 30 seconds/);
        await requested;
        mock.timers.tick(30000);
        await rejected;
    });

    test("Upload-and-run shares one deadline across preparation and execution confirmation", async () => {
        mock.timers.enable({ apis: ["setTimeout"] });
        let preparing!: () => void;
        const prepared = new Promise<void>(resolve => { preparing = resolve; });
        let starting!: () => void;
        const requested = new Promise<void>(resolve => { starting = resolve; });
        client.startProgram = async () => {
            starting();
            return true;
        };
        let settled = false;
        const upload = withUploadProgress(options, async (progress, operation) => {
            preparing();
            await operation.wait(() => new Promise<void>(resolve => setTimeout(resolve, 20000)));
            await startProgramInSlot(2, false, operation);
        });
        const rejected = assert.rejects(upload, /Upload timed out after 30 seconds/).then(() => { settled = true; });
        await prepared;
        mock.timers.tick(20000);
        await requested;
        mock.timers.tick(9999);
        await Promise.resolve();
        assert.strictEqual(settled, false);
        mock.timers.tick(1);
        await rejected;
    });

    test("Uploads chunks and reports completion", async () => {
        const increments: number[] = [];
        await uploadFileToHub(Uint8Array.from([1, 2, 3]), "program.py", 0, {
            report: value => increments.push(value.increment),
        });
        assert.strictEqual(client.startCount, 1);
        assert.deepStrictEqual(client.chunks, [Uint8Array.from([1, 2]), Uint8Array.from([3])]);
        assert.deepStrictEqual(increments, [50, 50]);
    });

    test("Invalid chunk sizes fail without opening a transfer or looping", async () => {
        for (const size of [undefined, 0, -1, NaN, 0.5]) {
            client.chunkSize = size;
            await assert.rejects(uploadFileToHub(Uint8Array.from([1]), "program.py", 0), /Invalid hub upload chunk size/);
            assert.strictEqual(client.startCount, 0);
        }
    });

    test("Disconnected hubs fail before starting an upload", async () => {
        client.connected = false;
        await assert.rejects(uploadFileToHub(Uint8Array.from([1]), "program.py", 0), /disconnected/);
    });

    test("A rejected slot clear logs at debug level and allows the upload to finish", async () => {
        client.clearAcknowledged = false;
        const messages: string[] = [];
        const logger = getLogger();
        const originalDebug = logger.debug;
        const before = logger.readOutput();
        logger.debug = text => { messages.push(text); };
        try {
            await withUploadProgress(options, async (progress, operation) => {
                await clearProgramSlot(3, operation);
                assert.deepStrictEqual(logger.readOutput(), before);
                await uploadFileToHub(Uint8Array.from([1]), "program.py", 3, progress, undefined, operation);
            });
            assert.strictEqual(client.startCount, 1);
            assert.deepStrictEqual(client.chunks, [Uint8Array.from([1])]);
            assert.strictEqual(messages.length, 1);
            assert.match(messages[0], /Slot 03:.*not acknowledged.*may already be empty.*Continuing upload/);
        }
        finally {
            logger.debug = originalDebug;
        }
    });

    test("Slot clear transport errors and timeouts still stop uploads", async () => {
        for (const message of ["Hub disconnected", "Hub request timed out"]) {
            client.clearError = new Error(message);
            await assert.rejects(withUploadProgress(options, async (progress, operation) => {
                await clearProgramSlot(3, operation);
                await uploadFileToHub(Uint8Array.from([1]), "program.py", 3, progress, undefined, operation);
            }), error => error === client.clearError);
            assert.strictEqual(client.startCount, 0);
        }
    });

    test("Clear All attempts all 20 slots despite empty slots and individual errors", async () => {
        client.clearAcknowledged = false;
        client.clearSlotErrors.set(5, new Error("Slot clear failed"));
        const increments: number[] = [];
        const failures = await clearAllProgramSlots(undefined, {
            report: value => {
                if (value.increment !== undefined) {
                    increments.push(value.increment);
                }
            },
        });
        assert.deepStrictEqual(client.clearedSlots, Array.from({ length: 20 }, (_, slot) => slot));
        assert.strictEqual(failures, 1);
        assert.strictEqual(increments.reduce((total, increment) => total + increment, 0), 100);
        assert.match(getLogger().readOutput().text, /Slot 05: clear failed: Slot clear failed.*Continuing Clear All/);
    });

    test("Clear All stops on disconnect instead of attempting remaining slots", async () => {
        const originalClearSlot = client.clearSlot.bind(client);
        client.clearSlot = async slotId => {
            const result = await originalClearSlot(slotId);
            if (slotId === 2) {
                await client.disconnect();
            }
            return result;
        };
        await assert.rejects(clearAllProgramSlots(), /disconnected/);
        assert.deepStrictEqual(client.clearedSlots, [0, 1, 2]);
    });

    test("Concurrent uploads are rejected and the lock clears on completion", async () => {
        let finish: (() => void) | undefined;
        let entered: (() => void) | undefined;
        const started = new Promise<void>(resolve => { entered = resolve; });
        const first = withUploadProgress(options, () => new Promise<void>(resolve => {
            finish = resolve;
            entered!();
        }));
        await started;
        await assert.rejects(withUploadProgress(options, async () => { /* second upload */ }), /already in progress/);
        finish!();
        await first;
        await withUploadProgress(options, async () => { /* subsequent upload */ });
    });

    test("A failed chunk settles progress and releases the upload lock", async () => {
        client.chunkError = new Error("Hub disconnected during a request.");
        await assert.rejects(
            withUploadProgress(options, () => uploadFileToHub(Uint8Array.from([1]), "program.py", 0)),
            /disconnected/,
        );
        client.chunkError = undefined;
        await withUploadProgress(options, () => uploadFileToHub(Uint8Array.from([1]), "program.py", 0));
    });

    test("Disconnect closes stalled progress and releases the lock before old work finishes", async () => {
        let finishOldWork!: () => void;
        let entered!: () => void;
        const started = new Promise<void>(resolve => { entered = resolve; });
        let continued = false;
        const oldUpload = withUploadProgress(options, async (progress, operation) => {
            entered();
            await operation.wait(() => new Promise<void>(resolve => { finishOldWork = resolve; }));
            continued = true;
            await clearProgramSlot(0, operation);
        });
        await started;
        const rejected = assert.rejects(oldUpload, /disconnected/);
        const disconnected = client.disconnect();

        initClient(UploadTestClient);
        let finishNewWork!: () => void;
        let enteredNew!: () => void;
        const newStarted = new Promise<void>(resolve => { enteredNew = resolve; });
        const newUpload = withUploadProgress(options, () => new Promise<void>(resolve => {
            finishNewWork = resolve;
            enteredNew();
        }));
        await newStarted;
        await disconnected;
        await rejected;
        finishOldWork();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.strictEqual(continued, false);
        await assert.rejects(withUploadProgress(options, async () => { /* concurrent upload */ }), /already in progress/);
        finishNewWork();
        await newUpload;
        await withUploadProgress(options, async () => { /* subsequent upload */ });
    });

    test("Disconnect settles a stalled program start", async () => {
        let entered!: () => void;
        const started = new Promise<void>(resolve => { entered = resolve; });
        client.startProgram = () => {
            entered();
            return new Promise(() => { /* stalled request */ });
        };
        const start = startProgramInSlot(2);
        await started;
        const rejected = assert.rejects(start, /disconnected/);
        await client.disconnect();
        await rejected;
    });

    test("Chat cancellation settles a stalled start without disconnecting the hub", async () => {
        const cancellation = new vscode.CancellationTokenSource();
        let entered!: () => void;
        const started = new Promise<void>(resolve => { entered = resolve; });
        client.startProgram = () => {
            entered();
            return new Promise(() => { /* stalled request */ });
        };
        try {
            const start = withHubOperation(operation => startProgramInSlot(2, false, operation), client, cancellation.token);
            await started;
            const rejected = assert.rejects(start, error => error instanceof vscode.CancellationError);
            cancellation.cancel();
            await rejected;
            assert.strictEqual(client.isConnectedIn, true);
        }
        finally {
            cancellation.dispose();
        }
    });

    test("Program execution clears the terminal by default and respects disabling it", async () => {
        const originalGetConfiguration = vscode.workspace.getConfiguration;
        const logger = getLogger();
        const originalClear = logger.clear;
        let clearCount = 0;
        let enabled: boolean | undefined;
        vscode.workspace.getConfiguration = (section, ...args) => {
            const configuration = originalGetConfiguration(section, ...args);
            if (section === "legoSpikePrimeMindstorms") {
                return new Proxy({ ...configuration }, {
                    get: (target, property) => {
                        if (property === "get") {
                            return (key: string, defaultValue?: unknown) => key === "clearTerminalOnExecution"
                                ? enabled ?? defaultValue
                                : target.get(key, defaultValue);
                        }
                        return Reflect.get(target, property);
                    },
                });
            }
            return configuration;
        };
        logger.clear = () => { clearCount++; };

        try {
            for (const setting of [undefined, false, true]) {
                enabled = setting;
                const before = clearCount;
                client.startProgram = async () => {
                    assert.strictEqual(clearCount, before + (setting === false ? 0 : 1));
                    client.onProgramRunningChanged.fire(true);
                    return true;
                };
                await startProgramInSlot(2, setting !== true);
            }
            assert.strictEqual(clearCount, 2);
            await startProgramInSlot(NaN);
            assert.strictEqual(clearCount, 2);
            await uploadFileToHub(Uint8Array.from([1]), "program.py", 0);
            assert.strictEqual(clearCount, 2);
        }
        finally {
            vscode.workspace.getConfiguration = originalGetConfiguration;
            logger.clear = originalClear;
        }
    });

    test("Disconnect settles the running notification without opening duplicate progress", async () => {
        const original = vscode.window.withProgress;
        const running: Array<Promise<void>> = [];
        vscode.window.withProgress = (progressOptions, task) => {
            const result = original(progressOptions, task);
            if (progressOptions.title?.startsWith("Running Program")) {
                running.push(Promise.resolve(result).then(() => { /* notification completed */ }));
            }
            return result;
        };
        try {
            await startProgramInSlot(2);
            client.onProgramRunningChanged.fire(true);
            client.onProgramRunningChanged.fire(true);
            assert.strictEqual(running.length, 1);
            await client.disconnect();
            await running[0];
            client.onProgramRunningChanged.fire(true);
            assert.strictEqual(running.length, 1);
        }
        finally {
            vscode.window.withProgress = original;
        }
    });

    test("Disconnect closes registered hub popups and cancels waiting operations", async () => {
        let closed = false;
        const popup = registerHubPopup(() => { closed = true; });
        const waiting = withHubOperation(operation => operation.wait(() => new Promise(() => { /* waiting for input */ })));
        const rejected = assert.rejects(waiting, /disconnected/);
        await client.disconnect();
        await rejected;
        assert.strictEqual(closed, true);
        popup.dispose();
    });
});
