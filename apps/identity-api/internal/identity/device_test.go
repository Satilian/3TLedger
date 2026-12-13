package identity

import (
	"context"
	"errors"
	"golang.org/x/oauth2"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestRefreshDevice(t *testing.T) {
	for _, tc := range []struct {
		status int
		body   string
		denied bool
	}{
		{200, `{"access_token":"a","refresh_token":"rotated"}`, false},
		{400, `{"error":"invalid_grant"}`, true},
		{503, `{"error":"temporarily_unavailable"}`, false},
	} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.FormValue("grant_type") != "refresh_token" || r.FormValue("refresh_token") != "old" {
				t.Error("wrong grant")
			}
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(tc.status)
			w.Write([]byte(tc.body))
		}))
		s := Service{client: server.Client(), oauth: oauth2.Config{Endpoint: oauth2.Endpoint{TokenURL: server.URL, AuthStyle: oauth2.AuthStyleInHeader}}}
		v, e := s.refreshDevice(context.Background(), "old")
		server.Close()
		if (tc.status == 200) != (e == nil) || errors.Is(e, ErrUnauthenticated) != tc.denied || e == nil && v != "rotated" {
			t.Errorf("status %d: %v", tc.status, e)
		}
	}
}
func TestDeviceRequestGuards(t *testing.T) {
	s := Service{}
	s.config.PublicURL = "https://example.org"
	mux := http.NewServeMux()
	s.Register(mux)
	for route, status := range map[string]int{"restore": 401, "enroll": 403} {
		r := httptest.NewRequest("POST", "/api/v1/session/device/"+route, nil)
		r.Header.Set("Origin", s.config.PublicURL)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatal(w.Code)
		}
	}
}
