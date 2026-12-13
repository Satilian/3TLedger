package identity

import (
	"context"
	"encoding/json"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
)

func TestSecuritySessions(t *testing.T) {
	url := os.Getenv("DEVICE_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("requires disposable database")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	s := Service{db: db}
	s.config.PublicURL = "https://example.org"
	mux := http.NewServeMux()
	s.Register(mux)
	addUser := func() string {
		id, e := randomUUID()
		if e != nil {
			t.Fatal(e)
		}
		if _, e = db.Exec(ctx, `INSERT INTO users(id,issuer,subject,name) VALUES($1,'test',$2,'fixture')`, id, id); e != nil {
			t.Fatal(e)
		}
		return id
	}
	user, foreign := addUser(), addUser()
	defer db.Exec(ctx, "DELETE FROM users WHERE id IN ($1,$2)", user, foreign)
	defer db.Exec(ctx, "DELETE FROM sessions WHERE user_id IN ($1,$2)", user, foreign)
	add := func(uid string) (Credentials, string) {
		c, e := newCredentials()
		if e != nil {
			t.Fatal(e)
		}
		var id string
		if e = db.QueryRow(ctx, `INSERT INTO sessions(token_hash,user_id,csrf_hash,expires_at) VALUES($1,$2,$3,now()+interval '1 hour') RETURNING public_id::text`, hash(c.Token), uid, hash(c.CSRF)).Scan(&id); e != nil {
			t.Fatal(e)
		}
		return c, id
	}
	c, id := add(user)
	other, target := add(user)
	victim, external := add(foreign)
	if _, err = db.Exec(ctx, `INSERT INTO trusted_devices(session_hash,device_hash,sealed_refresh,expires_at) VALUES($1,$2,$3,now()+interval '1 day')`, hash(other.Token), hash(other.CSRF), []byte("fixture")); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(ctx, "UPDATE sessions SET expires_at=now() WHERE public_id=$1", target); err != nil {
		t.Fatal(err)
	}
	request := func(action, csrf string, status int) []byte {
		t.Helper()
		path, method := "/api/v1/session/devices", "GET"
		if action != "" {
			method = "POST"
			path += "/" + action + "/revoke"
		}
		r := httptest.NewRequest(method, path, nil)
		r.AddCookie(&http.Cookie{Name: sessionCookie, Value: c.Token})
		r.AddCookie(&http.Cookie{Name: csrfCookie, Value: c.CSRF})
		r.Header.Set("Origin", s.config.PublicURL)
		r.Header.Set("X-CSRF-Token", csrf)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body.String())
		}
		return w.Body.Bytes()
	}
	var body struct{ Devices []sessionInfo }
	if json.Unmarshal(request("", "", 200), &body) != nil || len(body.Devices) != 2 || body.Devices[0].ID != id || body.Devices[1].TrustedUntil == nil {
		t.Fatal("incorrect session list")
	}
	request(target, "wrong", 403)
	request(external, c.CSRF, 404)
	request(id, c.CSRF, 404)
	request(target, c.CSRF, 204)
	request(target, c.CSRF, 404)
	another, _ := add(user)
	request("others", c.CSRF, 204)
	if _, err = s.Session(ctx, another); err == nil {
		t.Fatal("other session survived")
	}
	for _, keep := range []Credentials{c, victim} {
		if _, err = s.Session(ctx, keep); err != nil {
			t.Fatal(err)
		}
	}
}
