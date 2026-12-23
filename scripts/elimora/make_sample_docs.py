"""Build the sample course notes (DOCX with real page breaks, then PDF).

Usage: python scripts/elimora/make_sample_docs.py
Needs LibreOffice (soffice) on PATH for the PDF conversion.
"""

import html
import pathlib
import subprocess
import zipfile

HERE = pathlib.Path(__file__).parent / "sample"

CT = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>"""
RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""


def para(
    text: str, size: int = 24, bold: bool = False, page_break: bool = False
) -> str:
    br = '<w:r><w:br w:type="page"/></w:r>' if page_break else ""
    b = "<w:b/>" if bold else ""
    return (
        f'<w:p>{br}<w:r><w:rPr>{b}<w:sz w:val="{size}"/></w:rPr>'
        f'<w:t xml:space="preserve">{html.escape(text)}</w:t></w:r></w:p>'
    )


def build(md_path: pathlib.Path) -> pathlib.Path:
    pages = md_path.read_text().split("\\pagebreak")
    body = []
    for i, page in enumerate(pages):
        first = True
        for block in page.strip().split("\n\n"):
            b = block.strip()
            pb = i > 0 and first
            first = False
            if b.startswith("# "):
                body.append(para(b[2:], 40, True, pb))
            elif b.startswith("## "):
                body.append(para(b[3:], 30, True, pb))
            else:
                body.append(para(b, 24, False, pb))
    doc = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{''.join(body)}</w:body></w:document>"
    )
    out = md_path.with_suffix(".docx")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", CT)
        zf.writestr("_rels/.rels", RELS)
        zf.writestr("word/document.xml", doc)
    return out


if __name__ == "__main__":
    for name in ("quadratics", "business"):
        docx = build(HERE / f"{name}.md")
        subprocess.run(
            [
                "soffice",
                "--headless",
                "--convert-to",
                "pdf",
                "--outdir",
                str(HERE),
                str(docx),
            ],
            check=True,
            capture_output=True,
        )
        print("built", docx, docx.with_suffix(".pdf"))
