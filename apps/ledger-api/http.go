package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type session struct {
	User struct {
		ID string `json:"id"`
	} `json:"user"`
	CSRFToken string `json:"csrfToken"`
}

type ledgerAPI struct {
	db           *pgxpool.Pool
	client       *http.Client
	sessionURL   string
	publicOrigin string
}

func (a ledgerAPI) authenticate(r *http.Request) (session, int) {
	var s session
	request, err := http.NewRequestWithContext(r.Context(), http.MethodGet, a.sessionURL, nil)
	if err != nil {
		slog.Error("cannot create session request")
		return s, http.StatusServiceUnavailable
	}
	for _, name := range []string{"__Host-ledger-session", "__Host-ledger-csrf"} {
		cookie, err := r.Cookie(name)
		if err != nil || cookie.Value == "" {
			return s, http.StatusUnauthorized
		}
		request.AddCookie(cookie)
	}
	response, err := a.client.Do(request)
	if err != nil {
		slog.Warn("identity session request failed")
		return s, http.StatusServiceUnavailable
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusUnauthorized {
		return s, http.StatusUnauthorized
	}
	if response.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(response.Body, 8192)).Decode(&s) != nil || s.User.ID == "" || s.CSRFToken == "" {
		slog.Warn("identity session response invalid", "status", response.StatusCode)
		return s, http.StatusServiceUnavailable
	}
	return s, http.StatusOK
}

func (a ledgerAPI) register(mux *http.ServeMux) {
	for pattern, event := range map[string]string{
		"PUT /api/v1/operations/{id}":               "edit_operation",
		"DELETE /api/v1/operations/{id}":            "delete_operation",
		"GET /api/v1/operations":                    "history",
		"GET /api/v1/budgets/monthly":               "budget",
		"PUT /api/v1/budgets/monthly/{id}":          "budget",
		"DELETE /api/v1/budgets/monthly/{id}":       "budget",
		"POST /api/v1/operations":                   "post_operation",
		"GET /api/v1/categories/suggestions":        "suggestions",
		"GET /api/v1/categories":                    "categories",
		"GET /api/v1/categories/{id}":               "category",
		"POST /api/v1/categories":                   "category_created",
		"PATCH /api/v1/categories/{id}":             "category_updated",
		"POST /api/v1/categories/{id}/archive":      "category_archived",
		"POST /api/v1/categories/{id}/restore":      "category_restored",
		"GET /api/v1/accounts":                      "list",
		"GET /api/v1/accounts/{id}":                 "read",
		"POST /api/v1/accounts":                     "created",
		"PATCH /api/v1/accounts/{id}":               "updated",
		"PUT /api/v1/accounts/{id}/opening-balance": "opening_corrected",
		"POST /api/v1/accounts/{id}/archive":        "archived",
		"POST /api/v1/accounts/{id}/restore":        "restored",
	} {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) { a.serve(w, r, event) })
	}
}

func (a ledgerAPI) serve(w http.ResponseWriter, r *http.Request, event string) {
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	s, status := a.authenticate(r.WithContext(ctx))
	if status != 200 {
		http.Error(w, http.StatusText(status), status)
		return
	}
	id := r.PathValue("id")
	var uid pgtype.UUID
	if id != "" && uid.Scan(id) != nil {
		http.NotFound(w, r)
		return
	}
	var out any
	var err error
	if r.Method != "GET" && r.Method != "HEAD" && (r.Header.Get("Origin") != a.publicOrigin || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-CSRF-Token")), []byte(s.CSRFToken)) != 1) {
		http.Error(w, "invalid CSRF token or origin", 403)
		return
	}
	switch event {
	case "budget":
		out, err = a.monthlyBudget(ctx, s, r)
	case "history":
		out, err = a.history(ctx, s.User.ID)
	case "delete_operation":
		err = a.deleteOperation(ctx, s.User.ID, id)
		out = map[string]string{"id": id}
	case "post_operation", "edit_operation":
		var in transactionInput
		decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&in) != nil || decoder.Decode(new(json.RawMessage)) != io.EOF {
			err = invalid
			break
		}
		if id == "" {
			status = 201
		}
		out, err = a.saveOperation(ctx, s.User.ID, id, in)
	case "suggestions", "categories", "category", "category_created", "category_updated", "category_archived", "category_restored":
		if event == "category_created" {
			status = 201
		}
		out, err = a.categories(ctx, s.User.ID, event, r)
	case "list":
		var items []account
		items, err = a.list(ctx, s.User.ID)
		out = map[string]any{"accounts": items, "currencies": scales}
	case "read":
		out, err = scanAccount(a.db.QueryRow(ctx, byID, s.User.ID, id))
	default:
		m := mutation{event: event}
		var body any
		switch event {
		case "created":
			body = &m.create
			status = 201
		case "updated":
			body = &m.patch
		case "opening_corrected":
			body = &m.opening
		}
		if body != nil {
			decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10))
			decoder.DisallowUnknownFields()
			if decoder.Decode(body) != nil || decoder.Decode(new(json.RawMessage)) != io.EOF {
				http.Error(w, "invalid request", 400)
				return
			}
		}
		out, err = a.save(ctx, s.User.ID, id, m)
	}
	switch {
	case errors.Is(err, badBudget):
		http.Error(w, err.Error(), 400)
		return
	case errors.Is(err, categoryConflict):
		http.Error(w, err.Error(), 409)
		return
	case errors.Is(err, badCategory), errors.Is(err, invalid):
		http.Error(w, err.Error(), 400)
		return
	case errors.Is(err, pgx.ErrNoRows):
		http.NotFound(w, r)
		return
	case err != nil:
		slog.Error("ledger request failed", "action", event)
		http.Error(w, "ledger unavailable", 503)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if json.NewEncoder(w).Encode(out) != nil {
		slog.Warn("ledger response write failed")
	}
}
