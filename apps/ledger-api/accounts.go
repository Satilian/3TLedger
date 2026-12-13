package main

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"golang.org/x/text/currency"
)

type details struct {
	Name        string `json:"name"`
	Type        string `json:"type"`
	Institution string `json:"institution"`
}
type opening struct {
	Amount string `json:"amount"`
	Date   string `json:"date"`
}
type creation struct {
	details
	Currency string  `json:"currency"`
	Opening  opening `json:"openingBalance"`
}
type account struct {
	creation
	ID         string     `json:"id"`
	Balance    string     `json:"balance"`
	ArchivedAt *time.Time `json:"archivedAt"`
	CreatedAt  time.Time  `json:"createdAt"`
	UpdatedAt  time.Time  `json:"updatedAt"`
}

var invalid = errors.New("invalid account")
var decimal = regexp.MustCompile(`^-?[0-9]{1,16}(\.[0-9]{1,8})?$`)
var scales = func() map[string]int {
	m := map[string]int{}
	for it := currency.Query(); it.Next(); {
		u := it.Unit()
		m[u.String()], _ = currency.Standard.Rounding(u)
	}
	return m
}()

func (d *details) valid() bool {
	d.Name = strings.TrimSpace(d.Name)
	d.Institution = strings.TrimSpace(d.Institution)
	switch d.Type {
	case "cash", "checking", "credit", "investment", "savings":
	default:
		return false
	}
	return d.Name != "" && utf8.RuneCountInString(d.Name) <= 120 && utf8.RuneCountInString(d.Institution) <= 120 && !strings.ContainsRune(d.Name+d.Institution, 0)
}

func (o opening) valid(code string) bool {
	scale, ok := scales[code]
	date, err := time.Parse(time.DateOnly, o.Date)
	_, frac, _ := strings.Cut(o.Amount, ".")
	return ok && err == nil && date.Year() > 0 && decimal.MatchString(o.Amount) && len(frac) <= scale
}

const selectAccounts = `SELECT a.id::text,a.name,a.type,a.institution,a.currency,
 trim_scale(o.amount)::text,to_char(o.operation_date,'YYYY-MM-DD'),
 (SELECT trim_scale(sum(amount))::text FROM operations WHERE account_id=a.id),
 a.archived_at,a.created_at,a.updated_at
 FROM accounts a JOIN operations o ON o.account_id=a.id AND o.type='opening_balance'
 WHERE a.user_id=$1`

func scanAccount(row pgx.Row) (account, error) {
	var a account
	err := row.Scan(&a.ID, &a.Name, &a.Type, &a.Institution, &a.Currency, &a.Opening.Amount, &a.Opening.Date, &a.Balance, &a.ArchivedAt, &a.CreatedAt, &a.UpdatedAt)
	return a, err
}

func (a ledgerAPI) list(ctx context.Context, user string) ([]account, error) {
	rows, err := a.db.Query(ctx, selectAccounts+" ORDER BY a.created_at,a.id", user)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (account, error) { return scanAccount(row) })
}

const byID = selectAccounts + " AND a.id=$2"

type mutation struct {
	event  string
	create creation
	patch  struct {
		Name        *string `json:"name"`
		Type        *string `json:"type"`
		Institution *string `json:"institution"`
	}
	opening opening
}

func (a ledgerAPI) save(ctx context.Context, user, id string, m mutation) (account, error) {
	var result account
	err := pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		var before *account
		if m.event == "created" {
			c := m.create
			if !c.valid() || !c.Opening.valid(c.Currency) {
				return invalid
			}
			err := tx.QueryRow(ctx, `INSERT INTO accounts(user_id,name,type,institution,currency) VALUES($1,$2,$3,$4,$5) RETURNING id::text`, user, c.Name, c.Type, c.Institution, c.Currency).Scan(&id)
			if err != nil {
				return err
			}
			_, err = tx.Exec(ctx, `INSERT INTO operations(account_id,type,amount,operation_date) VALUES($1,'opening_balance',$2::text::numeric,$3::text::date)`, id, c.Opening.Amount, c.Opening.Date)
			if err != nil {
				return err
			}
		} else {
			// Serialize changes before reading the snapshot for the audit log.
			var locked string
			if err := tx.QueryRow(ctx, "SELECT id::text FROM accounts WHERE user_id=$1 AND id=$2 FOR UPDATE", user, id).Scan(&locked); err != nil {
				return err
			}
			current, err := scanAccount(tx.QueryRow(ctx, byID, user, id))
			if err != nil {
				return err
			}
			before = &current
			d := current.details
			archived := current.ArchivedAt
			switch m.event {
			case "updated":
				p := m.patch
				if p.Name == nil && p.Type == nil && p.Institution == nil {
					return invalid
				}
				if p.Name != nil {
					d.Name = *p.Name
				}
				if p.Type != nil {
					d.Type = *p.Type
				}
				if p.Institution != nil {
					d.Institution = *p.Institution
				}
				if !d.valid() {
					return invalid
				}
			case "opening_corrected":
				if !m.opening.valid(current.Currency) {
					return invalid
				}
				_, err = tx.Exec(ctx, `UPDATE operations SET amount=$2::text::numeric,operation_date=$3::text::date WHERE account_id=$1 AND type='opening_balance'`, id, m.opening.Amount, m.opening.Date)
				if err != nil {
					return err
				}
			case "archived":
				if archived == nil {
					now := time.Now().UTC()
					archived = &now
				}
			case "restored":
				archived = nil
			default:
				return invalid
			}
			_, err = tx.Exec(ctx, `UPDATE accounts SET name=$3,type=$4,institution=$5,archived_at=$6,updated_at=clock_timestamp() WHERE user_id=$1 AND id=$2`, user, id, d.Name, d.Type, d.Institution, archived)
			if err != nil {
				return err
			}
		}
		var err error
		result, err = scanAccount(tx.QueryRow(ctx, byID, user, id))
		if err != nil {
			return err
		}
		old, err := json.Marshal(before)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO account_events(account_id,actor_id,event_type,previous_state,new_state) VALUES($1,$2,$3,NULLIF($4::jsonb,'null'::jsonb),$5)`, id, user, m.event, old, result)
		return err
	})
	return result, err
}
