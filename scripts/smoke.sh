#!/usr/bin/env bash
# End-to-end API smoke test against a running server. Usage: scripts/smoke.sh http://localhost:3100
set -euo pipefail
B=${1:-http://localhost:3100}
J=/tmp/elimora-smoke; rm -rf $J; mkdir -p $J
T="$J/t.cookies"; S="$J/s.cookies"
r() { curl -sSk -b "$1" -c "$1" -H 'content-type: application/json' "${@:2}"; }
E="lect$RANDOM@example.com"
echo "== lecturer signs up a school"
r $T -X POST $B/api/auth/signup -d "{\"mode\":\"institution\",\"institutionName\":\"Smoke Academy\",\"kind\":\"school\",\"name\":\"Teacher One\",\"email\":\"$E\",\"password\":\"password123\"}"; echo
r $T $B/api/me | head -c 300; echo
SP=$(r $T -X POST $B/api/spaces -d '{"name":"S5 Biology","subject":"Biology","level":"S5"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')
CODE=$(r $T $B/api/spaces/$SP | python3 -c 'import sys,json;print(json.load(sys.stdin)["space"]["joinCode"])')
echo "space $SP code $CODE"
echo "== upload PDF"
DOC=$(curl -sSk -b $T -F file=@tests/fixtures/cells.pdf -F purpose=material $B/api/spaces/$SP/documents | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')
for i in $(seq 1 30); do st=$(r $T $B/api/documents/$DOC | python3 -c 'import sys,json;print(json.load(sys.stdin)["document"]["status"])'); [ "$st" = ready ] && break; [ "$st" = failed ] && { r $T $B/api/documents/$DOC; exit 1; }; sleep 1; done
echo "doc status $st"
echo "== student joins with code (age 15 -> needs consent)"
r $S -X POST $B/api/auth/signup -d "{\"mode\":\"join\",\"code\":\"$CODE\",\"name\":\"Student A\",\"email\":\"stu$RANDOM@example.com\",\"password\":\"password123\",\"birthYear\":$(( $(date +%Y) - 15 ))}"; echo
CH=$(r $S -X POST $B/api/chats -d "{\"spaceId\":\"$SP\",\"documentId\":\"$DOC\"}" | python3 -c 'import sys,json;print(json.load(sys.stdin)["chat"]["id"])')
echo "chat before consent:"; r $S -X POST $B/api/chats/$CH/messages -d '{"content":"What do mitochondria do?"}'; echo
SID=$(r $S $B/api/me | python3 -c 'import sys,json;print(json.load(sys.stdin)["user"]["id"])')
r $T -X POST $B/api/admin/consent -d "{\"userId\":\"$SID\",\"guardianName\":\"Parent A\",\"guardianContact\":\"+250700000000\",\"method\":\"signed paper form\"}"; echo
echo "== chat (offline)"
r $S -X POST $B/api/chats/$CH/messages -d '{"content":"What do mitochondria do?"}' | tail -1 | head -c 600; echo
echo "== study sets"
for k in summary notes chapters flashcards quiz lesson_plan podcast whiteboard; do
  id=$(r $S -X POST $B/api/documents/$DOC/study-sets -d "{\"kind\":\"$k\"}" | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])'); echo "$k $id" >> $J/sets
done
sleep 4
while read k id; do st=$(r $S $B/api/study-sets/$id | python3 -c 'import sys,json;d=json.load(sys.stdin)["set"];print(d["status"], (d.get("error") or "")[:80], len(json.dumps(d.get("content") or {})))'); echo "$k: $st"; done < $J/sets
FC=$(grep flashcards $J/sets | cut -d' ' -f2); QZ=$(grep '^quiz' $J/sets | cut -d' ' -f2)
r $S -X POST $B/api/study-sets/$FC/review -d '{"cardNo":0,"grade":"good"}'; echo
r $S -X POST $B/api/study-sets/$QZ/attempt -d '{"answers":{"0":0,"1":1}}' | head -c 300; echo
echo "== exam"
EX=$(r $T -X POST $B/api/spaces/$SP/exams -d "{\"title\":\"Cells mock\",\"sourceDocumentIds\":[\"$DOC\"],\"settings\":{\"count\":5,\"types\":[\"mcq\",\"fill\"],\"timeLimitMinutes\":20}}" | python3 -c 'import sys,json;print(json.load(sys.stdin)["id"])')
sleep 3; r $T $B/api/exams/$EX | head -c 200; echo
r $T -X PATCH $B/api/exams/$EX -d '{"published":true}'; echo
AT=$(r $S -X POST $B/api/exams/$EX/start | python3 -c 'import sys,json;print(json.load(sys.stdin)["attemptId"])')
r $S $B/api/attempts/$AT | python3 -c 'import sys,json;a=json.load(sys.stdin)["attempt"];print("q0 keys", sorted(a["questions"][0].keys()), "deadline", a["deadline"])'
r $S -X POST $B/api/attempts/$AT/submit -d '{"answers":{"0":0,"1":"nucleus"}}'; echo
r $S $B/api/attempts/$AT | python3 -c 'import sys,json;a=json.load(sys.stdin)["attempt"];print("score",a["score"],"/",a["maxScore"])'
echo "== review, progress, dashboard"
r $S $B/api/review | head -c 200; echo
r $S $B/api/progress | head -c 300; echo
r $T $B/api/spaces/$SP/dashboard | head -c 400; echo
echo "== access control: student cannot open dashboard or upload"
r $S -o /dev/null -w "%{http_code}\n" $B/api/spaces/$SP/dashboard
curl -sSk -b $S -o /dev/null -w "%{http_code}\n" -F file=@tests/fixtures/cells.pdf $B/api/spaces/$SP/documents
echo SMOKE DONE
