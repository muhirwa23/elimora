# Elimora endpoint permissions

All paths are under `/api/v1`. "Member" means the class's teachers and students
plus the school admin. A class, material, question or answer from another school
always answers **404**, never 403, so the API doesn't confirm it exists.

| Endpoint | Who may call it |
|---|---|
| `POST /auths/signup` | Anyone with a valid, unused, unexpired invite (invite mode). The invite sets role, school and class; a `role` in the body is ignored. |
| `GET /me` | Any signed-in user |
| `POST /schools` | Platform admin |
| `POST /schools/{id}/admin-invites` | Platform admin |
| `GET /classes` | Signed-in user: school admin sees all school classes; teachers and students see their own |
| `POST /classes` | School admin, teacher (a teacher becomes the class's teacher) |
| `GET /classes/{id}` | Member |
| `GET /classes/{id}/roster` | Class teacher, school admin |
| `POST /invites` | School admin (teacher, student or school admin invites); teacher (student invites to a class they teach) |
| `POST /invites/join` | Signed-in user of the same school, with a class invite |
| `POST /consents` | School admin; teacher of a class the student is in |
| `POST /classes/{id}/materials` | Class teacher, school admin |
| `GET /classes/{id}/materials` | Member |
| `GET /materials/{id}/pages/{n}` | Member of the material's class |
| `GET /materials/{id}/file` | Member of the material's class (served as attachment, except PDF inline; never as HTML) |
| `DELETE /materials/{id}` | Class teacher, school admin |
| `POST /classes/{id}/tutor/ask` | Member; students only once consent is recorded if they need it |
| `POST /classes/{id}/tutor/examples/{key}` | Member; same consent rule |
| `POST /tutor/events/{id}/flag` | The student who asked; class teacher; school admin |
| `POST/GET /classes/{id}/answer-keys` | POST: class teacher, school admin. GET: member |
| `POST /classes/{id}/questions/generate`, `POST /classes/{id}/questions`, `GET /classes/{id}/questions`, `PATCH /questions/{id}` | Class teacher, school admin |
| `GET /classes/{id}/practice/today` | Member; consent rule; only approved questions, answers hidden |
| `POST /questions/{id}/answer` | Member; consent rule; approved questions only |
| `GET /classes/{id}/mastery` | Member for themselves; class teacher or school admin for `?student_id=` |
| `GET /classes/{id}/dashboard` | Class teacher, school admin |

Tests: `tests/test_elimora.py` covers anonymous, student, teacher and other-school
access for these endpoints.

## Upstream endpoints not yet audited

The Open TutorAI routers (`chats`, `files`, `knowledge`, `models`, `providers`,
`/api/chat/completions` and others) are unchanged. Admin-only ones check
`is_admin`, which only the platform admin has. But any signed-in user, students
included, can still use the upstream chat and model endpoints, which do not go
through Elimora's class materials or consent check. Before a pilot with
under-18s, either switch those routers off for school users or put them behind
the same checks.
