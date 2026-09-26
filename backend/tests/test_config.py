import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest


@pytest.fixture
def isolated_repo(tmp_path):
    root = tmp_path / "flightwindow"
    backend = root / "backend"
    backend.mkdir(parents=True)
    shutil.copyfile(Path(__file__).resolve().parents[1] / "config.py", backend / "config.py")
    # A conflicting backend file must never be selected.
    (backend / ".env").write_text("TRAVELPAYOUTS_TOKEN=wrong-directory\n")
    return root


def run_config(root, working_directory, code, shell_token=None, token_name="TRAVELPAYOUTS_TOKEN"):
    environment = os.environ.copy()
    environment.pop("TRAVELPAYOUTS_TOKEN", None)
    environment.pop("DUFFEL_ACCESS_TOKEN", None)
    environment.pop("OPENAI_API_KEY", None)
    environment.pop("PYTHONPATH", None)
    if shell_token is not None:
        environment[token_name] = shell_token
    module = "backend.config" if working_directory == "root" else "config"
    result = subprocess.run(
        [sys.executable, "-c", f"import {module} as config\n" + code],
        cwd=root if working_directory == "root" else root / "backend",
        env=environment, capture_output=True, text=True, timeout=10,
    )
    assert result.returncode == 0, result.stderr
    return result.stdout.strip()


@pytest.mark.parametrize("working_directory", ["root", "backend"])
@pytest.mark.parametrize("encoding", ["utf-8", "utf-8-sig"])
@pytest.mark.parametrize("shell_token", [None, "shell-test-value", ""])
def test_file_loading_and_shell_precedence(isolated_repo, working_directory, encoding, shell_token):
    (isolated_repo / ".env").write_text(
        "TRAVELPAYOUTS_TOKEN=file-test-value\n", encoding=encoding
    )
    expected = "file-test-value" if shell_token is None else shell_token
    output = run_config(
        isolated_repo, working_directory,
        "print(repr(config.get_travelpayouts_token()))", shell_token,
    )
    assert output == repr(expected)


@pytest.mark.parametrize("working_directory", ["root", "backend"])
def test_file_created_after_import(isolated_repo, working_directory):
    output = run_config(isolated_repo, working_directory, '''
assert config.get_travelpayouts_token() == ""
config.ENV_FILE.write_text("TRAVELPAYOUTS_TOKEN=late-test-value\\n")
assert config.get_travelpayouts_token() == "late-test-value"
assert "TRAVELPAYOUTS_TOKEN" not in config.os.environ
print("ok")
''')
    assert output == "ok"


@pytest.mark.parametrize("contents", ["", "TRAVELPAYOUTS_TOKEN=\n", "TRAVELPAYOUTS_TOKEN\n"])
def test_empty_configuration(isolated_repo, contents):
    (isolated_repo / ".env").write_text(contents)
    assert run_config(isolated_repo, "backend", "print(repr(config.get_travelpayouts_token()))") == "''"


@pytest.mark.parametrize("working_directory", ["root", "backend"])
@pytest.mark.parametrize("shell_token", [None, "shell-duffel-test", ""])
def test_duffel_file_loading_from_both_directories(isolated_repo, working_directory, shell_token):
    (isolated_repo / ".env").write_text("DUFFEL_ACCESS_TOKEN=file-duffel-test\n", encoding="utf-8-sig")
    (isolated_repo / "backend" / ".env").write_text("DUFFEL_ACCESS_TOKEN=wrong-directory\n")
    expected = "file-duffel-test" if shell_token is None else shell_token
    output = run_config(isolated_repo, working_directory, "print(repr(config.get_duffel_token()))",
                        shell_token, "DUFFEL_ACCESS_TOKEN")
    assert output == repr(expected)


@pytest.mark.parametrize("working_directory", ["root", "backend"])
@pytest.mark.parametrize("shell_token", [None, "shell-openai-test", ""])
def test_openai_file_loading_from_both_directories(isolated_repo, working_directory, shell_token):
    (isolated_repo / ".env").write_text("OPENAI_API_KEY=file-openai-test\n", encoding="utf-8-sig")
    (isolated_repo / "backend" / ".env").write_text("OPENAI_API_KEY=wrong-directory\n")
    expected = "file-openai-test" if shell_token is None else shell_token
    assert run_config(isolated_repo, working_directory, "print(repr(config.get_openai_key()))",
                      shell_token, "OPENAI_API_KEY") == repr(expected)
