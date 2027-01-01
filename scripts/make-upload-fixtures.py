# Makes realistic course files for tests/e2e/upload-speed.mjs: ~100 pages of S5 biology notes as Word (and, with
# LibreOffice, as PDF: soffice --headless --convert-to pdf course-notes.docx) and a 40-slide PowerPoint.
# Run from the folder the files should go in: cd /tmp/fixtures && python3 /root/work/elimora/scripts/make-upload-fixtures.py
import random, io
from docx import Document
from docx.shared import Pt, Inches
from pptx import Presentation
from pptx.util import Inches as PI, Pt as PP
random.seed(7)
topics = ["Cell structure","Photosynthesis","Respiration","Genetics","Evolution","Ecology","Enzymes","Transport in plants","The nervous system","Hormones","Immunity","Reproduction"]
sent = [
 "The {t} topic explains how living organisms organise matter and energy to stay alive and grow.",
 "Students should be able to describe the main structures involved and explain how each one contributes to the whole process.",
 "In Rwanda's S5 syllabus this content links directly to the practical work on microscopy and data analysis.",
 "A common mistake is to confuse the rate of a reaction with the amount of product it eventually makes.",
 "When temperature rises, molecules move faster and collide more often, so the rate usually increases until enzymes denature.",
 "The table below summarises the key terms, and the worked example shows how to apply them to an exam question.",
 "Learners who can explain the reason behind each step usually score higher than those who only memorise the steps.",
 "Energy is transferred between trophic levels, but at each level a large part is lost as heat through respiration.",
 "Experiments must control every variable except the one being tested, and results should be repeated to check reliability.",
 "The diagram on this page shows the labelled structures that examiners most often ask students to identify.",
]
def para(t):
    return " ".join(random.choice(sent).format(t=t.lower()) for _ in range(random.randint(4,7)))
# Word: about 100 pages (headings, paragraphs, a table every few pages)
d = Document()
style = d.styles["Normal"]; style.font.size = Pt(11)
d.add_heading("Biology for Senior 5: Course Notes", 0)
for ch, t in enumerate(topics, 1):
    d.add_heading(f"Chapter {ch}: {t}", 1)
    for s in range(1, 6):
        d.add_heading(f"{ch}.{s} {t}: part {s}", 2)
        for _ in range(9):
            d.add_paragraph(para(t))
        if s % 2 == 0:
            tb = d.add_table(rows=4, cols=3); tb.style = "Table Grid"
            for i, row in enumerate(tb.rows):
                for j, c in enumerate(row.cells):
                    c.text = ["Term","Meaning","Example"][j] if i == 0 else f"{t} {['term','meaning','example'][j]} {i}"
d.save("course-notes.docx")
# PowerPoint: 40 slides with title and bullets
p = Presentation()
for i in range(40):
    t = topics[i % len(topics)]
    s = p.slides.add_slide(p.slide_layouts[1])
    s.shapes.title.text = f"{t}: key idea {i//len(topics)+1}"
    body = s.placeholders[1].text_frame
    body.text = random.choice(sent).format(t=t.lower())
    for _ in range(4):
        body.add_paragraph().text = random.choice(sent).format(t=t.lower())
    s.notes_slide.notes_text_frame.text = para(t)
p.save("lecture-slides.pptx")
