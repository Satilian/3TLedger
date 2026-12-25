package main

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"io"
	"net/http"
	"strings"
	"unicode/utf8"
)

var (
	badCategory      = errors.New("invalid category")
	categoryConflict = errors.New("category already exists")
)

type category struct {
	ID      string `json:"id"`
	Source  string `json:"categoryId"`
	Type    string `json:"type"`
	Name    string `json:"name"`
	Icon    string `json:"icon"`
	Color   string `json:"color"`
	Status  string `json:"status"`
	Private bool   `json:"private"`
	Order   int32  `json:"sortOrder"`
	Count   int64  `json:"count"`
	Totals  string `json:"totals"`
}

const categorySelect = `SELECT coalesce(u.id::text,''),c.id::text,c.type,coalesce(u.name,t.name,c.name),
coalesce(u.icon,c.icon),coalesce(u.color,c.color),
CASE WHEN u.id IS NULL THEN 'available' WHEN u.archived_at IS NULL THEN 'active' ELSE 'archived' END,
c.owner_id IS NOT NULL, coalesce(u.sort_order,0),
(SELECT count(*) FROM transactions WHERE category_id=u.id),
coalesce((SELECT string_agg(total, ', ' ORDER BY currency) FROM (
 SELECT a.currency,trim_scale(sum(x.amount))::text||' '||a.currency AS total
 FROM transactions x JOIN accounts a ON a.id=x.account_id WHERE x.category_id=u.id GROUP BY a.currency
) amounts),'')
FROM categories c LEFT JOIN user_categories u ON u.category_id=c.id AND u.user_id=$1
LEFT JOIN category_translations t ON t.category_id=c.id AND t.locale=$2
WHERE (c.owner_id IS NULL OR c.owner_id=$1) `

func readCategory(ctx context.Context, tx pgx.Tx, user, locale, id string) (category, error) {
	rows, err := tx.Query(ctx, categorySelect+" AND u.id=$3", user, locale, id)
	if err != nil {
		return category{}, err
	}
	return pgx.CollectOneRow(rows, pgx.RowToStructByPos[category])
}

const seedCategories = `WITH added AS (
 INSERT INTO user_categories(user_id,category_id)
 SELECT $1,id FROM categories WHERE starter AND NOT EXISTS(SELECT FROM user_categories WHERE user_id=$1)
 ON CONFLICT DO NOTHING RETURNING *
) INSERT INTO category_events(user_category_id,actor_id,event_type,new_state)
 SELECT id,user_id,'initialized',to_jsonb(added) FROM added`

func (a ledgerAPI) categories(ctx context.Context, user, event string, r *http.Request) (out any, err error) {
	q := r.URL.Query()
	locale := strings.ToLower(strings.Split(q.Get("locale"), "-")[0])
	kind := q.Get("type")
	if kind != "" && kind != "income" && kind != "expense" {
		return nil, badCategory
	}
	id := r.PathValue("id")
	err = pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		// Serialize initialization and duplicate checks for this owner only.
		if _, e := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", user); e != nil {
			return e
		}
		if _, e := tx.Exec(ctx, seedCategories, user); e != nil {
			return e
		}
		switch event {
		case "suggestions":
			items, e := suggest(ctx, tx, user, locale, kind, q.Get("q"))
			out = map[string]any{"suggestions": items}
			return e
		case "categories":
			status := q.Get("status")
			if status == "" {
				status = "active"
			}
			if status != "active" && status != "archived" {
				return badCategory
			}
			rows, e := tx.Query(ctx, categorySelect+` AND u.id IS NOT NULL AND ($3='' OR c.type=$3)
 AND (u.archived_at IS NOT NULL)=$4 ORDER BY u.sort_order,4,u.id`, user, locale, kind, status == "archived")
			if e != nil {
				return e
			}
			items, e := pgx.CollectRows(rows, pgx.RowToStructByPos[category])
			out = map[string]any{"categories": items}
			return e
		case "category":
			item, e := readCategory(ctx, tx, user, locale, id)
			out = item
			return e
		default:
			item, e := changeCategory(ctx, tx, user, locale, id, event, r)
			out = item
			return e
		}
	})
	return
}

type categoryInput struct {
	CategoryID        string
	Type              string
	Name, Icon, Color *string
	SortOrder         *int32
}

func parseCategory(r *http.Request, create bool) (categoryInput, map[string]json.RawMessage, error) {
	var in categoryInput
	var fields map[string]json.RawMessage
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 16384))
	if dec.Decode(&fields) != nil || len(fields) == 0 || dec.Decode(new(any)) != io.EOF {
		return in, nil, badCategory
	}
	for k, raw := range fields {
		var dst any
		switch k {
		case "name":
			dst = &in.Name
		case "icon":
			dst = &in.Icon
		case "color":
			dst = &in.Color
		case "sortOrder":
			dst = &in.SortOrder
		case "categoryId":
			if create {
				dst = &in.CategoryID
			}
		case "type":
			if create {
				dst = &in.Type
			}
		}
		if dst == nil || json.Unmarshal(raw, dst) != nil {
			return in, nil, badCategory
		}
	}
	if in.Name != nil {
		*in.Name = strings.Join(strings.Fields(*in.Name), " ")
		if *in.Name == "" || strings.ContainsRune(*in.Name, 0) || utf8.RuneCountInString(*in.Name) > 120 {
			return in, nil, badCategory
		}
	}
	for value, allowed := range map[*string]string{
		in.Icon:  "house shopping-cart utensils car heart shopping-bag film tag briefcase laptop gift wallet zap phone wifi calendar fuel wrench book bike plane shirt baby paw-print shield receipt chart-line landmark",
		in.Color: "indigo green amber red slate teal",
	} {
		if value != nil && (*value == "" || strings.ContainsAny(*value, " \n\t") || !strings.Contains(" "+allowed+" ", " "+*value+" ")) {
			return in, nil, badCategory
		}
	}
	return in, fields, nil
}

func changeCategory(ctx context.Context, tx pgx.Tx, user, locale, id, event string, r *http.Request) (category, error) {
	var zero category
	var before []byte
	var err error
	if id != "" {
		err = tx.QueryRow(ctx, "SELECT to_jsonb(u) FROM user_categories u WHERE user_id=$1 AND id=$2 FOR UPDATE", user, id).Scan(&before)
		if err != nil {
			return zero, err
		}
	}
	switch event {
	case "category_created", "category_updated":
		in, fields, e := parseCategory(r, id == "")
		if e != nil {
			return zero, e
		}
		if id != "" {
			_, err = tx.Exec(ctx, `UPDATE user_categories SET name=CASE WHEN $3 THEN $4 ELSE name END,
 icon=CASE WHEN $5 THEN $6 ELSE icon END,color=CASE WHEN $7 THEN $8 ELSE color END,
 sort_order=coalesce($9,sort_order),updated_at=now() WHERE user_id=$1 AND id=$2`,
				user, id, fields["name"] != nil, in.Name, fields["icon"] != nil, in.Icon, fields["color"] != nil, in.Color, in.SortOrder)
		} else {
			if in.CategoryID == "" {
				if in.Type != "expense" && in.Type != "income" || in.Name == nil || in.Icon == nil || in.Color == nil {
					return zero, badCategory
				}
				err = tx.QueryRow(ctx, `INSERT INTO categories(owner_id,type,name,icon,color) VALUES($1,$2,$3,$4,$5) RETURNING id`, user, in.Type, in.Name, in.Icon, in.Color).Scan(&in.CategoryID)
				if err != nil {
					return zero, err
				}
				in.Name, in.Icon, in.Color = nil, nil, nil
			} else {
				var uid pgtype.UUID
				if uid.Scan(in.CategoryID) != nil || in.Type != "" {
					return zero, badCategory
				}
				var exists bool
				err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT FROM categories WHERE id=$1 AND owner_id IS NULL)`, in.CategoryID).Scan(&exists)
				if err != nil {
					return zero, err
				}
				if !exists {
					return zero, pgx.ErrNoRows
				}
			}
			err = tx.QueryRow(ctx, `INSERT INTO user_categories(user_id,category_id,name,icon,color,sort_order)
 VALUES($1,$2,$3,$4,$5,coalesce($6,0)) ON CONFLICT DO NOTHING RETURNING id`, user, in.CategoryID, in.Name, in.Icon, in.Color, in.SortOrder).Scan(&id)
			if errors.Is(err, pgx.ErrNoRows) {
				return zero, categoryConflict
			}
		}
	case "category_archived", "category_restored":
		var rename *string
		if event == "category_restored" && r.ContentLength != 0 {
			in, fields, e := parseCategory(r, false)
			if e != nil || len(fields) != 1 || in.Name == nil {
				return zero, badCategory
			}
			rename = in.Name
		}
		_, err = tx.Exec(ctx, `UPDATE user_categories SET archived_at=CASE WHEN $3 THEN now() END,
 name=coalesce($4,name),updated_at=now() WHERE user_id=$1 AND id=$2`, user, id, event == "category_archived", rename)
	default:
		return zero, badCategory
	}
	if err != nil {
		return zero, err
	}
	item, err := readCategory(ctx, tx, user, locale, id)
	if err != nil {
		return zero, err
	}
	if item.Status == "active" {
		var duplicate bool
		// A locale switch must never reveal two active categories with the same label.
		err = tx.QueryRow(ctx, `WITH labels AS (
 SELECT u.id,langs.locale,lower(coalesce(u.name,t.name,c.name)) AS label
 FROM user_categories u JOIN categories c ON u.category_id=c.id
 CROSS JOIN (SELECT locale FROM category_translations UNION SELECT 'en') langs
 LEFT JOIN category_translations t ON t.category_id=c.id AND t.locale=langs.locale
 WHERE u.user_id=$1 AND u.archived_at IS NULL AND c.type=$3
 ) SELECT EXISTS(SELECT FROM labels a JOIN labels b USING(locale,label)
 WHERE a.id=$2 AND a.id<>b.id)`, user, id, item.Type).Scan(&duplicate)
		if err != nil {
			return zero, err
		}
		if duplicate {
			return zero, categoryConflict
		}
	}
	_, err = tx.Exec(ctx, `INSERT INTO category_events(user_category_id,actor_id,event_type,previous_state,new_state)
 SELECT id,user_id,$3,$4,to_jsonb(u) FROM user_categories u WHERE user_id=$1 AND id=$2`, user, id, event, before)
	return item, err
}

// Match the translated catalog label and personal overrides. A private
// category's original name is hidden after it has been renamed.
func suggest(ctx context.Context, tx pgx.Tx, user, locale, kind, query string) ([]category, error) {
	query = strings.Join(strings.Fields(query), " ")
	if n := utf8.RuneCountInString(query); n < 2 || n > 120 || kind == "" || strings.ContainsRune(query, 0) {
		return nil, badCategory
	}
	rows, err := tx.Query(ctx, categorySelect+`
 AND c.type=$3 AND (c.owner_id IS NULL OR u.id IS NOT NULL)
 AND EXISTS (SELECT FROM (VALUES (coalesce(u.name,t.name,c.name)),(CASE WHEN c.owner_id IS NULL THEN coalesce(t.name,c.name) END)) AS labels(label)
 WHERE strpos(lower(label),lower($4))>0 OR lower(label) % lower($4))
 ORDER BY lower(coalesce(u.name,t.name,c.name))=lower($4) DESC,
 starts_with(lower(coalesce(u.name,t.name,c.name)),lower($4)) DESC,
 similarity(lower(coalesce(u.name,t.name,c.name)),lower($4)) DESC,4,c.id LIMIT 10`, user, locale, kind, query)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[category])
}
