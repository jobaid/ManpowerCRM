# Access-control check. Run against a FRESH database (seeded users, password admin123), server running.
# Usage: bash backend/tests/permissions.sh [host:port]
B=${1:-localhost:8080}/api
tok() { curl -s $B/auth/login -H 'Content-Type: application/json' -d "{\"email\":\"$1\",\"password\":\"$2\"}" | python -c "import sys,json;print(json.load(sys.stdin)['token'])"; }
code() { curl -s -o /dev/null -w "%{http_code}" "$@"; }
check() { if [ "$2" = "$3" ]; then echo "ok   $1 ($2)"; else echo "FAIL $1: got $2 want $3"; fi; }
A=$(tok admin@manpower.local admin123); ACC=$(tok accounts@manpower.local admin123)
H() { echo "Authorization: Bearer $1"; }
echo "accounts perms: $(curl -s $B/me -H "$(H $ACC)")"
check "accounts reads candidates" $(code $B/candidates -H "$(H $ACC)") 200
check "accounts cannot add candidate" $(code -X POST $B/candidates -H "$(H $ACC)" -H 'Content-Type: application/json' -d '{"full_name":"X","passport_no":"Z1"}') 403
check "accounts cannot add medical" $(code -X POST $B/records -H "$(H $ACC)" -H 'Content-Type: application/json' -d '{"module":"medical","title":"t","candidate_id":1}') 403
check "accounts can post ledger" $(code -X POST $B/records -H "$(H $ACC)" -H 'Content-Type: application/json' -d '{"module":"ledger","title":"t"}') 201
echo "records modules seen by accounts: $(curl -s "$B/records?module=medical,visa,invoice,ledger" -H "$(H $ACC)" | python -c "import sys,json;print(sorted({r['module'] for r in json.load(sys.stdin)}))")"
echo "profile keys medical/invoices: $(curl -s $B/candidates/1/profile -H "$(H $ACC)" | python -c "import sys,json;d=json.load(sys.stdin);print(len(d['medical']),len(d['invoices']))")"
check "accounts cannot list users" $(code $B/users -H "$(H $ACC)") 403
check "admin lists users" $(code $B/users -H "$(H $A)") 200
# create a user with only flight view
check "admin creates user" $(code -X POST $B/users -H "$(H $A)" -H 'Content-Type: application/json' -d '{"name":"Flight Clerk","email":"fc@x.com","role":"Clerk","is_active":true,"password":"secret123","permissions":{"flight":"view","bogus":"edit","visa":"admin"}}') 201
check "duplicate email" $(code -X POST $B/users -H "$(H $A)" -H 'Content-Type: application/json' -d '{"name":"Dup","email":"fc@x.com","role":"Clerk","is_active":true,"password":"secret123"}') 409
check "new user needs password" $(code -X POST $B/users -H "$(H $A)" -H 'Content-Type: application/json' -d '{"name":"N","email":"n@x.com","role":"Clerk","is_active":true}') 400
FC=$(tok fc@x.com secret123)
echo "fc perms (bogus keys dropped): $(curl -s $B/me -H "$(H $FC)" | python -c "import sys,json;print(json.load(sys.stdin)['permissions'])")"
check "fc no dashboard" $(code $B/dashboard -H "$(H $FC)") 403
check "fc no profile" $(code $B/candidates/1/profile -H "$(H $FC)") 403
check "fc cannot add flight" $(code -X POST $B/records -H "$(H $FC)" -H 'Content-Type: application/json' -d '{"module":"flight","title":"t","candidate_id":1}') 403
FID=$(curl -s $B/users -H "$(H $A)" | python -c "import sys,json;print([u['id'] for u in json.load(sys.stdin) if u['email']=='fc@x.com'][0])")
check "admin upgrades fc to flight edit" $(code -X PUT $B/users/$FID -H "$(H $A)" -H 'Content-Type: application/json' -d '{"name":"Flight Clerk","email":"fc@x.com","role":"Clerk","is_active":true,"permissions":{"flight":"edit"}}') 200
check "fc can add flight now (same token)" $(code -X POST $B/records -H "$(H $FC)" -H 'Content-Type: application/json' -d '{"module":"flight","title":"t","candidate_id":1}') 201
check "fc old password kept" $(code $B/auth/login -H 'Content-Type: application/json' -d '{"email":"fc@x.com","password":"secret123"}') 200
check "admin switches fc off" $(code -X PUT $B/users/$FID -H "$(H $A)" -H 'Content-Type: application/json' -d '{"name":"Flight Clerk","email":"fc@x.com","role":"Clerk","is_active":false,"permissions":{"flight":"edit"}}') 200
check "fc token rejected" $(code $B/me -H "$(H $FC)") 401
check "fc cannot log in" $(code $B/auth/login -H 'Content-Type: application/json' -d '{"email":"fc@x.com","password":"secret123"}') 401
check "admin cannot switch self off" $(code -X PUT $B/users/1 -H "$(H $A)" -H 'Content-Type: application/json' -d '{"name":"Super Admin","email":"admin@manpower.local","role":"Super Admin","is_active":false}') 400
check "admin cannot demote self" $(code -X PUT $B/users/1 -H "$(H $A)" -H 'Content-Type: application/json' -d '{"name":"Super Admin","email":"admin@manpower.local","role":"Viewer","is_active":true}') 400
check "admin resets accounts password" $(code -X PUT $B/users/3 -H "$(H $A)" -H 'Content-Type: application/json' -d '{"name":"Accounts Officer","email":"accounts@manpower.local","role":"Accounts Officer","is_active":true,"password":"newpass99","permissions":{"invoice":"edit"}}') 200
check "accounts new password works" $(code $B/auth/login -H 'Content-Type: application/json' -d '{"email":"accounts@manpower.local","password":"newpass99"}') 200
check "admin full access dashboard" $(code $B/dashboard -H "$(H $A)") 200
check "accounts settings PUT forbidden" $(code -X PUT $B/settings -H "$(H $ACC)" -H 'Content-Type: application/json' -d '{"name":"x"}') 403
