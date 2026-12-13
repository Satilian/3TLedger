package identity

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/jackc/pgx/v5"
	"golang.org/x/oauth2"
)

const enrollmentCookie = "__Host-ledger-enroll"

func markEnrollment(w http.ResponseWriter, seconds int) {
	http.SetCookie(w, &http.Cookie{Name: enrollmentCookie, Value: "1", Secure: true, HttpOnly: true, Path: "/", SameSite: http.SameSiteStrictMode, MaxAge: seconds})
}

func (s *Service) enrollHTTP(w http.ResponseWriter, r *http.Request) {
	c := readCredentials(r)
	if r.Header.Get("Origin") != s.config.PublicURL || c.CSRF == "" || subtle.ConstantTimeCompare([]byte(c.CSRF), []byte(r.Header.Get("X-CSRF-Token"))) != 1 {
		writeError(w, 403, "csrf_invalid", r.Header.Get("X-Request-ID"))
		return
	}
	s.issueDevice(w, r, c, c.Token, false)
}

func (s *Service) restoreHTTP(w http.ResponseWriter, r *http.Request) {
	secret := r.Header.Get("X-Device-Secret")
	if r.Header.Get("Origin") != s.config.PublicURL || len(secret) != 43 {
		s.fail(w, r, ErrUnauthenticated)
		return
	}
	s.issueDevice(w, r, readCredentials(r), secret, true)
}

func (s *Service) issueDevice(w http.ResponseWriter, r *http.Request, c Credentials, secret string, restore bool) {
	next, credentials, err := s.rotateDevice(r.Context(), c, secret, restore)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if restore {
		setCredentials(w, credentials, int(sessionTTL/time.Second))
	}
	markEnrollment(w, -1)
	writeJSON(w, map[string]string{"secret": next})
}

// Lock both rows before contacting Keycloak. Even two concurrent app launches
// must never redeem the same single-use refresh token twice.
func (s *Service) rotateDevice(ctx context.Context, c Credentials, secret string, restore bool) (string, Credentials, error) {
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return "", c, err
	}
	defer rollback(tx)
	var user string
	var encrypted, previous []byte
	var expires time.Time
	query := `SELECT s.user_id::text,d.sealed_refresh,d.session_hash,now()+interval '90 days'
 FROM trusted_devices d JOIN sessions s ON s.token_hash=d.session_hash
 WHERE d.device_hash IS NULL AND d.expires_at>now() AND s.expires_at>now()
 AND s.token_hash=$1 AND s.csrf_hash=$2 FOR UPDATE OF s,d`
	args := []any{hash(secret), hash(c.CSRF)}
	if restore {
		query = `SELECT s.user_id::text,d.sealed_refresh,d.session_hash,d.expires_at
 FROM trusted_devices d JOIN sessions s ON s.token_hash=d.session_hash
 WHERE d.device_hash=$1 AND d.expires_at>now() FOR UPDATE OF s,d`
		args = []any{hash(secret)}
	}
	err = tx.QueryRow(ctx, query, args...).Scan(&user, &encrypted, &previous, &expires)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", c, ErrUnauthenticated
	}
	if err != nil {
		return "", c, err
	}
	refresh, err := openRefresh(secret, user, encrypted)
	if err != nil {
		return "", c, err
	}
	next, err := randomToken()
	if err != nil {
		return "", c, err
	}
	if restore {
		// Never replace another account's live session.
		if c.Token != "" && subtle.ConstantTimeCompare(hash(c.Token), previous) != 1 {
			var active bool
			err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM sessions WHERE token_hash=$1 AND user_id IS NOT NULL AND expires_at>now())`, hash(c.Token)).Scan(&active)
			if err != nil {
				return "", c, err
			}
			if active {
				return "", c, ErrUnauthenticated
			}
		}
		refresh, err = s.refreshDevice(ctx, refresh)
		if errors.Is(err, ErrUnauthenticated) {
			if _, e := tx.Exec(ctx, `DELETE FROM sessions WHERE token_hash=$1`, previous); e != nil {
				return "", c, e
			}
			if e := tx.Commit(ctx); e != nil {
				return "", c, e
			}
		}
		if err != nil {
			return "", c, err
		}
		c, err = newCredentials()
		if err != nil {
			return "", c, err
		}
		// Keep the public session ID stable. A concurrent revocation waiting
		// on this row must also apply to the rotated credential.
		if _, err = tx.Exec(ctx, `DELETE FROM login_transactions WHERE session_hash=$1`, previous); err != nil {
			return "", c, err
		}
		if _, err = tx.Exec(ctx, `DELETE FROM trusted_devices WHERE session_hash=$1`, previous); err != nil {
			return "", c, err
		}
		if _, err = tx.Exec(ctx, `UPDATE sessions SET token_hash=$1,csrf_hash=$2,created_at=now(),expires_at=$3 WHERE token_hash=$4`, hash(c.Token), hash(c.CSRF), time.Now().Add(sessionTTL), previous); err != nil {
			return "", c, err
		}
	}
	sealed, err := sealRefresh(next, user, refresh)
	if err != nil {
		return "", c, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO trusted_devices(session_hash,device_hash,sealed_refresh,expires_at) VALUES($1,$2,$3,$4)
 ON CONFLICT(session_hash) DO UPDATE SET device_hash=excluded.device_hash,sealed_refresh=excluded.sealed_refresh,expires_at=excluded.expires_at`, hash(c.Token), hash(next), sealed, expires)
	if err != nil {
		return "", c, err
	}
	return next, c, tx.Commit(ctx)
}

func (s *Service) refreshDevice(ctx context.Context, refresh string) (string, error) {
	token, err := s.oauth.TokenSource(oidc.ClientContext(ctx, s.client), &oauth2.Token{RefreshToken: refresh}).Token()
	if err != nil {
		var failure *oauth2.RetrieveError
		if errors.As(err, &failure) && failure.ErrorCode == "invalid_grant" {
			return "", ErrUnauthenticated
		}
		return "", errors.New("identity provider unavailable")
	}
	if token.RefreshToken == "" {
		return "", ErrUnauthenticated
	}
	return token.RefreshToken, nil
}
