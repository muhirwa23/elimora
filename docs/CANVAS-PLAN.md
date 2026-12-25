# Live canvas tutor — plan (Dec 25)

Goal (Muhirwa, Dec 25 08:34): the whiteboard lesson should feel like a real tutor, not a video.

## What changes
1. **Full-screen lesson.** Starting a lesson opens a focus view that fills the screen (Fullscreen API where the
   browser allows it, a fixed full-window layer otherwise, e.g. iPhone). Board on the left, tutor panel on the right
   (avatar, what the tutor is saying, the student's questions); on phones the tutor strip sits under the board.
   Esc or the close button leaves it; the lesson keeps its place.
2. **Questions at any moment.** "Raise hand" is always visible. The tutor stops mid-sentence, writes the question
   on the board, answers it in one or two board steps from the class material, then asks "Does that make sense?"
   The student picks "Yes, carry on" (the lesson resumes where it stopped) or "Explain more simply" (the tutor
   answers again in simpler words).
3. **The tutor checks understanding.** Lesson steps can carry a quick multiple-choice check. The tutor waits for
   the student's answer, says whether it's right and why, then carries on. The AI is asked for 1–3 checks per lesson.
4. **3D models.** A new board element `model3d` shows a model the student can turn and zoom (drag, pinch, arrow
   keys), with labelled parts listed as text too. Only models from Algojua's own library are shown, never meshes
   made up by the AI: atoms H–Ca (Bohr shells computed from the element), common molecules from standard bond
   lengths and angles, a 3D graph of z = f(x, y) from a safe formula parser, and simplified, labelled teaching
   models of an animal cell, plant cell, mitochondrion and DNA. Unknown model names become a plain note.
   Three.js is loaded only when a model appears, so lessons without one cost nothing extra.
5. **Design.** Algojua colours and type; captions follow the voice; works on phones; reduced motion turns off
   writing animation and auto-rotation; every control has a name and works from the keyboard.

## Needs the AI model key to work live
Lessons with check questions and 3D models, and answers to questions, come from the AI model. Without a key the
app still makes a simple lesson from the notes (no checks or models) and answers questions by quoting the notes.

## Tests
Engine flows (check, ask → confirm → resume / simpler), model library geometry, formula parser, schema; browser
walk-through of the full-screen lesson, a check, a question and a rendered 3D model.
