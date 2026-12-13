package identity

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/oauth2"
)

// Run against a migrated disposable database.
func TestDeviceLifecycle(t *testing.T) {
	url := os.Getenv("DEVICE_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("set DEVICE_TEST_DATABASE_URL for PostgreSQL integration")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.FormValue("refresh_token") != "first" {
			t.Error("wrong refresh token")
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"access_token":"access","refresh_token":"second"}`))
	}))
	defer server.Close()
	s := Service{db: db, client: server.Client(), oauth: oauth2.Config{Endpoint: oauth2.Endpoint{TokenURL: server.URL, AuthStyle: oauth2.AuthStyleInHeader}}}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, e := db.Exec(ctx, sql, args...); e != nil {
			t.Fatal(e)
		}
	}
	user, err := randomUUID()
	if err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO users(id,issuer,subject,name) VALUES($1,'test',$2,'fixture')`, user, user)
	defer exec(`DELETE FROM users WHERE id=$1`, user)
	defer exec(`DELETE FROM sessions WHERE user_id=$1`, user)
	c, err := newCredentials()
	if err != nil {
		t.Fatal(err)
	}
	sealed, err := sealRefresh(c.Token, user, "first")
	if err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO sessions(token_hash,user_id,csrf_hash,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')`, hash(c.Token), user, hash(c.CSRF))
	exec(`INSERT INTO trusted_devices(session_hash,sealed_refresh,expires_at) VALUES($1,$2,now()+interval '5 minutes')`, hash(c.Token), sealed)
	device, _, err := s.rotateDevice(ctx, c, c.Token, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, _, e := s.rotateDevice(ctx, c, c.Token, false); !errors.Is(e, ErrUnauthenticated) {
		t.Fatal("duplicate enrollment", e)
	}
	exec(`UPDATE sessions SET expires_at=now() WHERE user_id=$1`, user)
	type outcome struct {
		secret string
		c      Credentials
		err    error
	}
	results := make(chan outcome, 2)
	for i := 0; i < 2; i++ {
		go func() { v, c, e := s.rotateDevice(ctx, Credentials{}, device, true); results <- outcome{v, c, e} }()
	}
	first, second := <-results, <-results
	if first.err != nil {
		first, second = second, first
	}
	if first.err != nil || !errors.Is(second.err, ErrUnauthenticated) || calls.Load() != 1 {
		t.Fatalf("concurrent restore: %v %v, %d calls", first.err, second.err, calls.Load())
	}
	session, e := s.Session(ctx, first.c)
	if e != nil || session.User == nil || session.User.ID != user {
		t.Fatal("session mismatch", e)
	}
	if e = s.Logout(ctx, first.c); e != nil {
		t.Fatal(e)
	}
	if _, _, e = s.rotateDevice(ctx, Credentials{}, first.secret, true); !errors.Is(e, ErrUnauthenticated) {
		t.Fatal("logout did not revoke", e)
	}
}
