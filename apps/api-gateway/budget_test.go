package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestMonthlyBudgetRoutes(t *testing.T) {
	t.Setenv("LEDGER_URL", "http://ledger.test")
	t.Setenv("BUDGETS_URL", "http://budgets.test")
	mux := http.NewServeMux()
	if err := registerRoutes(mux); err != nil {
		t.Fatal(err)
	}
	for path, want := range map[string]string{
		"/api/v1/budgets/monthly":          "/api/v1/budgets/monthly",
		"/api/v1/budgets/monthly/category": "/api/v1/budgets/monthly/",
		"/api/v1/budgets/other":            "/api/v1/budgets/",
	} {
		_, pattern := mux.Handler(httptest.NewRequest(http.MethodGet, path, nil))
		if pattern != want {
			t.Errorf("%s routed to %s, expected %s", path, pattern, want)
		}
	}
}
