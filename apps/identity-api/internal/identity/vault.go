package identity

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
)

// Secrets are independent random 256-bit bearer values. Neither the session
// nor the device secret is persisted on the server. Separate from lookup hashes.
func vault(secret string) (cipher.AEAD, error) {
	block, err := aes.NewCipher(hash("ledger/refresh/v1/" + secret))
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func sealRefresh(secret, user, refresh string) ([]byte, error) {
	a, err := vault(secret)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, a.NonceSize())
	if _, err = rand.Read(nonce); err != nil {
		return nil, err
	}
	return a.Seal(nonce, nonce, []byte(refresh), []byte(user)), nil
}

func openRefresh(secret, user string, data []byte) (string, error) {
	a, err := vault(secret)
	if err != nil {
		return "", err
	}
	n := a.NonceSize()
	if len(data) < n {
		return "", ErrUnauthenticated
	}
	plain, err := a.Open(nil, data[:n], data[n:], []byte(user))
	if err != nil {
		return "", ErrUnauthenticated
	}
	return string(plain), nil
}
