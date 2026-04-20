// Package sessionstream wires Postgres LISTEN/NOTIFY fan-out to a pool of
// in-process SSE subscribers. Disable / delete handlers call pg_notify on the
// "user_kicked" / "admin_kicked" channels; a single background goroutine
// receives the notifications and broadcasts an Event to every live subscriber
// for the matching principal, which the SSE handler then flushes to the
// browser.
//
// Only the delivery pipe lives here — the authoritative "is this principal
// still enabled?" check continues to live in auth.RequireUser / RequireAdmin
// and the /me endpoints. The SSE event is purely a latency-reduction hint:
// receive → re-probe /me → modal.
package sessionstream

import (
	"sync"

	"github.com/google/uuid"
)

// Event is the small envelope pushed to each SSE subscriber.
type Event struct {
	Type string // "kicked"
	Data string // json payload (reason, etc.)
}

// Pool is a fan-out map of principal UUID → set of subscriber channels. Safe
// for concurrent Subscribe / Unsubscribe / Broadcast.
type Pool struct {
	mu   sync.RWMutex
	subs map[uuid.UUID]map[chan Event]struct{}
}

// NewPool constructs an empty Pool.
func NewPool() *Pool {
	return &Pool{subs: map[uuid.UUID]map[chan Event]struct{}{}}
}

// Subscribe registers a new channel for the given principal id and returns it.
// The channel is buffered so Broadcast never blocks on a slow subscriber.
func (p *Pool) Subscribe(id uuid.UUID) chan Event {
	ch := make(chan Event, 4)
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.subs[id] == nil {
		p.subs[id] = map[chan Event]struct{}{}
	}
	p.subs[id][ch] = struct{}{}
	return ch
}

// SubscribeEvicting atomically evicts every existing subscriber for id before
// registering the caller. Each evicted channel first receives e (non-blocking,
// same slow-subscriber semantics as Broadcast) and is then closed and removed
// from the set; the returned channel is the fresh subscription.
//
// This covers the same-browser-new-tab concurrent-login case: the new tab's
// SSE handler subscribes and in doing so kicks any sibling tabs authenticated
// as the same principal. Eviction + insert happen under a single write lock
// so no Broadcast caller can observe a half-evicted state, and no newly
// arriving Subscribe can slip in between the evict and the insert.
func (p *Pool) SubscribeEvicting(id uuid.UUID, e Event) chan Event {
	ch := make(chan Event, 4)
	p.mu.Lock()
	defer p.mu.Unlock()
	if existing, ok := p.subs[id]; ok {
		for prev := range existing {
			select {
			case prev <- e:
			default:
			}
			close(prev)
			delete(existing, prev)
		}
	}
	if p.subs[id] == nil {
		p.subs[id] = map[chan Event]struct{}{}
	}
	p.subs[id][ch] = struct{}{}
	return ch
}

// Unsubscribe removes ch from the subscriber set for id and closes it. Safe to
// call for a channel that is already gone; the close is guarded by the
// presence check.
func (p *Pool) Unsubscribe(id uuid.UUID, ch chan Event) {
	p.mu.Lock()
	defer p.mu.Unlock()
	set, ok := p.subs[id]
	if !ok {
		return
	}
	if _, present := set[ch]; !present {
		return
	}
	delete(set, ch)
	if len(set) == 0 {
		delete(p.subs, id)
	}
	close(ch)
}

// Broadcast delivers e to every subscriber of id. Slow subscribers (full
// buffer) are skipped rather than blocking — the handler's own keepalive plus
// the client's re-probe on visibility change will recover.
func (p *Pool) Broadcast(id uuid.UUID, e Event) {
	p.mu.RLock()
	defer p.mu.RUnlock()
	for ch := range p.subs[id] {
		select {
		case ch <- e:
		default:
		}
	}
}
