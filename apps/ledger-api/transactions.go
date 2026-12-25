package main

import (
	"context"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

type transactionInput struct {
	Account     string `json:"accountId"`
	Destination string `json:"destinationId"`
	Category    string `json:"categoryId"`
	Kind        string `json:"type"`
	Amount      string `json:"amount"`
	Date        string `json:"date"`
	Note        string `json:"note"`
}

type transaction struct {
	ID string `json:"id"`
	transactionInput
}

func (a ledgerAPI) history(ctx context.Context, user string) ([]transaction, error) {
	rows, err := a.db.Query(ctx, `SELECT id::text,account_id::text,coalesce(destination_id::text,''),coalesce(category_id::text,''),
 type,trim_scale(amount)::text,to_char(operation_date,'YYYY-MM-DD'),note FROM transactions
 WHERE user_id=$1 ORDER BY operation_date DESC,created_at DESC,id DESC`, user)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (transaction, error) {
		var t transaction
		err := row.Scan(&t.ID, &t.Account, &t.Destination, &t.Category, &t.Kind, &t.Amount, &t.Date, &t.Note)
		return t, err
	})
}

func (a ledgerAPI) saveOperation(ctx context.Context, user, id string, in transactionInput) (transaction, error) {
	in.Note = strings.TrimSpace(in.Note)
	var result transaction
	var accountID, other pgtype.UUID
	transfer := in.Kind == "transfer"
	if accountID.Scan(in.Account) != nil || utf8.RuneCountInString(in.Note) > 240 || strings.ContainsRune(in.Note, 0) ||
		strings.HasPrefix(in.Amount, "-") || strings.Trim(in.Amount, "0.") == "" {
		return result, invalid
	}
	if transfer {
		if in.Category != "" || other.Scan(in.Destination) != nil || other == accountID {
			return result, invalid
		}
	} else if (in.Kind != "income" && in.Kind != "expense") || in.Destination != "" || other.Scan(in.Category) != nil {
		return result, invalid
	}
	result.transactionInput = in
	err := pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		if id != "" {
			if err := clearPostings(ctx, tx, user, id); err != nil {
				return err
			}
		}
		// Lock both accounts in stable order so opposing transfers can run concurrently.
		rows, err := tx.Query(ctx, `SELECT currency FROM accounts WHERE user_id=$1 AND archived_at IS NULL
 AND (id=$2 OR id=nullif($3::text,'')::uuid) ORDER BY id FOR SHARE`, user, accountID, in.Destination)
		if err != nil {
			return err
		}
		codes, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return err
		}
		if len(codes) == 0 || (transfer && len(codes) != 2) {
			return pgx.ErrNoRows
		}
		if codes[0] != codes[len(codes)-1] || !(opening{in.Amount, in.Date}).valid(codes[0]) {
			return invalid
		}
		if !transfer {
			var kind string
			err = tx.QueryRow(ctx, `SELECT c.type FROM user_categories u JOIN categories c ON c.id=u.category_id
 WHERE u.user_id=$1 AND u.id=$2 AND u.archived_at IS NULL FOR SHARE OF u`, user, other).Scan(&kind)
			if err != nil {
				return err
			}
			if kind != in.Kind {
				return invalid
			}
		}
		event := "transaction.created"
		if id == "" {
			err = tx.QueryRow(ctx, `INSERT INTO transactions(user_id,account_id,destination_id,category_id,type,amount,operation_date,note)
 VALUES($1,$2,nullif($3::text,'')::uuid,nullif($4::text,'')::uuid,$5,$6::text::numeric,$7::text::date,$8) RETURNING id::text`,
				user, accountID, in.Destination, in.Category, in.Kind, in.Amount, in.Date, in.Note).Scan(&result.ID)
		} else {
			event = "transaction.updated"
			err = tx.QueryRow(ctx, `UPDATE transactions SET account_id=$2,destination_id=nullif($3::text,'')::uuid,
 category_id=nullif($4::text,'')::uuid,type=$5,amount=$6::text::numeric,operation_date=$7::text::date,note=$8
 WHERE user_id=$1 AND id=$9 RETURNING id::text`, user, accountID, in.Destination, in.Category, in.Kind, in.Amount, in.Date, in.Note, id).Scan(&result.ID)
		}
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO operations(transaction_id,account_id,type,amount,operation_date)
 SELECT id,account_id,CASE WHEN type='transfer' THEN 'transfer_out' ELSE type END,
 CASE WHEN type='income' THEN amount ELSE -amount END,operation_date FROM transactions WHERE id=$1
 UNION ALL SELECT id,destination_id,'transfer_in',amount,operation_date FROM transactions WHERE id=$1 AND type='transfer'`, result.ID)
		if err != nil {
			return err
		}
		return recordEvent(ctx, tx, result.ID, event)
	})
	return result, err
}

func clearPostings(ctx context.Context, tx pgx.Tx, user, id string) error {
	// Serialize edits and deletes before reversing either leg.
	var locked string
	if err := tx.QueryRow(ctx, `SELECT id::text FROM transactions WHERE user_id=$1 AND id=$2 FOR UPDATE`, user, id).Scan(&locked); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `DELETE FROM operations WHERE transaction_id=$1`, locked)
	return err
}

func recordEvent(ctx context.Context, tx pgx.Tx, id, event string) error {
	_, err := tx.Exec(ctx, `INSERT INTO transaction_outbox(transaction_id,event_type,payload)
 SELECT t.id,$2,to_jsonb(t)||jsonb_build_object('currency',a.currency,'amount',t.amount::text)
 FROM transactions t JOIN accounts a ON a.id=t.account_id WHERE t.id=$1`, id, event)
	return err
}

func (a ledgerAPI) deleteOperation(ctx context.Context, user, id string) error {
	return pgx.BeginFunc(ctx, a.db, func(tx pgx.Tx) error {
		if err := clearPostings(ctx, tx, user, id); err != nil {
			return err
		}
		if err := recordEvent(ctx, tx, id, "transaction.deleted"); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `DELETE FROM transactions WHERE user_id=$1 AND id=$2`, user, id)
		return err
	})
}
