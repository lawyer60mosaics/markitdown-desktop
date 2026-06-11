import contextlib
import json
import os
import re
import sys
from importlib.metadata import entry_points
from pathlib import Path
from typing import Any, Dict

URI_PREFIXES = ("http://", "https://", "file://", "data:")
WINDOWS_NETWORK_PREFIXES = ("\\\\", "//", "\\\\?\\", "//?/", "\\\\.\\", "//./")
SECRET_PATTERNS = (
    re.compile(r"sk-[A-Za-z0-9_-]{8,}"),
    re.compile(r"bearer\s+[A-Za-z0-9._-]+", re.IGNORECASE),
)


def _error(error_code: str, user_message: str, technical_message: str = "") -> Dict[str, Any]:
    return {
        "ok": False,
        "errorCode": error_code,
        "userMessage": user_message,
        "technicalMessage": _sanitize_secret(technical_message),
    }


def _sanitize_secret(value: str) -> str:
    sanitized = value
    for pattern in SECRET_PATTERNS:
        sanitized = pattern.sub("[redacted]", sanitized)
    return sanitized


def _is_uri_like(value: str) -> bool:
    return value.strip().lower().startswith(URI_PREFIXES)


def _is_forbidden_windows_path(value: str) -> bool:
    normalized = value.strip().replace("/", "\\")
    return os.name == "nt" and normalized.startswith(WINDOWS_NETWORK_PREFIXES)


def _validate_payload(payload: Any) -> Dict[str, Any] | None:
    if not isinstance(payload, dict):
        return _error("INVALID_REQUEST", "转换请求格式不正确，请重试。", "payload must be an object")

    input_path_value = payload.get("inputPath")
    output_path_value = payload.get("outputPath")

    if not isinstance(input_path_value, str) or not input_path_value.strip():
        return _error("INVALID_INPUT_PATH", "输入文件路径无效，请重新选择文件。", "inputPath is required")

    if _is_uri_like(input_path_value) or _is_forbidden_windows_path(input_path_value):
        return _error("INVALID_INPUT_PATH", "当前版本只支持本地文件转换。", input_path_value)

    if not isinstance(output_path_value, str) or not output_path_value.strip():
        return _error("INVALID_OUTPUT_PATH", "输出文件路径无效，请重新选择保存位置。", "outputPath is required")

    if _is_forbidden_windows_path(output_path_value):
        return _error("INVALID_OUTPUT_PATH", "输出位置必须是本地磁盘路径。", output_path_value)

    output_path = Path(output_path_value)
    if output_path.suffix.lower() != ".md":
        return _error("INVALID_OUTPUT_PATH", "输出文件必须是 .md 文件。", str(output_path))

    input_path = Path(input_path_value)
    if not input_path.exists():
        return _error("FILE_NOT_FOUND", "找不到这个文件，请确认文件没有被移动或删除。", str(input_path))

    if not input_path.is_file():
        return _error("INVALID_INPUT_PATH", "请选择一个文件，而不是文件夹。", str(input_path))

    try:
        if input_path.resolve() == output_path.resolve():
            return _error("INVALID_OUTPUT_PATH", "输出文件不能覆盖输入文件。", str(output_path))
    except FileNotFoundError:
        pass

    if output_path.exists():
        return _error("INVALID_OUTPUT_PATH", "输出文件已存在，请换一个文件名。", str(output_path))

    options = payload.get("options", {})
    if options is None:
        options = {}
    if not isinstance(options, dict):
        return _error("INVALID_REQUEST", "转换选项格式不正确，请重试。", "options must be an object")

    if options.get("enableOcr") is True:
        llm_api_key = options.get("llmApiKey")
        llm_model = options.get("llmModel")
        if not isinstance(llm_api_key, str) or not llm_api_key.strip():
            return _error("INVALID_REQUEST", "启用 OCR 需要填写 API 密钥。", "llmApiKey is required when enableOcr=true")
        if not isinstance(llm_model, str) or not llm_model.strip():
            return _error("INVALID_REQUEST", "启用 OCR 需要填写视觉模型。", "llmModel is required when enableOcr=true")

    return None


def _load_installed_plugins() -> list[Any]:
    installed_plugins: list[Any] = []
    discovered = entry_points(group="markitdown.plugin")
    for entry_point in discovered:
        installed_plugins.append(entry_point.load())
    return installed_plugins


def _has_ocr_plugin(plugins: list[Any]) -> bool:
    for plugin in plugins:
        module_name = getattr(plugin, "__name__", "")
        class_module = getattr(plugin.__class__, "__module__", "")
        if module_name.startswith("markitdown_ocr") or class_module.startswith("markitdown_ocr"):
            return True
    return False


def _build_markitdown(payload: Dict[str, Any]):
    from markitdown import MarkItDown

    options = payload.get("options") if isinstance(payload.get("options"), dict) else {}
    enable_plugins = options.get("enablePlugins") is True or options.get("enableOcr") is True
    if not enable_plugins:
        return MarkItDown(enable_plugins=False)

    plugins = _load_installed_plugins()

    if options.get("enableOcr") is True and not _has_ocr_plugin(plugins):
        try:
            from markitdown_ocr import MarkItDownOCR
        except Exception as exc:
            raise RuntimeError("markitdown-ocr is not installed or could not be loaded") from exc
        plugins.append(MarkItDownOCR())

    markitdown_kwargs: Dict[str, Any] = {
        "enable_plugins": True,
        "plugins": plugins,
    }

    if options.get("enableOcr") is True:
        try:
            from openai import OpenAI
        except Exception as exc:
            raise RuntimeError("openai package is required when OCR is enabled") from exc

        client_kwargs: Dict[str, Any] = {"api_key": str(options["llmApiKey"]).strip()}
        llm_base_url = options.get("llmBaseUrl")
        if isinstance(llm_base_url, str) and llm_base_url.strip():
            client_kwargs["base_url"] = llm_base_url.strip()

        llm_prompt = options.get("llmPrompt")
        markitdown_kwargs.update(
            {
                "llm_client": OpenAI(**client_kwargs),
                "llm_model": str(options["llmModel"]).strip(),
                "llm_prompt": llm_prompt.strip() if isinstance(llm_prompt, str) and llm_prompt.strip() else None,
            }
        )

    return MarkItDown(**markitdown_kwargs)


def _file_conversion_missing_dependency(exc: Exception, missing_dependency_type: type[Exception]) -> bool:
    attempts = getattr(exc, "attempts", None)
    if not attempts:
        return False

    for attempt in attempts:
        exc_info = getattr(attempt, "exc_info", None)
        if exc_info and len(exc_info) >= 1 and exc_info[0] is missing_dependency_type:
            return True

    return False


def _is_uuid(value: str) -> bool:
    return re.fullmatch(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}", value) is not None


def _line_has_many_markdown_links(line: str) -> bool:
    return len(re.findall(r"\[[^\]]+\]\([^)]+\)", line)) >= 4


def _strip_uuid_text(value: str) -> str:
    value = re.sub(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b", "", value)
    return re.sub(r"\s{2,}", " ", value).strip(" -")


def _format_ocr_blocks(markdown: str) -> str:
    def replace_ocr_block(match: re.Match[str]) -> str:
        text = match.group(1).strip()
        if not text:
            return ""
        quoted = "\n".join(f"> {line}" if line.strip() else ">" for line in text.splitlines())
        return f"> **Image OCR**\n>\n{quoted}"

    return re.sub(
        r"\*\[Image OCR\]\s*(.*?)\s*\[End OCR\]\*",
        replace_ocr_block,
        markdown,
        flags=re.DOTALL,
    )


def _optimize_markdown_structure(markdown: str) -> str:
    markdown = _format_ocr_blocks(markdown)
    markdown = re.sub(r"(?m)^#{1,6}\s+Chart:\s*$\n?", "", markdown)
    markdown = re.sub(r"[ \t]+$", "", markdown, flags=re.MULTILINE)

    lines = markdown.splitlines()
    optimized: list[str] = []
    in_fence = False

    for raw_line in lines:
        line = raw_line.rstrip()
        stripped = line.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence

        if not in_fence and stripped.startswith("#") and optimized and optimized[-1] != "":
            optimized.append("")

        optimized.append(line)

        if not in_fence and stripped.startswith("#"):
            optimized.append("")

    result = "\n".join(optimized)
    result = re.sub(r"\n{3,}", "\n\n", result).strip()
    return result


def clean_markdown(markdown: str, input_path: Path) -> str:
    suffix = input_path.suffix.lower()
    markdown = re.sub(r"<!--\s*Slide number:\s*\d+\s*-->\s*", "", markdown)
    markdown = re.sub(r"(#+\s*Chart:\s*)[0-9a-fA-F-]{36}", r"\1", markdown)

    lines = markdown.splitlines()
    if suffix in {".html", ".htm"}:
        first_h1 = next((index for index, line in enumerate(lines) if line.startswith("# ")), None)
        if first_h1 is not None:
            lines = lines[first_h1:]

    cleaned: list[str] = []
    skip_recent_posts = False

    for raw_line in lines:
        line = raw_line.rstrip()
        stripped = line.strip()
        normalized = stripped.lower()

        if not stripped:
            if not skip_recent_posts:
                cleaned.append("")
            continue

        if skip_recent_posts:
            if stripped.startswith("#"):
                skip_recent_posts = False
            elif stripped.startswith("* ["):
                continue
            else:
                skip_recent_posts = False

        if normalized.startswith("[skip to main content]("):
            continue
        if stripped in {"Other Languages", "GitHub", "`ctrl``K`", "Recent posts"}:
            skip_recent_posts = stripped == "Recent posts"
            continue
        if suffix in {".html", ".htm"} and _line_has_many_markdown_links(stripped):
            continue
        if stripped.startswith("# ") and _is_uuid(stripped[2:].strip()):
            continue
        if _is_uuid(stripped):
            continue
        if suffix == ".pdf" and re.fullmatch(r"\d{1,4}", stripped):
            continue

        image_match = re.fullmatch(r"!\[([^\]]*)\]\([^)]+\)", stripped)
        if image_match:
            alt_text = _strip_uuid_text(image_match.group(1))
            if not alt_text or len(alt_text) < 4:
                continue
            line = f"Image: {alt_text}"

        line = _strip_uuid_text(line)
        if not line.strip():
            continue

        cleaned.append(line)

    result = "\n".join(cleaned)
    result = re.sub(r"\n{3,}", "\n\n", result).strip()
    return _optimize_markdown_structure(result)


def _build_warnings(payload: Dict[str, Any], raw_markdown: str, optimized_markdown: str) -> list[str]:
    options = payload.get("options") if isinstance(payload.get("options"), dict) else {}
    warnings = [
        "提取: 已调用 MarkItDown.convert_local 完成本地文档内容提取。",
        f"插件库: {'已启用本机已安装插件' if options.get('enablePlugins') or options.get('enableOcr') else '未启用，使用内置转换器'}。",
    ]

    if options.get("enableOcr"):
        warnings.append(f"OCR: 已启用 markitdown-ocr，视觉模型 {options.get('llmModel')}。")
    else:
        warnings.append("OCR: 未启用，本次不会调用视觉模型识别图片文字。")

    raw_chars = len(raw_markdown)
    optimized_chars = len(optimized_markdown)
    warnings.append(f"Markdown 优化: 原始 {raw_chars} 字符，优化后 {optimized_chars} 字符，净清理 {raw_chars - optimized_chars} 字符。")
    warnings.append("写入: 已使用独占创建模式写入 .md，避免覆盖已有文件。")
    return warnings


def convert_file(payload: Dict[str, Any]) -> Dict[str, Any]:
    validation_error = _validate_payload(payload)
    if validation_error is not None:
        return validation_error

    try:
        from markitdown import FileConversionException, MissingDependencyException, UnsupportedFormatException
    except Exception as exc:
        return _error("MISSING_DEPENDENCY", "转换组件未正确安装，请重新安装应用。", str(exc))

    input_path = Path(payload["inputPath"])
    output_path = Path(payload["outputPath"])

    try:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            markitdown = _build_markitdown(payload)
        except RuntimeError as exc:
            return _error("MISSING_DEPENDENCY", "OCR 插件或 OpenAI 兼容客户端未正确安装，请重新安装应用。", str(exc))

        with contextlib.redirect_stdout(sys.stderr):
            result = markitdown.convert_local(input_path, keep_data_uris=False)
        raw_markdown = result.markdown
        markdown = clean_markdown(raw_markdown, input_path)
        warnings = _build_warnings(payload, raw_markdown, markdown)
        with output_path.open("x", encoding="utf-8") as output_file:
            output_file.write(markdown)

        return {
            "ok": True,
            "markdownPath": str(output_path),
            "markdown": markdown,
            "title": result.title,
            "warnings": warnings,
        }
    except FileExistsError as exc:
        return _error("INVALID_OUTPUT_PATH", "输出文件已存在，请换一个文件名。", str(exc))
    except UnsupportedFormatException as exc:
        return _error("UNSUPPORTED_FORMAT", "这个文件格式暂时无法转换，请换一个文件试试。", str(exc))
    except MissingDependencyException as exc:
        return _error("MISSING_DEPENDENCY", "转换这个文件需要额外组件，当前版本暂不支持。", str(exc))
    except FileConversionException as exc:
        if _file_conversion_missing_dependency(exc, MissingDependencyException):
            return _error("MISSING_DEPENDENCY", "转换这个文件需要额外组件，当前版本暂不支持。", str(exc))
        return _error("CONVERSION_FAILED", "文件转换失败，可能是文件损坏或内容无法解析。", str(exc))
    except PermissionError as exc:
        return _error("PERMISSION_DENIED", "没有权限读取或写入这个文件，请换一个位置再试。", str(exc))
    except FileNotFoundError as exc:
        return _error("FILE_NOT_FOUND", "找不到这个文件，请确认文件没有被移动或删除。", str(exc))
    except OSError as exc:
        return _error("CONVERSION_FAILED", "文件转换失败，请换一个文件或保存位置再试。", str(exc))
    except Exception as exc:  # pragma: no cover - defensive boundary for sidecar protocol stability
        return _error("UNKNOWN_ERROR", "转换时发生未知错误，请换一个文件再试。", str(exc))


def _read_payload() -> Any:
    raw_input = sys.stdin.buffer.read()
    return json.loads(raw_input.decode("utf-8"))


def _write_response(response: Dict[str, Any]) -> None:
    raw_output = json.dumps(response, ensure_ascii=False).encode("utf-8")
    sys.stdout.buffer.write(raw_output)
    sys.stdout.buffer.write(b"\n")
    sys.stdout.buffer.flush()


def main() -> int:
    try:
        payload = _read_payload()
    except Exception as exc:
        response = _error("INVALID_REQUEST", "转换请求格式不正确，请重试。", str(exc))
    else:
        response = convert_file(payload)

    _write_response(response)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
