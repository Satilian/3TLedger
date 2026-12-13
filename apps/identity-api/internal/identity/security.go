package identity

import (
	"crypto/subtle"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type sessionInfo struct {
	ID           string     `json:"id"`
	Platform     string     `json:"platform"`
	Current      bool       `json:"current"`
	Started      time.Time  `json:"started"`
	TrustedUntil *time.Time `json:"trustedUntil"`
}

// Only keep a coarse label. Never use a user agent for authorization.
func clientPlatform(ua string) string {
	for _, name := range []string{"Android", "iPhone", "iPad", "Windows", "Macintosh", "Linux"} {
		if strings.Contains(ua, name) {
			return name
		}
	}
	return "Unknown device"
}

func (s *Service) devicesHTTP(w http.ResponseWriter, r *http.Request) {
	c := readCredentials(r)
	session, err := s.Session(r.Context(), c)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if session.User == nil {
		s.fail(w, r, ErrUnauthenticated)
		return
	}
	rows, err := s.db.Query(r.Context(), `SELECT s.public_id::text,s.platform,s.token_hash=$2 AS current_session,s.created_at,d.expires_at
 FROM sessions s LEFT JOIN trusted_devices d ON d.session_hash=s.token_hash
 AND d.device_hash IS NOT NULL AND d.expires_at>now()
 WHERE s.user_id=$1 AND (s.expires_at>now() OR d.session_hash IS NOT NULL)
 ORDER BY current_session DESC,s.created_at DESC`, session.User.ID, hash(c.Token))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	devices, err := pgx.CollectRows(rows, pgx.RowToStructByPos[sessionInfo])
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if len(devices) == 0 || !devices[0].Current {
		s.fail(w, r, ErrUnauthenticated)
		return
	}
	writeJSON(w, map[string]any{"devices": devices, "csrfToken": session.CSRFToken})
}

func (s *Service) revokeHTTP(w http.ResponseWriter, r *http.Request) {
	c := readCredentials(r)
	if r.Header.Get("Origin") != s.config.PublicURL || c.CSRF == "" || subtle.ConstantTimeCompare([]byte(c.CSRF), []byte(r.Header.Get("X-CSRF-Token"))) != 1 {
		writeError(w, 403, "csrf_invalid", r.Header.Get("X-Request-ID"))
		return
	}
	ctx := r.Context()
	tx, err := s.db.Begin(ctx)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer rollback(tx)
	var user string
	err = tx.QueryRow(ctx, `SELECT user_id::text FROM sessions WHERE token_hash=$1 AND csrf_hash=$2 AND user_id IS NOT NULL AND expires_at>now() FOR UPDATE`, hash(c.Token), hash(c.CSRF)).Scan(&user)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrUnauthenticated
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	target := r.PathValue("target")
	result, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2 AND ($3::text='others' OR public_id::text=$3)`, user, hash(c.Token), target)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if target != "others" && result.RowsAffected() == 0 {
		writeError(w, 404, "session_not_found", r.Header.Get("X-Request-ID"))
		return
	}
	if err = tx.Commit(ctx); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
