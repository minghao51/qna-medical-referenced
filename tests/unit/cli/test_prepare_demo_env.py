import json
import stat
import subprocess
import sys
from pathlib import Path

import pytest

from scripts import prepare_demo_env as demo_env

PROJECT_ROOT = Path(__file__).resolve().parents[3]


def _run_cli(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(PROJECT_ROOT / "scripts" / "prepare_demo_env.py"), *args],
        cwd=PROJECT_ROOT,
        check=False,
        capture_output=True,
        text=True,
        timeout=30,
    )


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("https://lab.example.com", "https://lab.example.com"),
        ("  https://lab.example.com/  ", "https://lab.example.com"),
        ("https://lab.example.com:8443", "https://lab.example.com:8443"),
        ("https://Sub-1.Lab.Example.com", "https://Sub-1.Lab.Example.com"),
        ("https://localhost:8443", "https://localhost:8443"),
        ("https://[::1]:8443", "https://[::1]:8443"),
        ("https://127.0.0.1:8443", "https://127.0.0.1:8443"),
        ("https://münchen.example", "https://münchen.example"),
    ],
)
def test_validate_demo_origin_accepts_https_host_origins(value, expected):
    assert demo_env.validate_demo_origin(value) == expected


def test_validate_demo_origin_rejects_empty_origin_with_url_message():
    for value in ("", "   "):
        with pytest.raises(ValueError, match="--origin must be a full https URL"):
            demo_env.validate_demo_origin(value)


@pytest.mark.parametrize(
    "value",
    [
        "http://lab.example.com",
        "ftp://lab.example.com",
        "lab.example.com",
        "https://",
        "https:///",
        "https:///path",
        "https://lab.example.com/api",
        "https://lab.example.com/api/",
        "https://lab.example.com?x=1",
        "https://lab.example.com#fragment",
        "https://user:pass@lab.example.com",
        "https://user@lab.example.com",
        "https://@lab.example.com",
        "https://exa mple.com",
        "https://-bad.example.com",
        "https://bad_host.example.com",
        "https://example..com",
        "https://example.com.",
        "https://lab.example.com:0",
        "https://lab.example.com:99999",
        "https://lab.example.com:abc",
        "https://lab.example.com:",
        "https://[::1",
    ],
)
def test_validate_demo_origin_rejects_non_host_or_non_https_values(value):
    with pytest.raises(ValueError, match="--origin"):
        demo_env.validate_demo_origin(value)


def test_render_demo_env_replaces_required_keys_and_preserves_other_lines():
    template = (
        "# comment KEEP=me\n"
        "\n"
        "DEMO_ORIGIN=https://old.example.com\n"
        "KEEP_ME=unchanged\n"
        "# APP__API__SESSION_SIGNING_SECRET=commented-out\n"
        "APP__API__SESSION_SIGNING_SECRET=old\n"
        "OPERATOR_API_KEY=\n"
        "APP__API__API_KEYS_JSON=[]\n"
    )
    values = {
        "DEMO_ORIGIN": "https://lab.example.com",
        "APP__API__SESSION_SIGNING_SECRET": "session-secret",
        "OPERATOR_API_KEY": "operator-key",
        "APP__API__API_KEYS_JSON": "[]",
    }

    rendered = demo_env.render_demo_env(template, values)

    assert rendered == (
        "# comment KEEP=me\n"
        "\n"
        "DEMO_ORIGIN=https://lab.example.com\n"
        "KEEP_ME=unchanged\n"
        "# APP__API__SESSION_SIGNING_SECRET=commented-out\n"
        "APP__API__SESSION_SIGNING_SECRET=session-secret\n"
        "OPERATOR_API_KEY=operator-key\n"
        "APP__API__API_KEYS_JSON=[]\n"
    )


def test_render_demo_env_reports_missing_keys():
    with pytest.raises(SystemExit) as error:
        demo_env.render_demo_env("DEMO_ORIGIN=x\n", {"DEMO_ORIGIN": "y", "MISSING": "z"})

    assert "['MISSING']" in str(error.value)


def test_write_secret_file_creates_exclusively_with_mode_600(tmp_path):
    target = tmp_path / ".env.demo"

    demo_env.write_secret_file(target, "SECRET=1\n")

    assert target.read_text(encoding="utf-8") == "SECRET=1\n"
    assert stat.S_IMODE(target.stat().st_mode) == 0o600


def test_write_secret_file_refuses_existing_without_overwrite(tmp_path):
    target = tmp_path / ".env.demo"
    target.write_text("OLD=1\n", encoding="utf-8")
    target.chmod(0o644)

    with pytest.raises(FileExistsError):
        demo_env.write_secret_file(target, "NEW=1\n")

    assert target.read_text(encoding="utf-8") == "OLD=1\n"
    assert stat.S_IMODE(target.stat().st_mode) == 0o644


def test_write_secret_file_overwrite_replaces_atomically_with_mode_600(tmp_path):
    target = tmp_path / ".env.demo"
    target.write_text("OLD=1\n", encoding="utf-8")
    target.chmod(0o644)
    old_inode = target.stat().st_ino

    demo_env.write_secret_file(target, "NEW=1\n", overwrite=True)

    assert target.read_text(encoding="utf-8") == "NEW=1\n"
    assert stat.S_IMODE(target.stat().st_mode) == 0o600
    assert target.stat().st_ino != old_inode
    assert [entry.name for entry in tmp_path.iterdir()] == [target.name]


def test_write_secret_file_overwrite_failure_keeps_existing_and_cleans_temp(tmp_path):
    target = tmp_path / ".env.demo"
    target.write_text("OLD=1\n", encoding="utf-8")
    target.chmod(0o644)

    with pytest.raises(UnicodeEncodeError):
        demo_env.write_secret_file(target, "\ud800", overwrite=True)

    assert target.read_text(encoding="utf-8") == "OLD=1\n"
    assert stat.S_IMODE(target.stat().st_mode) == 0o644
    assert [entry.name for entry in tmp_path.iterdir()] == [target.name]


@pytest.mark.parametrize("overwrite", [False, True])
def test_write_secret_file_refuses_symlink_target(tmp_path, overwrite):
    victim = tmp_path / "victim.env"
    victim.write_text("VICTIM=1\n", encoding="utf-8")
    link = tmp_path / ".env.demo"
    link.symlink_to(victim)

    with pytest.raises(ValueError, match="symlink"):
        demo_env.write_secret_file(link, "NEW=1\n", overwrite=overwrite)

    assert victim.read_text(encoding="utf-8") == "VICTIM=1\n"
    assert link.is_symlink()


@pytest.mark.parametrize("overwrite", [False, True])
def test_write_secret_file_refuses_dangling_symlink_target(tmp_path, overwrite):
    link = tmp_path / ".env.demo"
    link.symlink_to(tmp_path / "missing.env")

    with pytest.raises(ValueError, match="symlink"):
        demo_env.write_secret_file(link, "NEW=1\n", overwrite=overwrite)

    assert link.is_symlink()
    assert not (tmp_path / "missing.env").exists()


def test_cli_refuses_existing_target_without_force(tmp_path):
    target = tmp_path / ".env.demo"
    target.write_text("KEEP=1\n", encoding="utf-8")

    result = _run_cli("--origin", "https://lab.example.com", "--target", str(target))

    assert result.returncode == 1
    assert f"{target} already exists; pass --force to overwrite" in result.stderr
    assert result.stdout == ""
    assert target.read_text(encoding="utf-8") == "KEEP=1\n"


def test_cli_refuses_symlink_target(tmp_path):
    victim = tmp_path / "victim.env"
    victim.write_text("KEEP=1\n", encoding="utf-8")
    link = tmp_path / ".env.demo"
    link.symlink_to(victim)

    result = _run_cli("--origin", "https://lab.example.com", "--target", str(link))

    assert result.returncode == 1
    assert "symlink" in result.stderr
    assert result.stdout == ""
    assert victim.read_text(encoding="utf-8") == "KEEP=1\n"
    assert link.is_symlink()


@pytest.mark.parametrize(
    "origin",
    [
        "http://lab.example.com",
        "https://lab.example.com/api",
        "https://user:pass@lab.example.com",
        "https://exa mple.com",
    ],
)
def test_cli_rejects_invalid_origin_with_usage_error(tmp_path, origin):
    target = tmp_path / ".env.demo"

    result = _run_cli("--origin", origin, "--target", str(target))

    assert result.returncode == 2
    assert "--origin" in result.stderr
    assert result.stdout == ""
    assert not target.exists()


def _write_template(path: Path) -> None:
    path.write_text(
        "# comment with = sign\n"
        "\n"
        "DEMO_ORIGIN=https://placeholder.example.com\n"
        "UNTOUCHED=keep\n"
        "APP__API__SESSION_SIGNING_SECRET=\n"
        "OPERATOR_API_KEY=\n"
        "APP__API__API_KEYS_JSON=[]\n",
        encoding="utf-8",
    )


def _env_values(content: str) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in content.splitlines():
        stripped = line.lstrip()
        if stripped and not stripped.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            values[key] = value
    return values


def test_cli_writes_template_and_never_prints_generated_secrets(tmp_path, monkeypatch, capsys):
    template = tmp_path / "template.env"
    _write_template(template)
    monkeypatch.setattr(demo_env, "TEMPLATE", template)
    target = tmp_path / ".env.demo"
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "prepare_demo_env.py",
            "--origin",
            "https://lab.example.com/",
            "--target",
            str(target),
        ],
    )

    assert demo_env.main() == 0

    captured = capsys.readouterr()
    assert captured.err == ""
    assert f"Wrote {target} (mode 600)." in captured.out
    assert "do not commit this file" in captured.out
    content = target.read_text(encoding="utf-8")
    assert "# comment with = sign" in content
    values = _env_values(content)
    assert values["DEMO_ORIGIN"] == "https://lab.example.com"
    assert values["UNTOUCHED"] == "keep"
    assert len(values["APP__API__SESSION_SIGNING_SECRET"]) == 64
    assert len(values["OPERATOR_API_KEY"]) == 64
    record = json.loads(values["APP__API__API_KEYS_JSON"])[0]
    assert record["id"] == "ingress"
    assert record["role"] == "operator"
    assert stat.S_IMODE(target.stat().st_mode) == 0o600
    for value in (
        values["APP__API__SESSION_SIGNING_SECRET"],
        values["OPERATOR_API_KEY"],
        record["hash"],
    ):
        assert value not in captured.out
        assert value not in captured.err


def test_cli_force_creates_missing_target(tmp_path, monkeypatch, capsys):
    template = tmp_path / "template.env"
    _write_template(template)
    monkeypatch.setattr(demo_env, "TEMPLATE", template)
    target = tmp_path / ".env.demo"
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "prepare_demo_env.py",
            "--origin",
            "https://lab.example.com",
            "--target",
            str(target),
            "--force",
        ],
    )

    assert demo_env.main() == 0

    assert "Wrote" in capsys.readouterr().out
    assert stat.S_IMODE(target.stat().st_mode) == 0o600


def test_cli_reports_missing_template_without_writing(tmp_path, monkeypatch):
    monkeypatch.setattr(demo_env, "TEMPLATE", tmp_path / "missing-template.env")
    target = tmp_path / ".env.demo"
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "prepare_demo_env.py",
            "--origin",
            "https://lab.example.com",
            "--target",
            str(target),
        ],
    )

    with pytest.raises(SystemExit) as excinfo:
        demo_env.main()

    assert "Missing template" in str(excinfo.value)
    assert not target.exists()


def test_cli_force_overwrites_existing_target_with_mode_600(tmp_path, monkeypatch, capsys):
    template = tmp_path / "template.env"
    _write_template(template)
    monkeypatch.setattr(demo_env, "TEMPLATE", template)
    target = tmp_path / ".env.demo"
    target.write_text("OLD=1\n", encoding="utf-8")
    target.chmod(0o644)
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "prepare_demo_env.py",
            "--origin",
            "https://lab.example.com",
            "--target",
            str(target),
            "--force",
        ],
    )

    assert demo_env.main() == 0

    captured = capsys.readouterr()
    assert captured.err == ""
    content = target.read_text(encoding="utf-8")
    assert "OLD=1" not in content
    assert _env_values(content)["DEMO_ORIGIN"] == "https://lab.example.com"
    assert stat.S_IMODE(target.stat().st_mode) == 0o600
    assert [entry.name for entry in tmp_path.iterdir() if entry.name.startswith(".")] == [
        target.name
    ]
