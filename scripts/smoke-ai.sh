#!/usr/bin/env bash
# Tests the AI code paths against the mock provider (tests/e2e/mock-llm.mjs on :4010).
set -euo pipefail
B=${1:-http://localhost:3100}
J=/tmp/elimora-ai; rm -rf $J; mkdir -p $J; T=$J/t
r() { curl -sS -b $T -c $T -H 'content-type: application/json' -H "origin: $B" "$@"; }
DBURL=${DATABASE_URL:-postgres://elimora:elimora@localhost/elimora}
py() { python3 -c "import sys,json;d=json.load(sys.stdin);print($1)"; }
AE="ai$RANDOM@example.com"
r -X POST $B/api/register -d "{\"mode\":\"institution\",\"institutionName\":\"AI Test\",\"kind\":\"university\",\"name\":\"Admin\",\"email\":\"$AE\",\"password\":\"password123\"}" >/dev/null
sleep 0.5; LINK=$(psql "$DBURL" -tAc "select substring(body_text from 'https?://[^[:space:]]+') from mail_outbox where to_email='$AE' and kind='verify_email' order by created_at desc limit 1")
curl -sS -b $T -c $T -o /dev/null "$B/${LINK#*://*/}"
echo "== save provider"; r -X PUT $B/api/admin/provider -d '{"name":"Mock","baseUrl":"http://localhost:4010/v1","apiKey":"mock-key","models":[{"id":"mock-a","label":"Mock A"},{"id":"mock-b","label":"Mock B"}],"defaultModel":"mock-a","embeddingModel":"mock-embed"}'; echo
r $B/api/admin/provider | py 'd["provider"]["keyHint"], d["provider"]["models"]'
r -X POST $B/api/admin/provider/test; echo
r $B/api/me | py 'd["ai"]'
SP=$(r -X POST $B/api/spaces -d '{"name":"Biology 101"}' | py 'd["id"]')
DOC=$(curl -sS -b $T -F file=@tests/fixtures/cells.pdf $B/api/spaces/$SP/documents | py 'd["id"]')
for i in $(seq 30); do s=$(r $B/api/documents/$DOC | py 'd["document"]["status"]'); [ $s = ready ] && break; sleep 1; done; echo "doc $s"
psql -tA postgres://elimora:elimora@localhost/elimora -c "select count(*) filter (where embedding is not null), count(*) from chunks where document_id='$DOC'"
CH=$(r -X POST $B/api/chats -d "{\"spaceId\":\"$SP\",\"documentId\":\"$DOC\"}" | py 'd["chat"]["id"]')
echo "== chat stream (model mock-b)"; r -X POST $B/api/chats/$CH/messages -d '{"content":"What do mitochondria do?","model":"mock-b"}' > $J/chat.ndjson
grep -c delta $J/chat.ndjson; tail -1 $J/chat.ndjson | py '(d["content"], [c["n"] for c in d["citations"]], d["followups"])'
psql -tA postgres://elimora:elimora@localhost/elimora -c "select model from messages where chat_id='$CH' and role='assistant'"
echo "== study sets with model"
for k in summary notes chapters flashcards quiz lesson_plan podcast whiteboard; do id=$(r -X POST $B/api/documents/$DOC/study-sets -d "{\"kind\":\"$k\"}" | py 'd["id"]'); echo "$k $id" >> $J/sets; done
sleep 5
while read k id; do r $B/api/study-sets/$id | py "'$k', d['set']['status'], d['set']['model'], (d['set']['error'] or '')[:100], d['set']['content'] and d['set']['content'].get('offline')"; done < $J/sets
WB=$(grep whiteboard $J/sets | cut -d' ' -f2); QZ=$(grep '^quiz' $J/sets | cut -d' ' -f2)
echo "== whiteboard ask"; r -X POST $B/api/study-sets/$WB/ask -d '{"question":"what are ribosomes?","sectionTitle":"Respiration"}'; echo
echo "== quiz attempt with free answer graded by model"; r -X POST $B/api/study-sets/$QZ/attempt -d '{"answers":{"0":1,"1":false,"2":"Actual","3":[0,2],"4":"they need energy"}}' | py 'd["score"], d["maxScore"], d["results"][4]'
echo "== past paper upload + exam modes"
PP=$(curl -sS -b $T -F file=@tests/fixtures/cells.pdf -F purpose=past_paper -F title=paper2023.pdf $B/api/spaces/$SP/documents | py 'd["id"]')
for i in $(seq 30); do s=$(r $B/api/documents/$PP | py 'd["document"]["status"]'); [ $s = ready ] && break; sleep 1; done
E1=$(r -X POST $B/api/spaces/$SP/exams -d "{\"title\":\"Styled\",\"sourceDocumentIds\":[\"$DOC\"],\"referenceDocumentIds\":[\"$PP\"],\"settings\":{\"count\":12,\"types\":[\"mcq\",\"tf\",\"fill\",\"multi\",\"free\"]}}" | py 'd["id"]')
E2=$(r -X POST $B/api/spaces/$SP/exams -d "{\"title\":\"Past paper\",\"sourceDocumentIds\":[\"$DOC\"],\"referenceDocumentIds\":[\"$PP\"],\"settings\":{\"count\":20,\"types\":[\"mcq\",\"tf\",\"fill\",\"multi\",\"free\"],\"mode\":\"past_paper\"}}" | py 'd["id"]')
sleep 6
for e in $E1 $E2; do r $B/api/exams/$e | py 'd["exam"]["title"], d["exam"]["status"], len(d["exam"]["questions"] or []), (d["exam"]["error"] or "")[:120]'; done
echo "== bad key reports clearly"
r -X PUT $B/api/admin/provider -d '{"name":"Mock","baseUrl":"http://localhost:4010/v1","apiKey":"wrong-key","models":[{"id":"mock-a","label":"Mock A"}],"defaultModel":"mock-a"}' >/dev/null
r -X POST $B/api/admin/provider/test; echo
r -X POST $B/api/chats/$CH/messages -d '{"content":"hello?"}' | tail -1; echo
echo AI SMOKE DONE
