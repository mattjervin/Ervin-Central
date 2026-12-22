package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"
)

// Ervin Central's Supabase project. The key is the publishable one, already public in data/site.json;
// what this PC may do hangs on its own printer key.
var (
	cloudURL       = "https://gflocxcogragbwjplwgt.supabase.co"
	publishableKey = "sb_publishable_JSzTVUs3AyUFBI5wmTmUpA_meMYDSIr"
)

var web = &http.Client{Timeout: 150 * time.Second}

type cloudError struct {
	Status  int
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *cloudError) Error() string {
	return fmt.Sprintf("Ervin Central said %d: %s", e.Status, e.Message)
}

// Turned off here means the key was revoked (a newer PC took over, or it was turned off from the Mac).
func (e *cloudError) keyRejected() bool { return e.Code == "28000" }

func rpc(ctx context.Context, fn string, body, into any) error {
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	b, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", cloudURL+"/rest/v1/rpc/"+fn, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("apikey", publishableKey)
	req.Header.Set("Content-Profile", "ervin_central")
	req.Header.Set("Content-Type", "application/json")
	res, err := web.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	out, err := io.ReadAll(io.LimitReader(res.Body, 40<<20))
	if err != nil {
		return err
	}
	if res.StatusCode >= 300 {
		e := &cloudError{Status: res.StatusCode}
		if json.Unmarshal(out, e) != nil || e.Message == "" {
			e.Message = http.StatusText(res.StatusCode)
		}
		return e
	}
	if into == nil || len(out) == 0 {
		return nil
	}
	return json.Unmarshal(out, into)
}
