# MarkItDown Desktop

Tauri + React desktop shell for converting local files to Markdown through a Python sidecar worker that calls the MarkItDown Python API.

## Architecture

```text
React UI → Tauri command → Rust runner → Python sidecar worker → MarkItDown.convert_local()
```

The MVP intentionally keeps a narrow local-file boundary:

- URL, `file://`, and `data:` inputs are rejected by default.
- Plugins, Azure, and LLM/OCR features are disabled by default.
- MarkItDown plugins installed in the worker Python environment can be enabled from the Settings page.
- MarkItDown OCR can be enabled from the Settings page with an OpenAI-compatible vision model.
- Output files must be `.md`.
- Existing output files are not overwritten; the Rust backend generates numbered names and the worker writes with exclusive creation.

## Development

Install frontend dependencies from this directory:

```powershell
npm install
```

Run the app in development:

```powershell
npm run tauri dev
```

The Python worker is located at `sidecar/markitdown_desktop_worker.py`. During development the Rust runner invokes the script through Python. Set `MARKITDOWN_DESKTOP_WORKER` to point at a packaged worker executable when testing a bundled sidecar in debug builds.

For OCR testing, install the OCR package and OpenAI-compatible client into the same Python environment used by the worker:

```powershell
py -m pip install -e "..\..\packages\markitdown-ocr[llm]"
```

For any other MarkItDown plugin, install it into that same environment. The plugin package must expose the standard `markitdown.plugin` entry point:

```powershell
py -m pip install path\to\your-markitdown-plugin
markitdown --list-plugins
```

Then open **系统设置** and enable **本机已安装插件**. For OCR, also enable the OCR plugin and provide an API key, optional base URL, and vision model such as `gpt-4o`.

## JSON settings

The desktop app reads `settings.json` from the Tauri application config directory at startup. The exact path is shown on the **系统设置** page. Settings are edited and saved as JSON:

```json
{
  "conversion": {
    "enablePlugins": true,
    "enableOcr": true,
    "llmApiKey": "sk-...",
    "llmBaseUrl": "https://api.openai.com/v1",
    "llmModel": "gpt-4o",
    "llmPrompt": "Extract all text from this image."
  }
}
```

## Packaging note

The current skeleton includes the Python worker source and runner protocol. A production installer must run `scripts/package-worker.ps1` (or an equivalent PyInstaller/Nuitka step) before `tauri build`. Release builds do not honor `MARKITDOWN_DESKTOP_WORKER` and do not execute `.py` scripts through `py`/`python3`; they resolve the app-controlled executable from the bundled `sidecars/` resource directory. The environment-variable override is intentionally debug-only.

## Windows console behavior

The Tauri entry point uses:

```rust
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
```

This hides the main application console in release builds.

The Rust worker runner also applies Windows `CREATE_NO_WINDOW` when spawning the sidecar process. This prevents a Python/worker cmd window from appearing during conversion while preserving stdin/stdout JSON communication.

## Worker protocol

Request:

```json
{
  "inputPath": "C:\\Users\\User\\Desktop\\demo.pdf",
  "outputPath": "C:\\Users\\User\\Desktop\\demo.md",
  "options": {
    "enablePlugins": true,
    "keepDataUris": false,
    "enableOcr": false,
    "llmApiKey": "sk-...",
    "llmBaseUrl": "https://api.openai.com/v1",
    "llmModel": "gpt-4o",
    "llmPrompt": "Extract all text from this image."
  }
}
```

Success:

```json
{
  "ok": true,
  "markdownPath": "C:\\Users\\User\\Desktop\\demo.md",
  "markdown": "...",
  "title": null,
  "warnings": []
}
```

Failure:

```json
{
  "ok": false,
  "errorCode": "UNSUPPORTED_FORMAT",
  "userMessage": "这个文件格式暂时无法转换，请换一个文件试试。",
  "technicalMessage": "..."
}
```
