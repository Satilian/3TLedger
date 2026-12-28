package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

var badBudget = errors.New("invalid budget")

type budgetLine struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Color    string `json:"color"`
	Archived bool   `json:"archived"`
	Spent    string `json:"spent"`
	Limit    string `json:"limit"`
}

func validLimit(amount, currency string) bool {
	scale, ok := scales[currency]
	_, fraction, _ := strings.Cut(amount, ".")
	return ok && decimal.MatchString(amount) && !strings.HasPrefix(amount, "-") && strings.Trim(amount, "0.") != "" && len(fraction) <= scale
}

const budgetLines = `WITH spending AS (
 SELECT t.category_id, sum(t.amount) AS total FROM transactions t
 JOIN accounts a ON a.id=t.account_id
 WHERE t.user_id=$1 AND a.currency=$2 AND t.type='expense'
 AND t.operation_date >= $3::date AND t.operation_date < $3::date + interval '1 month'
 GROUP BY t.category_id
)
SELECT u.id::text, coalesce(u.name,tr.name,c.name), coalesce(u.color,c.color),
 u.archived_at IS NOT NULL, trim_scale(coalesce(s.total,0))::text
FROM user_categories u JOIN categories c ON c.id=u.category_id
LEFT JOIN category_translations tr ON tr.category_id=c.id AND tr.locale=$4
LEFT JOIN spending s ON s.category_id=u.id
WHERE u.user_id=$1 AND c.type='expense'
ORDER BY u.archived_at IS NOT NULL,u.sort_order,2,u.id`

func (a ledgerAPI) monthlyBudget(ctx context.Context, s session, r *http.Request) (any, error) {
	q := r.URL.Query()
	month, err := time.Parse("2006-01", q.Get("month"))
	if err != nil || month.Year() < 1 {
		return nil, badBudget
	}
	code := q.Get("currency")
	locale := strings.ToLower(strings.Split(q.Get("locale"), "-")[0])
	id := r.PathValue("id")
	var in struct {
		Amount string `json:"amount"`
	}
	if r.Method == "PUT" {
		dec := json.NewDecoder(io.LimitReader(r.Body, 1024))
		dec.DisallowUnknownFields()
		if dec.Decode(&in) != nil || dec.Decode(new(json.RawMessage)) != io.EOF || !validLimit(in.Amount, code) {
			return nil, badBudget
		}
	}
	user := s.User.ID
	var result any
	err = pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		// Same lock as category initialization. Also serializes concurrent snapshot edits.
		if _, e := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", user); e != nil {
			return e
		}
		if _, e := tx.Exec(ctx, seedCategories, user); e != nil {
			return e
		}
		var codes []string
		if e := tx.QueryRow(ctx, `SELECT ARRAY(SELECT DISTINCT currency::text FROM accounts WHERE user_id=$1 ORDER BY 1)`, user).Scan(&codes); e != nil {
			return e
		}
		if len(codes) == 0 && id == "" {
			result = map[string]any{"currencies": []string{}}
			return nil
		}
		if code == "" && id == "" {
			code = codes[0]
		}
		scale, ok := scales[code]
		if !ok || !slices.Contains(codes, code) {
			return badBudget
		}
		limits := map[string]string{}
		var source time.Time
		e := tx.QueryRow(ctx, `SELECT month,limits FROM monthly_budgets WHERE user_id=$1 AND currency=$2 AND month<=$3 ORDER BY month DESC LIMIT 1`, user, code, month).Scan(&source, &limits)
		if e != nil && !errors.Is(e, pgx.ErrNoRows) {
			return e
		}
		rows, e := tx.Query(ctx, budgetLines, user, code, month, locale)
		if e != nil {
			return e
		}
		items, e := pgx.CollectRows(rows, func(row pgx.CollectableRow) (budgetLine, error) {
			var v budgetLine
			err := row.Scan(&v.ID, &v.Name, &v.Color, &v.Archived, &v.Spent)
			return v, err
		})
		if e != nil {
			return e
		}
		lines := []budgetLine{}
		found := false
		for _, v := range items {
			if v.ID == id {
				if v.Archived && r.Method == "PUT" {
					return badBudget
				}
				found = true
				if r.Method == "DELETE" {
					delete(limits, id)
				} else {
					limits[id] = in.Amount
				}
			}
			v.Limit = limits[v.ID]
			if !v.Archived || v.Spent != "0" || v.Limit != "" {
				lines = append(lines, v)
			}
		}
		if id != "" {
			if !found {
				return pgx.ErrNoRows
			}
			if _, e = tx.Exec(ctx, `INSERT INTO monthly_budgets(user_id,currency,month,limits) VALUES($1,$2,$3,$4)
    ON CONFLICT(user_id,currency,month) DO UPDATE SET limits=excluded.limits`, user, code, month, limits); e != nil {
				return e
			}
			source = month
		}
		result = map[string]any{"currencies": codes, "currency": code, "scale": scale, "lines": lines, "csrfToken": s.CSRFToken, "inherited": !source.IsZero() && source.Before(month) && len(limits) > 0}
		return nil
	})
	return result, err
}
