import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

WORKER = Path(__file__).resolve().parents[1] / "markitdown_desktop_worker.py"
REPO_ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(WORKER.parent))

from markitdown_desktop_worker import _build_markitdown, _file_conversion_missing_dependency, clean_markdown


def run_worker(payload):
    env = os.environ.copy()
    markitdown_src = str(REPO_ROOT / "packages" / "markitdown" / "src")
    env["PYTHONPATH"] = f"{markitdown_src}{os.pathsep}{env.get('PYTHONPATH', '')}" if env.get("PYTHONPATH") else markitdown_src
    return subprocess.run(
        [sys.executable, str(WORKER)],
        input=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        capture_output=True,
        text=False,
        timeout=30,
        env=env,
    )


def parse_stdout(completed):
    assert completed.stdout.strip(), completed.stderr.decode("utf-8", errors="replace")
    return json.loads(completed.stdout.decode("utf-8"))


def test_converts_text_file_to_markdown(tmp_path):
    input_path = tmp_path / "hello.txt"
    output_path = tmp_path / "hello.md"
    input_path.write_text("Hello from MarkItDown", encoding="utf-8")

    completed = run_worker(
        {
            "inputPath": str(input_path),
            "outputPath": str(output_path),
            "options": {"enablePlugins": False, "keepDataUris": False},
        }
    )

    response = parse_stdout(completed)
    assert completed.returncode == 0
    assert response["ok"] is True
    assert response["markdownPath"] == str(output_path)
    assert "Hello from MarkItDown" in response["markdown"]
    assert output_path.read_text(encoding="utf-8") == response["markdown"]


def test_converts_html_file_to_markdown(tmp_path):
    input_path = tmp_path / "page.html"
    output_path = tmp_path / "page.md"
    input_path.write_text("<h1>标题</h1><p>正文</p>", encoding="utf-8")

    completed = run_worker({"inputPath": str(input_path), "outputPath": str(output_path)})

    response = parse_stdout(completed)
    assert completed.returncode == 0
    assert response["ok"] is True
    assert "标题" in response["markdown"]
    assert "正文" in response["markdown"]


def test_detects_nested_missing_dependency_attempt():
    class MissingDependency(Exception):
        pass

    class OtherError(Exception):
        pass

    class Attempt:
        exc_info = (MissingDependency, MissingDependency("missing"), None)

    class ConversionError(Exception):
        attempts = [Attempt()]

    assert _file_conversion_missing_dependency(ConversionError(), MissingDependency) is True
    assert _file_conversion_missing_dependency(ConversionError(), OtherError) is False


def test_cleans_web_navigation_noise():
    markdown = """[Skip to main content](#main)

[Docs](/docs)[API](/api)[Blog](/blog)[FAQ](/faq)
Banner text
Recent posts
* [Old post](/old)
* [Another post](/another)
# Real Article

Body text.
"""

    cleaned = clean_markdown(markdown, Path("page.html"))

    assert "Skip to main content" not in cleaned
    assert "Banner text" not in cleaned
    assert "Recent posts" not in cleaned
    assert "Old post" not in cleaned
    assert cleaned.startswith("# Real Article")
    assert "Body text." in cleaned


def test_cleans_slide_comments_and_uuid_headings():
    markdown = """<!-- Slide number: 2 -->
# 2cdda5c8-e50e-4db4-b5f0-9722a649f455

### Chart: a3f6004b-6f4f-4ea8-bee3-3741f4dc385f

![The first page. 44bf7d06-5e7a-4a40-a2e1-a2e42ef28c8a](Picture4.jpg)
Natural language and 04191ea8-5c73-4215-a1d3-1cfb43aaaf12 can be used.

# Useful Title
"""

    cleaned = clean_markdown(markdown, Path("deck.pptx"))

    assert "Slide number" not in cleaned
    assert "2cdda5c8-e50e-4db4-b5f0-9722a649f455" not in cleaned
    assert "### Chart:" not in cleaned
    assert "a3f6004b-6f4f-4ea8-bee3-3741f4dc385f" not in cleaned
    assert "Image: The first page" in cleaned
    assert "04191ea8-5c73-4215-a1d3-1cfb43aaaf12" not in cleaned
    assert "# Useful Title" in cleaned


def test_formats_ocr_blocks_for_readable_markdown():
    markdown = """# Scan

*[Image OCR]
Invoice No. 123
Amount 45.00
[End OCR]*
"""

    cleaned = clean_markdown(markdown, Path("scan.pdf"))

    assert "*[Image OCR]" not in cleaned
    assert "> **Image OCR**" in cleaned
    assert "> Invoice No. 123" in cleaned


def test_cleans_pdf_page_number_lines():
    markdown = """1

Introduction

2

More content.
"""

    cleaned = clean_markdown(markdown, Path("paper.pdf"))

    assert "\n1\n" not in f"\n{cleaned}\n"
    assert "\n2\n" not in f"\n{cleaned}\n"
    assert "Introduction" in cleaned
    assert "More content." in cleaned


def test_missing_file_returns_stable_json(tmp_path):
    completed = run_worker(
        {
            "inputPath": str(tmp_path / "missing.pdf"),
            "outputPath": str(tmp_path / "missing.md"),
        }
    )

    response = parse_stdout(completed)
    assert completed.returncode == 0
    assert response["ok"] is False
    assert response["errorCode"] == "FILE_NOT_FOUND"
    assert "Traceback" not in response["userMessage"]


def test_ocr_requires_api_key_and_model(tmp_path):
    input_path = tmp_path / "hello.txt"
    input_path.write_text("Hello", encoding="utf-8")

    completed = run_worker(
        {
            "inputPath": str(input_path),
            "outputPath": str(tmp_path / "hello.md"),
            "options": {"enableOcr": True, "llmModel": "gpt-4o"},
        }
    )

    response = parse_stdout(completed)
    assert response["ok"] is False
    assert response["errorCode"] == "INVALID_REQUEST"
    assert "API 密钥" in response["userMessage"]


def test_enable_plugins_without_ocr_does_not_require_llm(tmp_path):
    input_path = tmp_path / "hello.txt"
    output_path = tmp_path / "hello.md"
    input_path.write_text("Hello plugin mode", encoding="utf-8")

    completed = run_worker(
        {
            "inputPath": str(input_path),
            "outputPath": str(output_path),
            "options": {"enablePlugins": True, "enableOcr": False},
        }
    )

    response = parse_stdout(completed)
    assert response["ok"] is True
    assert "Hello plugin mode" in response["markdown"]


def test_build_markitdown_loads_installed_plugin_entrypoints(monkeypatch):
    class Plugin:
        def register_converters(self, markitdown, **kwargs):
            markitdown._test_plugin_loaded = True

    class EntryPoint:
        def load(self):
            return Plugin()

    monkeypatch.setattr("markitdown_desktop_worker.entry_points", lambda group: [EntryPoint()])

    markitdown = _build_markitdown({"options": {"enablePlugins": True}})

    assert getattr(markitdown, "_test_plugin_loaded") is True


def test_redacts_api_key_from_errors(tmp_path):
    input_path = tmp_path / "hello.txt"
    input_path.write_text("Hello", encoding="utf-8")

    completed = run_worker(
        {
            "inputPath": str(input_path),
            "outputPath": str(tmp_path / "hello.md"),
            "options": {
                "enableOcr": True,
                "llmApiKey": "sk-testsecret123456",
                "llmModel": "",
            },
        }
    )

    response = parse_stdout(completed)
    assert response["ok"] is False
    assert "sk-testsecret" not in response["technicalMessage"]


@pytest.mark.parametrize("input_path", ["https://example.com/file.pdf", "file:///C:/tmp/a.pdf", "data:text/plain,hello"])
def test_rejects_uri_inputs(input_path, tmp_path):
    completed = run_worker({"inputPath": input_path, "outputPath": str(tmp_path / "out.md")})

    response = parse_stdout(completed)
    assert response["ok"] is False
    assert response["errorCode"] == "INVALID_INPUT_PATH"


def test_rejects_non_markdown_output(tmp_path):
    input_path = tmp_path / "hello.txt"
    input_path.write_text("Hello", encoding="utf-8")

    completed = run_worker({"inputPath": str(input_path), "outputPath": str(tmp_path / "hello.txt")})

    response = parse_stdout(completed)
    assert response["ok"] is False
    assert response["errorCode"] == "INVALID_OUTPUT_PATH"


def test_refuses_to_overwrite_existing_output(tmp_path):
    input_path = tmp_path / "hello.txt"
    output_path = tmp_path / "hello.md"
    input_path.write_text("Hello", encoding="utf-8")
    output_path.write_text("Existing", encoding="utf-8")

    completed = run_worker({"inputPath": str(input_path), "outputPath": str(output_path)})

    response = parse_stdout(completed)
    assert response["ok"] is False
    assert response["errorCode"] == "INVALID_OUTPUT_PATH"
    assert output_path.read_text(encoding="utf-8") == "Existing"


def test_invalid_json_returns_stable_error():
    completed = subprocess.run(
        [sys.executable, str(WORKER)],
        input=b"{bad json",
        capture_output=True,
        text=False,
        timeout=30,
    )

    response = parse_stdout(completed)
    assert response["ok"] is False
    assert response["errorCode"] == "INVALID_REQUEST"
    assert "Traceback" not in response["userMessage"]
