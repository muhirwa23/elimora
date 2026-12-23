"""Score cited answers on a teacher's check set.

Usage:
    python scripts/eval_citations.py scripts/elimora/sample/eval_questions.json \
        scripts/elimora/sample/quadratics.pdf scripts/elimora/sample/business.docx

The JSON holds {"questions": [{"q", "material", "page"} | {"q", "covered": false}]}.
"material" is the file name without extension. The script runs the same
search, grounding check and answer composer as the tutor service, offline.

Reports: correct citations (the first citation is the expected material and
page), invented sources (an answer to a question the notes don't cover), and
missed answers (a covered question answered as "not covered").
"""

import json
import os
import pathlib
import sys
import time

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from ai.retrieval.class_search import is_grounded, search  # noqa: E402
from ai.tutor.composer import PassageRef, extractive_answer  # noqa: E402
from content.materials.chunking import chunk_pages  # noqa: E402
from content.materials.extraction import extract_pages  # noqa: E402


def main(eval_path: str, files: list[str]) -> int:
    refs = []
    for f in files:
        title = pathlib.Path(f).stem
        for i, p in enumerate(
            chunk_pages(extract_pages(f, pathlib.Path(f).read_bytes()))
        ):
            refs.append(
                PassageRef(f"{title}-{i}", title, title, p.page, p.heading, p.text)
            )
    data = json.loads(pathlib.Path(eval_path).read_text())["questions"]
    covered = [q for q in data if q.get("covered", True)]
    uncovered = [q for q in data if not q.get("covered", True)]
    correct = missed = invented = 0
    rows = []
    t0 = time.perf_counter()
    for q in covered:
        hits = search(q["q"], refs)
        if not is_grounded(hits):
            missed += 1
            rows.append(
                (
                    "MISS",
                    q["q"],
                    f"expected {q['material']} p{q['page']}",
                    "not covered",
                )
            )
            continue
        c = extractive_answer(q["q"], hits).citations[0]
        ok = c.material_title == q["material"] and c.page == q["page"]
        correct += ok
        rows.append(
            (
                "ok" if ok else "WRONG",
                q["q"],
                f"expected {q['material']} p{q['page']}",
                f"got {c.material_title} p{c.page}",
            )
        )
    for q in uncovered:
        hits = search(q["q"], refs)
        if is_grounded(hits):
            invented += 1
            c = extractive_answer(q["q"], hits).citations[0]
            rows.append(
                (
                    "INVENTED",
                    q["q"],
                    "expected not covered",
                    f"got {c.material_title} p{c.page}",
                )
            )
        else:
            rows.append(("ok", q["q"], "expected not covered", "not covered"))
    ms = (time.perf_counter() - t0) * 1000 / max(1, len(data))
    for r in rows:
        print(f"{r[0]:8} {r[1][:60]:60} {r[2]:28} {r[3]}")
    print()
    print(f"passages: {len(refs)}  avg time per question: {ms:.1f} ms")
    print(f"correct citations: {correct}/{len(covered)}")
    print(f"answered as not covered (missed): {missed}/{len(covered)}")
    print(f"invented sources on uncovered questions: {invented}/{len(uncovered)}")
    return 0 if invented == 0 else 1


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    sys.exit(main(sys.argv[1], sys.argv[2:]))
