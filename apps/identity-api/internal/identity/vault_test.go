package identity

import (
	"bytes"
	"testing"
)

func TestVault(t *testing.T) {
	b, e := sealRefresh("key", "user", "refresh")
	if e != nil {
		t.Fatal(e)
	}
	c, e := sealRefresh("key", "user", "refresh")
	if e != nil || bytes.Equal(b, c) {
		t.Fatal("nonce reuse")
	}
	if v, e := openRefresh("key", "user", b); e != nil || v != "refresh" {
		t.Fatal("round trip")
	}
	for _, p := range []struct {
		k, u string
		b    []byte
	}{{"key", "other", b}, {"other", "user", b}, {"key", "user", b[:4]}} {
		if _, e := openRefresh(p.k, p.u, p.b); e == nil {
			t.Fatal("accepted invalid ciphertext")
		}
	}
	b[len(b)-1] ^= 1
	if _, e := openRefresh("key", "user", b); e == nil {
		t.Fatal("accepted modified ciphertext")
	}
}
