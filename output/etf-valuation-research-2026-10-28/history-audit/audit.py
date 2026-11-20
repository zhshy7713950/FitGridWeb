"""Read the archived research inputs; do not request network access or alter the app.

Run with the bundled Python runtime (pypdf is the only non-stdlib dependency).
"""
from collections import defaultdict
from datetime import datetime
import gzip
import hashlib
import json
import math
from pathlib import Path
import re
from pypdf import PdfReader

ROOT = Path(__file__).parent
RAW = ROOT / "raw"
ASOF = "20261027"
KNOWN_NON_SESSION = {"20180618"}  # SSE's published 2018 Dragon Boat closure.


def read(name):
    return json.loads(gzip.decompress((RAW / name).read_bytes()))


def rank(reference, current):
    assert reference and all(math.isfinite(x) and x > 0 for x in reference)
    less = sum(x < current for x in reference)
    equal = sum(x == current for x in reference)
    return round(100 * (less + 0.5 * equal) / len(reference), 6)


for item in json.loads((ROOT / "input-manifest.json").read_text()):
    blob = (RAW / item["file"]).read_bytes()
    assert len(blob) == item["bytes"]
    assert hashlib.sha256(blob).hexdigest() == item["sha256"]

daily_summary, paired_summary, month_consistency = [], [], []
for code in ["000300", "000905", "000015"]:
    records = read("csi-perf-" + code + ".json.gz")["data"]
    assert records and len({x["tradeDate"] for x in records}) == len(records)
    assert records == sorted(records, key=lambda x: x["tradeDate"])
    assert all(x["indexCode"] == code for x in records)
    quarantined = [x for x in records if x["tradeDate"] in KNOWN_NON_SESSION]
    assert all(x["tradingVol"] == 0 for x in quarantined)
    assert not any(datetime.strptime(x["tradeDate"], "%Y%m%d").weekday() >= 5 for x in records)
    accepted = [x for x in records if x["tradeDate"] not in KNOWN_NON_SESSION and x["tradeDate"] <= ASOF]
    assert all(isinstance(x["peg"], (float, int)) and math.isfinite(x["peg"]) and x["peg"] > 0 for x in accepted)
    latest = accepted[-1]
    history = [x["peg"] for x in accepted if "20211027" <= x["tradeDate"] < latest["tradeDate"]]
    sheet = PdfReader(RAW / ("csi-factsheet-" + code + ".pdf")).pages[0].extract_text(extraction_mode="layout")
    assert "2026年9月30日" in sheet
    printed_pe = float(re.search(r"滚动市盈率\s+([\d.]+)", sheet).group(1))
    printed_pb = float(re.search(r"市净率\s+([\d.]+)", sheet).group(1))
    printed_yield = float(re.search(r"股息率\s+([\d.]+)%", sheet).group(1))
    historical_pe = next(x["peg"] for x in accepted if x["tradeDate"] == "20260930")
    assert printed_pe == historical_pe
    daily_summary.append({"index": code, "raw_rows": len(records), "known_holiday_rows": quarantined,
        "rows_after_known_holiday_filter": len(accepted), "full_calendar_audit": False,
        "from": accepted[0]["tradeDate"], "to": latest["tradeDate"], "latest_pe": latest["peg"],
        "five_year_reference_count": len(history), "five_year_daily_percentile": rank(history, latest["peg"]),
        "factsheet_date": "2026-09-30", "factsheet_pe": printed_pe, "factsheet_pb": printed_pb,
        "factsheet_dividend_yield_percent": printed_yield, "factsheet_pe_matches_history": True})

    weekly = read("legu-week-" + code + ".json.gz")["data"]
    official = {x["tradeDate"]: x for x in accepted}
    pairs = [(w, official[w["date"].replace("-", "")]) for w in weekly if w["date"].replace("-", "") in official]
    assert len(pairs) == 255
    last_w, last_c = pairs[-1]
    assert last_w["date"] == "2026-10-23" and last_c["tradeDate"] == "20261023"
    assert all(w["close"] == c["close"] for w, c in pairs)
    paired_summary.append({"index": code, "date": last_w["date"], "pairs": len(pairs),
        "identical_closing_index_points": True, "legu_pe": last_w["addTtmPe"], "csi_pe": last_c["peg"],
        "legu_percentile": rank([w["addTtmPe"] for w, _ in pairs[:-1]], last_w["addTtmPe"]),
        "csi_percentile_same_dates": rank([c["peg"] for _, c in pairs[:-1]], last_c["peg"])})

    by_week = {x["date"]: x for x in weekly}
    for metric, field in [("pe", "addTtmPe"), ("pb", "addPb")]:
        monthly = read("legu-month-" + code + "-" + metric + ".json.gz")["data"]
        overlaps = [m for m in monthly if m["date"] in by_week]
        mismatches = [m["date"] for m in overlaps if m[field] != by_week[m["date"]][field]]
        assert len(overlaps) == 35 and not mismatches
        month_consistency.append({"index": code, "metric": metric, "overlaps": len(overlaps), "mismatches": mismatches})

hsi = read("legu-hsi.json.gz")
assert len(hsi) == 645 and len({x["date"] for x in hsi}) == 645
months = defaultdict(list)
for row in hsi:
    months[row["date"][:7]].append(row)
repeated_months = {key: rows for key, rows in months.items() if len(rows) > 1}
assert len(repeated_months) == 4
assert all(len({x["pe"] for x in rows}) == 1 for rows in repeated_months.values())
# Keep one period label per calendar month; retain original dates in the archive.
# This does not assert that any missing dividend yield is truly zero.
monthly_hsi = [max(rows, key=lambda x: x["date"]) for _, rows in sorted(months.items())]
assert len(monthly_hsi) == 641
valid_dy = [x for x in monthly_hsi if x["dvRatio"] > 0]
assert valid_dy[0]["date"] == "1997-12-31"
hsi_summary = {"raw_rows": len(hsi), "distinct_months": len(monthly_hsi),
    "first_pe_date": monthly_hsi[0]["date"], "last_date": monthly_hsi[-1]["date"],
    "months_with_two_date_labels": repeated_months, "first_positive_yield_date": valid_dy[0]["date"],
    "positive_yield_months": len(valid_dy), "unconfirmed_zero_yield_months": len(monthly_hsi) - len(valid_dy),
    "pb_present": any("pb" in x for x in hsi), "zero_yield_semantics_verified": False}

output = {"asof": "2026-10-27", "not_a_backtest": True,
    "historical_publication_times_verified": False, "csi_daily": daily_summary,
    "same_date_same_frequency_comparison": paired_summary,
    "legu_monthly_weekly_consistency": month_consistency, "hsi_quality": hsi_summary}
(ROOT / "audit-results.json").write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n")
print(json.dumps({"daily": daily_summary, "same_date_comparison": paired_summary,
    "monthly_weekly_checks": len(month_consistency), "hsi_months": len(monthly_hsi)}, ensure_ascii=False, indent=2))
