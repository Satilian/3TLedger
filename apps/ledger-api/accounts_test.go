package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/satilian/3tledger/apps/ledger-api/migrations"
)

func TestOpening(t *testing.T) {
	for _, c := range []struct {
		code, amount string
		valid        bool
	}{
		{"USD", "0", true}, {"RUB", "-9999999999999999.99", true}, {"USD", "10000000000000000", false}, {"USD", "0.001", false}, {"JPY", "1.1", false}, {"KWD", "1.001", true}, {"XYZ", "1", false}, {"USD", "1e5", false}, {"EUR", "NaN", false},
	} {
		if (opening{c.amount, "2024-02-29"}).valid(c.code) != c.valid {
			t.Errorf("%+v", c)
		}
	}
	if (opening{"1", "2025-02-29"}).valid("USD") {
		t.Error("invalid date")
	}
}

func TestLedgerAPI(t *testing.T) {
	url := os.Getenv("LEDGER_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set LEDGER_TEST_DATABASE_URL for PostgreSQL integration")
	}
	ctx := context.Background()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	cfg, err := pgxpool.ParseConfig(url)
	check(err)
	schema := fmt.Sprintf("ledger_test_%d", time.Now().UnixNano())
	cfg.ConnConfig.RuntimeParams["search_path"] = schema
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	check(err)
	defer db.Close()
	exec := func(query string) { t.Helper(); _, err := db.Exec(ctx, query); check(err) }
	exec("CREATE SCHEMA " + schema)
	defer exec("DROP SCHEMA " + schema + " CASCADE")
	sqlDB := stdlib.OpenDBFromPool(db)
	defer sqlDB.Close()
	goose.SetBaseFS(migrations.Files)
	check(goose.SetDialect("postgres"))
	check(goose.Up(sqlDB, "."))
	check(goose.Down(sqlDB, "."))
	check(goose.Up(sqlDB, "."))
	identity := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cookie, _ := r.Cookie("__Host-ledger-session")
		fmt.Fprintf(w, `{"user":{"id":"%s"},"csrfToken":"token"}`, cookie.Value)
	}))
	defer identity.Close()
	mux := http.NewServeMux()
	api := ledgerAPI{db, identity.Client(), identity.URL, "https://example.org"}
	api.register(mux)
	user := "00000000-0000-0000-0000-000000000001"
	token := "token"
	base := "/api/v1/accounts"
	request := func(method, path, body string, status int) string {
		t.Helper()
		r := httptest.NewRequest(method, base+path, strings.NewReader(body))
		r.Header.Set("Origin", api.publicOrigin)
		r.Header.Set("X-CSRF-Token", token)
		r.AddCookie(&http.Cookie{Name: "__Host-ledger-session", Value: user})
		r.AddCookie(&http.Cookie{Name: "__Host-ledger-csrf", Value: "csrf"})
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %s: got %d want %d %s", method, path, w.Code, status, w.Body.String())
		}
		return w.Body.String()
	}
	body := `{"name":"Card","type":"checking","currency":"RUB","openingBalance":{"amount":"-12500.50","date":"2026-01-01"}}`
	token = ""
	request("POST", "", body, 403)
	token = "token"
	exec("ALTER TABLE operations ADD CONSTRAINT force_failure CHECK (amount=0)")
	request("POST", "", body, 503)
	exec("ALTER TABLE operations DROP CONSTRAINT force_failure")
	var count int
	check(db.QueryRow(ctx, "SELECT count(*) FROM accounts").Scan(&count))
	if count != 0 {
		t.Fatal("partial create")
	}
	var a account
	check(json.Unmarshal([]byte(request("POST", "", body, 201)), &a))
	if a.Balance != "-12500.5" {
		t.Fatal(a)
	}
	path := "/" + a.ID
	_, err = db.Exec(ctx, "INSERT INTO operations(account_id,type,amount,operation_date) VALUES($1,'opening_balance',0,current_date)", a.ID)
	if err == nil {
		t.Fatal("duplicate opening")
	}
	request("PATCH", path, `{"currency":"USD"}`, 400)
	request("PATCH", path, `{"name":"Wallet"}`, 200)
	request("PUT", path+"/opening-balance", `{"amount":"0","date":"2026-01-02"}`, 200)
	check(db.QueryRow(ctx, `SELECT count(*) FROM account_events WHERE previous_state->>'balance'='-12500.5' AND new_state->>'balance'='0'`).Scan(&count))
	if count != 1 {
		t.Fatal("missing audit")
	}
	request("POST", path+"/archive", "", 200)
	if strings.Contains(request("GET", path, "", 200), `"archivedAt":null`) {
		t.Fatal("not archived")
	}
	request("POST", path+"/restore", "", 200)
	if !strings.Contains(request("GET", "", "", 200), `"archivedAt":null`) {
		t.Fatal("not restored")
	}
	user = "00000000-0000-0000-0000-000000000002"
	request("GET", path, "", 404)
	request("POST", path+"/archive", "", 404)
	if !strings.Contains(request("GET", "", "", 200), `"accounts":[]`) {
		t.Fatal("account leak")
	}
	base = "/api/v1/categories"
	var list struct{ Categories []category }
	check(json.Unmarshal([]byte(request("GET", "?locale=ru", "", 200)), &list))
	if len(list.Categories) != 12 || !strings.Contains(request("GET", "?locale=ru", "", 200), "Жильё") {
		t.Fatal("starter categories")
	}
	var personal category
	bodyCat := `{"name":"My  Car","type":"expense","icon":"car","color":"green"}`
	check(json.Unmarshal([]byte(request("POST", "", bodyCat, 201)), &personal))
	catPath := "/" + personal.ID
	request("POST", "", strings.Replace(bodyCat, "My", "my", 1), 409)
	request("PATCH", catPath, `{"name":"  My   Ride "}`, 200)
	request("POST", catPath+"/archive", "", 200)
	if strings.Contains(request("GET", "", "", 200), "My Ride") {
		t.Fatal("archive")
	}
	request("POST", catPath+"/restore", "", 200)
	exec("ALTER TABLE category_events ADD CONSTRAINT force_failure CHECK (false) NOT VALID")
	request("PATCH", catPath, `{"name":"Rollback"}`, 503)
	exec("ALTER TABLE category_events DROP CONSTRAINT force_failure")
	if !strings.Contains(request("GET", catPath, "", 200), "My Ride") {
		t.Fatal("audit rollback")
	}
	user = "00000000-0000-0000-0000-000000000001"
	request("GET", catPath, "", 404)
	request("PATCH", catPath, `{"color":"red"}`, 404)
	request("POST", "", `{"categoryId":"`+personal.Source+`"}`, 404)
	search := "/suggestions?type=expense&q="
	if strings.Contains(request("GET", search+"Ride", "", 200), "My Ride") {
		t.Fatal("private suggestion leak")
	}
	request("GET", search+"x", "", 400)
	if !strings.Contains(request("GET", search+"тран&locale=ru", "", 200), "Транспорт") {
		t.Fatal("translation")
	}
	var results struct{ Suggestions []category }
	check(json.Unmarshal([]byte(request("GET", search+"insurence", "", 200)), &results))
	if len(results.Suggestions) == 0 || results.Suggestions[0].Name != "Insurance" {
		t.Fatal(results)
	}
	attach := `{"categoryId":"` + results.Suggestions[0].Source + `"}`
	codes := make(chan int, 2)
	for range 2 {
		go func() {
			r := httptest.NewRequest("POST", base, strings.NewReader(attach))
			r.Header.Set("Origin", api.publicOrigin)
			r.Header.Set("X-CSRF-Token", token)
			r.AddCookie(&http.Cookie{Name: "__Host-ledger-session", Value: user})
			r.AddCookie(&http.Cookie{Name: "__Host-ledger-csrf", Value: "csrf"})
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, r)
			codes <- w.Code
		}()
	}
	first, second := <-codes, <-codes
	if !(first == 201 && second == 409 || first == 409 && second == 201) {
		t.Fatal(first, second)
	}
	request("POST", "", strings.Replace(bodyCat, "My  Car", "ЖИЛЬЁ", 1), 409)
	check(json.Unmarshal([]byte(request("POST", "", bodyCat, 201)), &personal))
	catPath = "/" + personal.ID
	request("POST", catPath+"/archive", "", 200)
	request("POST", "", bodyCat, 201)
	request("POST", catPath+"/restore", "", 409)
	request("POST", catPath+"/restore", `{"name":"Housing"}`, 409)
	if !strings.Contains(request("GET", "?status=archived", "", 200), "My Car") {
		t.Fatal("failed restore mutated archived item")
	}
	check(json.Unmarshal([]byte(request("POST", catPath+"/restore", `{"name":"Company car"}`, 200)), &personal))
	if personal.Name != "Company car" || "/"+personal.ID != catPath || personal.Status != "active" {
		t.Fatal(personal)
	}
	if strings.Contains(request("GET", "/suggestions?type=income&q=Insurance", "", 200), "Insurance") {
		t.Fatal("type filter")
	}
	var salary category
	check(json.Unmarshal([]byte(request("POST", "", strings.NewReplacer("expense", "income", "My  Car", "Bonus").Replace(bodyCat), 201)), &salary))
	base = "/api/v1/accounts"
	var source, dest account
	check(json.Unmarshal([]byte(request("POST", "", body, 201)), &source))
	check(json.Unmarshal([]byte(request("POST", "", body, 201)), &dest))
	base = "/api/v1/operations"
	post := func(in transactionInput, status int) {
		t.Helper()
		data, err := json.Marshal(in)
		check(err)
		request("POST", "", string(data), status)
	}
	in := transactionInput{Account: source.ID, Category: personal.ID, Kind: "expense", Amount: "12.34", Date: "2026-04-12"}
	for _, amount := range []string{"0.00", "-1", "0.001", "1e2"} {
		bad := in
		bad.Amount = amount
		post(bad, 400)
	}
	post(in, 201)
	in.Kind = "income"
	post(in, 400)
	in.Category = salary.ID
	post(in, 201)
	in.Kind = "transfer"
	in.Category = ""
	in.Destination = source.ID
	post(in, 400)
	in.Destination = dest.ID
	exec("ALTER TABLE operations ADD CONSTRAINT fail_credit CHECK(type!='transfer_in')")
	post(in, 503)
	exec("ALTER TABLE operations DROP CONSTRAINT fail_credit")
	post(in, 201)
	var history []transaction
	base = "/api/v1/budgets/monthly"
	april := "?month=2026-04&currency=RUB"
	may := "?month=2026-05&currency=RUB"
	for _, amount := range []string{"0", "-1", "0.001", "1e2"} {
		request("PUT", catPath+april, `{"amount":"`+amount+`"}`, 400)
	}
	request("GET", "?month=2026-13", "", 400)
	request("PUT", "/"+salary.ID+april, `{"amount":"10"}`, 404)
	token = ""
	request("PUT", catPath+april, `{"amount":"10"}`, 403)
	token = "token"
	assertPlan := func(path, spent, limit string, inherited bool) {
		t.Helper()
		var plan struct {
			Lines     []budgetLine
			Inherited bool
		}
		check(json.Unmarshal([]byte(request("GET", path, "", 200)), &plan))
		for _, line := range plan.Lines {
			if line.ID == personal.ID {
				if line.Spent != spent || line.Limit != limit || plan.Inherited != inherited {
					t.Fatalf("unexpected plan %s %+v", path, plan)
				}
				return
			}
		}
		t.Fatal("missing expense category")
	}
	assertPlan(april, "12.34", "", false)
	request("PUT", catPath+april, `{"amount":"10"}`, 200)
	assertPlan(may, "0", "10", true)
	request("PUT", catPath+may, `{"amount":"25"}`, 200)
	assertPlan(april, "12.34", "10", false)
	user = "00000000-0000-0000-0000-000000000002"
	base = "/api/v1/accounts"
	request("POST", "", body, 201)
	base = "/api/v1/budgets/monthly"
	request("PUT", catPath+april, `{"amount":"99"}`, 404)
	user = "00000000-0000-0000-0000-000000000001"
	request("DELETE", catPath+may, "", 200)
	assertPlan(may, "0", "", false)
	assertPlan(april, "12.34", "10", false)
	base = "/api/v1/operations"
	check(json.Unmarshal([]byte(request("GET", "", "", 200)), &history))
	if len(history) != 3 || history[0].Destination != dest.ID {
		t.Fatal(history)
	}
	check(db.QueryRow(ctx, "SELECT count(*) FROM transaction_outbox").Scan(&count))
	if count != 3 {
		t.Fatal(count)
	}
	user = "00000000-0000-0000-0000-000000000002"
	post(in, 404)
	path = "/" + history[0].ID
	payload, err := json.Marshal(in)
	check(err)
	request("PUT", path, string(payload), 404)
	request("DELETE", path, "", 404)
	if strings.TrimSpace(request("GET", "", "", 200)) != "[]" {
		t.Fatal("history leaked")
	}
	user = "00000000-0000-0000-0000-000000000001"
	base = "/api/v1/accounts"
	for id, want := range map[string]string{source.ID: "-12512.84", dest.ID: "-12488.16"} {
		var got account
		check(json.Unmarshal([]byte(request("GET", "/"+id, "", 200)), &got))
		if got.Balance != want {
			t.Fatal(got)
		}
	}
	base = "/api/v1/categories"
	check(json.Unmarshal([]byte(request("GET", catPath, "", 200)), &personal))
	if personal.Count != 1 || personal.Totals != "12.34 RUB" {
		t.Fatal(personal)
	}
	base = "/api/v1/operations"
	in.Kind = "expense"
	in.Category = personal.ID
	in.Account = dest.ID
	in.Destination = ""
	in.Amount = "20"
	payload, err = json.Marshal(in)
	check(err)
	checkBalance := func(id, want string) {
		t.Helper()
		base = "/api/v1/accounts"
		defer func() { base = "/api/v1/operations" }()
		var got account
		check(json.Unmarshal([]byte(request("GET", "/"+id, "", 200)), &got))
		if got.Balance != want {
			t.Fatal(got)
		}
	}
	// An event write failure must also roll back every posting.
	exec("ALTER TABLE transaction_outbox ADD CONSTRAINT fail_change CHECK (event_type='transaction.created')")
	request("PUT", path, string(payload), 503)
	request("DELETE", path, "", 503)
	checkBalance(source.ID, "-12512.84")
	checkBalance(dest.ID, "-12488.16")
	exec("ALTER TABLE transaction_outbox DROP CONSTRAINT fail_change")
	request("PUT", path, string(payload), 200)
	checkBalance(source.ID, "-12500.5")
	checkBalance(dest.ID, "-12520.5")
	request("DELETE", path, "", 200)
	request("DELETE", path, "", 404)
	checkBalance(dest.ID, "-12500.5")
	check(db.QueryRow(ctx, "SELECT count(*) FROM transaction_outbox WHERE transaction_id=$1", history[0].ID).Scan(&count))
	if count != 3 {
		t.Fatal(count)
	}
	in.Kind = "transfer"
	in.Category = ""
	in.Destination = source.ID
	post(in, 201)
	checkBalance(dest.ID, "-12520.5")
	checkBalance(source.ID, "-12480.5")
	check(json.Unmarshal([]byte(request("GET", "", "", 200)), &history))
	request("DELETE", "/"+history[0].ID, "", 200)
	checkBalance(source.ID, "-12500.5")
	checkBalance(dest.ID, "-12500.5")
	if goose.Down(sqlDB, ".") == nil {
		t.Fatal("rollback lost budgets")
	}
	exec("TRUNCATE monthly_budgets")
	check(goose.Down(sqlDB, "."))
	if goose.Down(sqlDB, ".") == nil {
		t.Fatal("rollback lost transactions")
	}
	exec("TRUNCATE transaction_outbox,operations,transactions")
	for range 4 {
		check(goose.Down(sqlDB, "."))
	}
}
