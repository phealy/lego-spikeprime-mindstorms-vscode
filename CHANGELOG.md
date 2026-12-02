# Change Log

## Unreleased

- Close the extension-owned LEGO Hub terminal during deactivation to avoid duplicate tabs after reloading the window.
- Use the LEGO icon for both the LEGO Hub container and Live Data view, including relocated views.
- Pause telemetry during uploads and restore it afterward while connected, including failed and cancelled uploads.
- Reuse compiled Python modules across slots within an Upload All batch when filename and source content match.
- Add a confirmed Clear All Programs action for all 20 slots, continuing past empty slots and individual clear errors.
- Extend per-request hub communication timeouts from 10 to 30 seconds, including upload chunk acknowledgements.
- Enable compilation before upload by default, preserving explicit user settings.
- Configure bundled Pylance stub paths when workspace folders change and notify users if IntelliSense setup fails.
- Update GitHub release checkout and Node.js setup actions to Node.js 24-based releases.
- Update the VS Code extension test runner to the latest stable release.
- Fix compiler WebAssembly memory retention across uploads and propagate asynchronous compiler failures instead of leaving upload progress spinning.
- Time out uploads (including compilation and requested autostart) and program starts after 30 seconds, waiting for a hub execution notification rather than just a start acknowledgement.
- Extend the Upload All deadline to 300 seconds for the entire batch; retain 30-second deadlines for single-program uploads and starts.

- Continue uploading after a non-acknowledged slot clear (the slot may already be empty), logging it only at Debug level in LEGO Hub Diagnostics; keep transport and upload errors fatal.

- Default chat starts and run-enabled uploads to event-driven completion waits; support opting out with `waitForCompletion: false` and waiting later with `#legoWait`.
- Add Copilot Chat tools for program upload/start/stop, recent logs, fresh telemetry, Bluetooth/USB discovery and connection, and hub disconnection (requires VS Code 1.95+).
- Clear the LEGO Hub terminal before execution by default, configurable with `clearTerminalOnExecution`.

- Cancel active hub operations and close their progress notifications and input prompts on disconnect, releasing stale upload locks before reconnecting.

- Ignore empty inbound hub frames and include raw frame bytes in deserialization errors to help diagnose malformed messages.
- Find included files and imported Python modules in parent directories up to the project root.
- Timestamp LEGO Hub terminal lines and log the start and successful completion of Upload All operations.
- Log hub discovery, connection, and disconnection with the hub name and Bluetooth MAC address.
- Add an Upload All action to the Python editor title bar.
- Upload same-directory Python modules referenced by import statements instead of inlining wildcard imports, compile uploaded modules when compilation is enabled, and show source filenames in upload logs.
- Prefix program operation and compilation logs with zero-padded slot numbers.
- Show file upload and program start operations in the LEGO Hub log terminal.
- Add an Explorer folder command to validate and upload all LEGO programs recursively.
- Add `include:` support to LEGO program headers for uploading additional files, clearing the target slot before each upload.
- Fix truncated Bluetooth console output and program progress notifications that remain open after a program stops immediately after starting.
- Update Bluetooth hub search results as hubs are discovered, and show each hub's name and formatted MAC address.
- Add a command to change the connected hub's name.
- Add an option to reconnect once to the last connected hub when the extension loads.
- Include the SPIKE color name with color sensor telemetry.
- Bundle HubOS3 Python type stubs and configure Pylance for autocomplete and type information without a separate Python package.
- Include the HubOS `time.ticks_ms()` API in the bundled type stubs.
- Add semantic types for all HubOS constant families, motor arguments, and asynchronous results, including built-in module overrides.
- Use F5 to upload and Shift+F5 to stop connected LEGO programs while the active Python file has a `# LEGO` header.

## 3.1.0 - 2025-06-22

- Migrate to a different BLE package for better support.

## 3.0.0 - 2025-05-28

- Add support to use the extension as web extension. Currently supporting only connection through USB!

## 2.1.0 - 2025-05-25

- Add USB connection support for HubOS3
- Add support for a custom preprocessor

## 2.0.0 - 2025-05-12

- Refactor plugin to work with HubOS3 BLE connection

## 1.7.1 - 2024-01-27

- Disconnect monitoring (#47)

## 1.7.0 - 2022-04-10

- Multifile support (#58)
- Updated SerialPort dependencies

## 1.6.0 - 2022-04-10

- Update to support vscode 1.66
- Updated SerialPort dependencies which should make the plugin run without problem on all environments and future versions of vscode because of the provide NAPI bindings.

## 1.5.0 - 2022-02-13

- Add timeout to commands executed on the hub. Default is 30 seconds and can be changed under vscode settings.
- Fix `print` not printing correctly new lines in console.

## 1.4.0 - 2021-10-29

- Add title menu buttons for easier access to commands

## 1.3.1 - 2021-09-25

- Enhance prnting to correct new lines and bare printing numbers
- Fix auto-uploading of programs to slot 0

## 1.3.0 - 2021-09-22

- Bundle extension with `webpack` improving load performance and minimizing size

## 1.2.2 - 2021-09-08

- Add support for VSCode 1.59+ for Apple Silicon

## 1.2.1 - 2021-08-29

- Add support for Linux x64 platform

## 1.2.0 - 2021-08-22

- Add support for native python `print` command (it is no longer needed to override with the spike prime version!)
- Print error when local MPY compile fails
- Don't use temp file for compiled MPY result. Stream the result directly from memmory.

## 1.1.1 - 2021-08-09

- Add support for VSCode 1.59+ (macOS x64, win32 and win64)

## 1.1.0 - 2021-08-02

- Added option to compile programs to MPY before uploading to the LEGO Brick
- Fix `print` to be faster and not delay program for 1sec

## 1.0.3 - 2021-06-13

- Add bindings for M1 Mac platform

## 1.0.2 - 2021-05-16

- Add bindings for win32 platform

## 1.0.1 - 2021-05-15

- Bumped Electron version

## 1.0.0 - 2021-05-02

- Initial release
