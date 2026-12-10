import csv
import importlib.util
import json
import subprocess
import sys
import tempfile
import unicodedata
import unittest
from pathlib import Path

SCRIPT = (
    Path(__file__).parents[1]
    / "plugins/fashion-shop/skills/stock-check/scripts/compare_stock.py"
)
spec = importlib.util.spec_from_file_location("compare_stock", SCRIPT)
cs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cs)

HEADER = list(cs.COLUMNS)


def row(stock, sold, name="코트", option="블랙/M", code="P001", used="사용함", basis="결제기준"):
    return [code, name, option, used, basis, stock, "0", sold]


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def write(self, name, rows, header=HEADER, encoding="utf-8-sig"):
        path = self.dir / name
        with open(path, "w", encoding=encoding, newline="") as f:
            csv.writer(f).writerows([header] + rows)
        return path

    def files(self, last, now):
        return (
            self.write("2026-03-02_재고.csv", last),
            self.write("2026-03-09_재고.csv", now),
        )

    def compare(self, last, now, **kw):
        return cs.compare(*self.files(last, now), **kw)

    def run_script(self, *args):
        return subprocess.run(
            [sys.executable, str(SCRIPT), *map(str, args)],
            capture_output=True, env={"PYTHONIOENCODING": "cp949"})


class Counting(Base):
    def one(self, last, now):
        r = self.compare([row(*last)], [row(*now)])
        self.assertEqual(r["견준품목수"], 1)
        self.assertEqual(r["확인할줄"], [])
        return r

    def test_판매만(self):
        r = self.one((10, 5), (7, 8))
        self.assertEqual(r["설명필요"], [])
        self.assertEqual(r["팔린품목"][0]["팔린수"], 3)
        self.assertEqual(r["팔린수합계"], 3)

    def test_리오더_입고(self):
        r = self.one((10, 5), (38, 7))
        self.assertEqual(r["설명필요"][0]["설명필요수"], 30)

    def test_재고만_줄음(self):
        r = self.one((10, 5), (8, 5))
        self.assertEqual(r["설명필요"][0]["설명필요수"], -2)
        self.assertEqual(r["팔린품목"], [])

    def test_다시_파는_반품(self):
        r = self.one((10, 5), (11, 4))
        self.assertEqual(r["설명필요"], [])
        self.assertEqual(r["팔린품목"][0]["팔린수"], -1)
        self.assertEqual(r["팔린수합계"], -1)

    def test_다시_못_파는_반품(self):
        r = self.one((10, 5), (10, 4))
        self.assertEqual(r["설명필요"][0]["설명필요수"], -1)

    def test_0에서_늘고_음수_재고(self):
        r = self.one((0, 5), (-1, 5))
        self.assertEqual(r["설명필요"][0]["설명필요수"], -1)

    def test_많이_어긋난_것과_많이_팔린_것이_앞에(self):
        r = self.compare(
            [row(10, 0, option="S"), row(10, 0, option="M"), row(10, 0, option="L")],
            [row(9, 0, option="S"), row(5, 5, option="M"), row(18, 2, option="L")])
        self.assertEqual([i["품목명"] for i in r["설명필요"]], ["L", "S"])
        self.assertEqual([i["품목명"] for i in r["팔린품목"]], ["M", "L"])


class SetAside(Base):
    def test_새_품목과_사라진_품목(self):
        r = self.compare(
            [row(1, 1), row(4, 2, "비니", "그레이", "P002")],
            [row(1, 1), row(9, 0, "머플러", "레드", "P003")])
        self.assertEqual([i["상품명"] for i in r["새품목"]], ["머플러"])
        self.assertEqual([i["상품명"] for i in r["사라진품목"]], ["비니"])
        self.assertEqual(r["견준품목수"], 1)
        self.assertEqual(r["설명필요"], [])

    def test_재고관리_안_씀(self):
        r = self.compare(
            [row("", 1, used="사용 안함"), row(5, 1, option="블랙/L")],
            [row("", 4, used="사용 안함"), row(9, 1, option="블랙/L", used="사용안함")])
        self.assertEqual(r["재고관리안쓰는품목수"], 2)
        self.assertEqual(r["견준품목수"], 0)
        self.assertEqual(r["설명필요"], [])
        self.assertEqual(r["확인할줄"], [])

    def test_재고관리를_모르면_셈하고_알린다(self):
        r = self.compare([row(5, 1)], [row(4, 1, used="")])
        self.assertEqual(r["설명필요"][0]["설명필요수"], -1)
        self.assertIn("재고관리사용", r["확인할줄"][0]["까닭"])

    def test_빈_칸은_0으로_치지_않는다(self):
        r = self.compare([row(5, 1)], [row("", 1)])
        self.assertEqual(r["견준품목수"], 0)
        self.assertEqual(r["설명필요"], [])
        self.assertIn("빈 칸", r["확인할줄"][0]["까닭"])
        self.assertEqual(r["확인할줄"][0]["줄"], 2)

    def test_숫자가_아닌_칸(self):
        r = self.compare([row(5, 1)], [row(5, "열 장")])
        self.assertIn("열 장", r["확인할줄"][0]["까닭"])

    def test_쉼표_든_숫자(self):
        r = self.compare([row("1,200", "3,000")], [row("1,150", "3,050")])
        self.assertEqual(r["팔린수합계"], 50)
        self.assertEqual(r["설명필요"], [])

    def test_따옴표_없는_쉼표로_칸이_밀린_줄(self):
        shifted = ["P001", "코트", "블랙/M", "사용함", "결제기준", "1", "150", "0", "50"]
        r = self.compare([row(1200, 0)], [shifted])
        self.assertEqual(r["견준품목수"], 0)
        self.assertEqual(r["사라진품목"], [])
        self.assertIn("칸 수", r["확인할줄"][0]["까닭"])

    def test_열쇠_겹침(self):
        r = self.compare(
            [row(5, 1), row(3, 0, "비니", "그레이", "P002")],
            [row(5, 1), row(2, 1), row(3, 0, "비니", "그레이", "P002")])
        self.assertEqual(r["견준품목수"], 1)
        self.assertEqual(r["새품목"] + r["사라진품목"] + r["설명필요"], [])
        self.assertIn("2, 3", r["확인할줄"][0]["까닭"])

    def test_상품코드가_빈_줄(self):
        r = self.compare([row(5, 1)], [row(5, 1), row(5, 1, code="", option="블랙/L")])
        self.assertIn("상품코드", r["확인할줄"][0]["까닭"])
        self.assertEqual(r["새품목"], [])

    def test_주문기준_표시(self):
        r = self.compare([row(5, 1, basis="주문기준")], [row(4, 1, basis="주문기준")])
        self.assertTrue(r["설명필요"][0]["주문기준"])
        self.assertIn("입금 전 주문", cs.to_text(r))


class Reading(Base):
    def test_BOM이_없어도_읽는다(self):
        last = self.write("2026-03-02_재고.csv", [row(5, 1)], encoding="utf-8")
        now = self.write("2026-03-09_재고.csv", [row(4, 2)])
        self.assertEqual(cs.compare(last, now)["견준품목수"], 1)

    def test_한글_저장_방식이_달라도_같은_품목(self):
        nfd = unicodedata.normalize("NFD", "블랙/미디엄")
        r = self.compare([row(5, 1, option="블랙/미디엄")], [row(4, 2, option=nfd)])
        self.assertEqual(r["견준품목수"], 1)

    def test_칸_이름에_빈칸이_있어도_읽는다(self):
        header = [c.replace("총누적", "총 누적 ") for c in HEADER]
        last = self.write("2026-03-02_재고.csv", [row(5, 1)], header=header)
        now = self.write("2026-03-09_재고.csv", [row(4, 2)])
        self.assertEqual(cs.compare(last, now)["견준품목수"], 1)

    def test_칸이_없으면_멈춘다(self):
        last, now = self.files([row(5, 1)], [row(5, 1)])
        self.write("2026-03-09_재고.csv", [row(5, 1)[:-1]], header=HEADER[:-1])
        with self.assertRaisesRegex(cs.StockError, "총누적판매량"):
            cs.compare(last, now)

    def test_UTF8이_아니거나_비면_멈춘다(self):
        good = self.write("2026-03-02_재고.csv", [row(5, 1)])
        for name, data in (("a.csv", "상품코드".encode("cp949")), ("b.csv", b"")):
            (self.dir / name).write_bytes(data)
            with self.assertRaises(cs.StockError):
                cs.compare(good, self.dir / name)

    def test_순서가_바뀌면_멈춘다(self):
        last, now = self.files([row(5, 1)], [row(5, 1)])
        with self.assertRaisesRegex(cs.StockError, "순서"):
            cs.compare(now, last)


class Reorder(Base):
    def test_남은_날이_리오더_기간보다_짧은_것만(self):
        last = [row(20, 0, option="S"), row(80, 0, option="M"), row(5, 3, option="L")]
        now = [row(10, 10, option="S"), row(70, 10, option="M"), row(6, 2, option="L")]
        r = self.compare(last, now, reorder_days=14)
        self.assertEqual([i["품목명"] for i in r["리오더볼품목"]], ["S"])
        self.assertEqual(r["리오더볼품목"][0]["남은일수"], 7.0)

    def test_기간을_주지_않으면_내지_않는다(self):
        self.assertNotIn("리오더볼품목", self.compare([row(5, 1)], [row(1, 5)]))

    def test_파일_날짜를_모르면_멈춘다(self):
        a, b = self.write("a.csv", [row(5, 1)]), self.write("b.csv", [row(1, 5)])
        with self.assertRaises(cs.StockError):
            cs.compare(a, b, reorder_days=14)


class CommandLine(Base):
    """화면 글자판이 cp949인 윈도우에서도 한글 UTF-8로 나와야 한다."""

    def test_JSON(self):
        out = self.run_script(*self.files([row(5, 1)], [row(9, 1)]))
        self.assertEqual(out.returncode, 0, out.stderr)
        data = json.loads(out.stdout.decode("utf-8"))
        self.assertEqual(data["설명필요"][0]["상품명"], "코트")
        self.assertEqual(data["사이일수"], 7)

    def test_글(self):
        out = self.run_script(*self.files([row(5, 1)], [row(9, 1)]), "--text")
        self.assertIn("코트 블랙/M: +4 (재고 5 → 9, 팔린 수 0)", out.stdout.decode("utf-8"))

    def test_못_견주면_까닭을_알린다(self):
        out = self.run_script(self.dir / "없음.csv", self.dir / "없음.csv")
        self.assertEqual(out.returncode, 2)
        self.assertIn("견줄 수 없음", out.stderr.decode("utf-8"))


if __name__ == "__main__":
    unittest.main()
