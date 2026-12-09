"""Startup leaves every data path at exactly 0700/0600, chmodding only what differs.

``scripts/prove-rendition-image.sh`` proves the modes in the real image; these
tests pin the same end state on a synthetic tree, and that an already-hardened
tree is left untouched instead of being rewritten file by file.
"""

from __future__ import annotations

import os
import stat
from collections.abc import Iterator
from pathlib import Path
from types import SimpleNamespace

import pytest

import app.main as main


@pytest.fixture
def data_root(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    root = tmp_path / "data"
    (root / "vectors" / "nested").mkdir(parents=True)
    (root / "app.db").write_text("synthetic")
    (root / "vectors" / "index.bin").write_bytes(b"\x00")
    (root / "vectors" / "nested" / "chunk.json").write_text("{}")
    os.chmod(root, 0o755)
    os.chmod(root / "vectors", 0o2775)  # setgid must be cleared too
    os.chmod(root / "vectors" / "nested", 0o700)  # already right
    os.chmod(root / "app.db", 0o644)
    os.chmod(root / "vectors" / "index.bin", 0o600)  # already right
    os.chmod(root / "vectors" / "nested" / "chunk.json", 0o4755)
    monkeypatch.setattr(
        main,
        "get_settings",
        lambda: SimpleNamespace(private_data_directories=[root, tmp_path / "missing"]),
    )
    previous = os.umask(0o022)
    try:
        yield root
    finally:
        os.umask(previous)


def _modes(root: Path) -> dict[str, int]:
    paths = [root, *root.rglob("*")]
    return {str(path.relative_to(root)): stat.S_IMODE(path.stat().st_mode) for path in paths}


def _expected(root: Path) -> dict[str, int]:
    paths = [root, *root.rglob("*")]
    return {str(path.relative_to(root)): 0o700 if path.is_dir() else 0o600 for path in paths}


def test_every_path_ends_at_exactly_0700_or_0600(data_root: Path) -> None:
    main._restrict_data_directory_permissions()

    assert _modes(data_root) == _expected(data_root)
    assert os.umask(0o022) == 0o077


def test_an_already_hardened_tree_is_not_rewritten(
    data_root: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    main._restrict_data_directory_permissions()
    os.chmod(data_root / "app.db", 0o640)
    chmodded: list[str] = []
    real_chmod = os.chmod

    def spy(path: object, mode: int, *args: object, **kwargs: object) -> None:
        chmodded.append(str(path))
        real_chmod(path, mode, *args, **kwargs)

    monkeypatch.setattr(main.os, "chmod", spy)
    main._restrict_data_directory_permissions()

    assert chmodded == [str(data_root / "app.db")]
    assert _modes(data_root) == _expected(data_root)
