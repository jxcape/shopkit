#!/usr/bin/env python3
"""지난 재고와 이번 재고를 견준다. 파일은 읽기만 한다.

쓰는 법: python3 compare_stock.py 지난.csv 이번.csv [--text] [--reorder-days 일수]
"""

import argparse
import csv
import json
import re
import sys
import unicodedata
from collections import defaultdict
from datetime import date
from pathlib import Path

COLUMNS = (
    "상품코드", "상품명", "품목명", "재고관리사용",
    "수량체크기준", "재고수량", "안전재고", "총누적판매량",
)
NUMBER_COLUMNS = ("재고수량", "총누적판매량")
USED = {"사용함", "사용", "y", "t", "예"}
NOT_USED = {"사용안함", "미사용", "n", "f", "아니오"}
NUMBER = re.compile(r"[+-]?(\d{1,3}(,\d{3})+|\d+)(\.0+)?")


class StockError(Exception):
    """견주기를 시작할 수 없을 때."""


def clean(text):
    """한글 저장 방식(NFC/NFD)과 빈칸 차이를 없앤다."""
    return " ".join(unicodedata.normalize("NFC", text).split())


def squeeze(text):
    return clean(text).replace(" ", "")


def to_int(text):
    """숫자면 int, 아니면 None."""
    text = squeeze(text).replace("−", "-")
    if not NUMBER.fullmatch(text):
        return None
    return int(text.replace(",", "").split(".")[0])


def file_date(path):
    found = re.search(r"\d{4}-\d{2}-\d{2}", Path(path).name)
    try:
        return date.fromisoformat(found.group()) if found else None
    except ValueError:
        return None


def problem(name, line, code, option, reason):
    return {"파일": name, "줄": line, "상품코드": code, "품목명": option, "까닭": reason}


def read_stock(path):
    """({열쇠: 줄}, [확인할 줄], {셈에서 뺄 열쇠})를 돌려준다."""
    name = Path(path).name
    try:
        with open(path, encoding="utf-8-sig", newline="") as f:
            reader = csv.reader(f)
            lines = [(reader.line_num, cells) for cells in reader]
    except OSError as e:
        raise StockError(f"{name}: 파일을 열 수 없음 ({e.strerror})")
    except (UnicodeDecodeError, csv.Error):
        raise StockError(f"{name}: UTF-8 csv가 아님")

    lines = [(n, cells) for n, cells in lines if any(c.strip() for c in cells)]
    if not lines:
        raise StockError(f"{name}: 빈 파일")
    header = [squeeze(c) for c in lines[0][1]]
    missing = [c for c in COLUMNS if c not in header]
    if missing:
        raise StockError(f"{name}: 없는 칸 {', '.join(missing)}")
    if len(lines) == 1:
        raise StockError(f"{name}: 품목이 한 줄도 없음")

    groups, problems, bad_keys = defaultdict(list), [], set()
    for line, cells in lines[1:]:
        row = {c: clean(v) for c, v in zip(header, cells)}
        row["줄"] = line
        key = (row.get("상품코드", ""), row.get("품목명", ""))
        extra = any(c.strip() for c in cells[len(header):])
        if len(cells) < len(header) or extra:
            problems.append(problem(name, line, *key, "칸 수가 맞지 않음"))
            bad_keys.add(key)
        elif not key[0]:
            problems.append(problem(name, line, *key, "상품코드가 빔"))
        else:
            groups[key].append(row)

    for key, rows in groups.items():
        if len(rows) > 1:
            where = ", ".join(str(r["줄"]) for r in rows)
            problems.append(problem(
                name, rows[0]["줄"], *key, f"같은 품목이 {len(rows)}줄 ({where})"))
            bad_keys.add(key)
    return {k: rows[0] for k, rows in groups.items()}, problems, bad_keys


def read_numbers(name, key, row):
    """(재고수량, 총누적판매량, [확인할 줄]). 숫자가 아닌 칸은 None."""
    values, problems = [], []
    for column in NUMBER_COLUMNS:
        value = to_int(row[column])
        if value is None:
            shown = row[column] or "빈 칸"
            problems.append(problem(
                name, row["줄"], *key, f"{column}이 숫자가 아님 ({shown})"))
        values.append(value)
    return values[0], values[1], problems


def compare(last_path, now_path, reorder_days=None):
    last_name, now_name = Path(last_path).name, Path(now_path).name
    last_date, now_date = file_date(last_path), file_date(now_path)
    days = (now_date - last_date).days if last_date and now_date else None
    if days is not None and days < 0:
        raise StockError("지난 파일이 이번 파일보다 새것임. 순서를 바꿔야 함")
    if reorder_days is not None and not days:
        raise StockError("두 파일 이름의 날짜로 기간을 알 수 없어 리오더를 셈할 수 없음")

    last, last_problems, last_bad = read_stock(last_path)
    now, now_problems, now_bad = read_stock(now_path)
    problems = last_problems + now_problems
    files = ((last_name, last), (now_name, now))

    unused, compared, new, gone = 0, [], [], []
    for key in sorted((set(last) | set(now)) - last_bad - now_bad):
        rows = [(name, rows[key]) for name, rows in files if key in rows]
        states = [squeeze(row["재고관리사용"]).lower() for _, row in rows]
        if any(s in NOT_USED for s in states):
            unused += 1
            continue
        for (name, row), state in zip(rows, states):
            if state not in USED:
                shown = row["재고관리사용"] or "빈 칸"
                problems.append(problem(
                    name, row["줄"], *key,
                    f"재고관리사용을 알 수 없음 ({shown}). 쓰는 품목으로 셈함"))

        numbers = [read_numbers(name, key, row) for name, row in rows]
        for _, _, found in numbers:
            problems.extend(found)
        item = {"상품코드": key[0], "상품명": rows[-1][1]["상품명"], "품목명": key[1]}
        if len(rows) == 1:
            item["재고"], item["총누적판매량"] = numbers[0][:2]
            (new if key in now else gone).append(item)
            continue
        if any(found for _, _, found in numbers):
            continue

        (last_stock, last_total, _), (now_stock, now_total, _) = numbers
        sold = now_total - last_total
        item.update({
            "지난재고": last_stock,
            "이번재고": now_stock,
            "팔린수": sold,
            "설명필요수": now_stock - last_stock + sold,
            "주문기준": any("주문기준" in squeeze(r["수량체크기준"]) for _, r in rows),
        })
        compared.append(item)

    result = {
        "지난파일": last_name,
        "이번파일": now_name,
        "사이일수": days,
        "견준품목수": len(compared),
        "팔린수합계": sum(i["팔린수"] for i in compared),
        "설명필요": sorted(
            (i for i in compared if i["설명필요수"]),
            key=lambda i: -abs(i["설명필요수"])),
        "팔린품목": sorted(
            (i for i in compared if i["팔린수"]), key=lambda i: -i["팔린수"]),
        "새품목": new,
        "사라진품목": gone,
        "재고관리안쓰는품목수": unused,
        "확인할줄": problems,
    }
    if reorder_days is not None:
        soon = [
            dict(i, 남은일수=round(max(i["이번재고"], 0) * days / i["팔린수"], 1))
            for i in result["팔린품목"] if i["팔린수"] > 0
        ]
        result["리오더볼품목"] = sorted(
            (i for i in soon if i["남은일수"] < reorder_days),
            key=lambda i: i["남은일수"])
    return result


def label(item):
    return " ".join(x for x in (item["상품명"] or item["상품코드"], item["품목명"]) if x)


def to_text(r):
    out = [
        f"지난 재고: {r['지난파일']}",
        f"이번 재고: {r['이번파일']}",
        f"견준 품목 {r['견준품목수']}개, 팔린 수 합계 {r['팔린수합계']}",
    ]

    def section(title, items, line):
        out.extend(["", f"{title} {len(items)}개"])
        out.extend("- " + line(i) for i in items)

    section("설명이 필요한 품목", r["설명필요"], lambda i: (
        f"{label(i)}: {i['설명필요수']:+d} "
        f"(재고 {i['지난재고']} → {i['이번재고']}, 팔린 수 {i['팔린수']})"
        + (" 주문기준이라 입금 전 주문 때문일 수 있음" if i["주문기준"] else "")))
    section("팔린 품목", r["팔린품목"], lambda i: (
        f"{label(i)}: {i['팔린수']}장, 남은 재고 {i['이번재고']}"
        + (" 환불이 더 많음" if i["팔린수"] < 0 else "")))
    if "리오더볼품목" in r:
        section("리오더 볼 품목", r["리오더볼품목"], lambda i: (
            f"{label(i)}: 남은 재고 {i['이번재고']}, 약 {i['남은일수']}일"))
    section("새 품목", r["새품목"], label)
    section("사라진 품목", r["사라진품목"], label)
    out.extend(["", f"재고관리를 쓰지 않아 뺀 품목 {r['재고관리안쓰는품목수']}개"])
    section("확인할 줄", r["확인할줄"], lambda p: " ".join(
        str(x) for x in (p["파일"], f"{p['줄']}째 줄", p["상품코드"], p["품목명"], p["까닭"]) if x))
    return "\n".join(out)


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")  # 윈도우에서 한글이 깨지지 않게
    parser = argparse.ArgumentParser(description="지난 재고와 이번 재고를 견준다")
    parser.add_argument("last", help="지난 csv")
    parser.add_argument("now", help="이번 csv")
    parser.add_argument("--text", action="store_true", help="JSON 대신 글로 보여 준다")
    parser.add_argument("--reorder-days", type=int, help="리오더가 들어오기까지 걸리는 일수")
    args = parser.parse_args(argv)
    try:
        result = compare(args.last, args.now, args.reorder_days)
    except StockError as e:
        print(f"견줄 수 없음: {e}", file=sys.stderr)
        return 2
    print(to_text(result) if args.text else json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
