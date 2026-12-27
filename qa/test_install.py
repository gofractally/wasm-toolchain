"""Offline extraction boundary tests. No network or SDK needed."""
import hashlib
import io
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import install


class TestRelease(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.tmp = Path(work.name)
        self.tree = self.tmp / "stage"
        self.tree.mkdir()

    def asset(self, name="assets/input.wasm", kind=tarfile.REGTYPE, repeat=1):
        path = self.tmp / "test.tar.xz"
        with tarfile.open(path, "w:xz") as tf:
            for _ in range(repeat):
                entry = tarfile.TarInfo(name)
                entry.type = kind
                entry.size = 4
                entry.linkname = "../target" if kind in (tarfile.LNKTYPE, tarfile.SYMTYPE) else ""
                tf.addfile(entry, io.BytesIO(b"test"))
        return path, dict(sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                          name=path.name, bytes=path.stat().st_size, files=repeat, expanded=4*repeat)

    def test_valid(self):
        path, record = self.asset()
        copy = install.acquire(record, "v1", self.tree, self.tmp)
        install.extract(copy, record, self.tree)
        self.assertEqual((self.tree / "assets/input.wasm").read_bytes(), b"test")

    def test_wrong_digest(self):
        path, record = self.asset()
        record["sha256"] = "0"*64
        with self.assertRaisesRegex(ValueError, "checksum"):
            install.acquire(record, "v1", self.tree, self.tmp)

    def test_wrong_length(self):
        path, record = self.asset()
        record["bytes"] -= 1
        with self.assertRaises(ValueError):
            install.acquire(record, "v1", self.tree, self.tmp)

    def test_no_escape(self):
        for name in ["../target", "sub/../../target", "/target", "C:/target", "..\\target"]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                install.extract(*self.asset(name), self.tree)
        self.assertFalse((self.tmp / "target").exists())

    def test_no_links_or_devices(self):
        for kind in [tarfile.LNKTYPE, tarfile.SYMTYPE, tarfile.FIFOTYPE, tarfile.CHRTYPE]:
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                install.extract(*self.asset(kind=kind), self.tree)

    def test_inventory(self):
        path, record = self.asset()
        for key, value in [("expanded", 1), ("files", 0), ("files", 3)]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                install.extract(path, {**record, key:value}, self.tree)

    def test_no_overwrite(self):
        with self.assertRaises(FileExistsError):
            install.extract(*self.asset(repeat=2), self.tree)

    def test_redirect(self):
        for url in ["http://github.com/", "https://github.com.invalid/", "https://user@github.com/"]:
            with self.assertRaises(ValueError):
                install.allow(url)


if __name__ == "__main__":
    unittest.main()
