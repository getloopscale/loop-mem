"""Prints the cases whose count of writes with a fact changed between the two arms of the world
remark check (#311): control cases that lost writes, with what the base stored, and world-remark
cases the arm still stored. Reading aid for the run log; the verdict does not use it."""

import json
import sys
from collections import defaultdict


def by_case(path):
    rows = json.load(open(path, encoding="utf-8"))["rows"]
    cases = defaultdict(lambda: {"family": "", "stored": 0, "texts": []})
    for row in rows:
        case = cases[row["id"]]
        case["family"] = row["family"]
        case["stored"] += 1 if row["facts"] > 0 else 0
        case["texts"].append(row["texts"])
    return cases


def main(base_path, arm_path):
    base, arm = by_case(base_path), by_case(arm_path)
    for case_id in sorted(base):
        b, a = base[case_id], arm.get(case_id)
        if a is None:
            continue
        if b["family"] == "world-remark":
            if a["stored"] > 0:
                print(f"KEPT  {case_id} {a['stored']}/3 arm={json.dumps(a['texts'], ensure_ascii=False)}")
        elif a["stored"] < b["stored"]:
            print(f"LOST  {case_id} {b['family']} {b['stored']}->{a['stored']} base={json.dumps(b['texts'], ensure_ascii=False)} arm={json.dumps(a['texts'], ensure_ascii=False)}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
